import net from 'node:net';

/**
 * Lightweight RESP2-compatible Redis broker for testing multi-instance Redis Pub/Sub
 * and leader lock locally when a native redis-server binary is unavailable.
 */
export class LocalRedisBroker {
  constructor() {
    this.server = null;
    this.kv = new Map(); // key -> { val, expiresAt }
    this.channels = new Map(); // channel -> Set<socket>
  }

  async start(port = 0) {
    this.server = net.createServer((socket) => this._handleClient(socket));
    await new Promise((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    const addr = this.server.address();
    this.port = addr.port;
    this.url = `redis://127.0.0.1:${this.port}`;
    return this.url;
  }

  async stop() {
    for (const subs of this.channels.values()) {
      for (const sock of subs) sock.destroy();
    }
    this.channels.clear();
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
  }

  _handleClient(socket) {
    let buffer = Buffer.alloc(0);

    const cleanup = () => {
      for (const subs of this.channels.values()) {
        subs.delete(socket);
      }
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (true) {
        const parsed = this._tryParseResp(buffer);
        if (!parsed) break;
        buffer = buffer.subarray(parsed.consumed);
        this._dispatch(socket, parsed.args);
      }
    });
  }

  _tryParseResp(buf) {
    if (buf.length === 0) return null;
    const str = buf.toString('utf8');
    if (str[0] !== '*') {
      const idx = str.indexOf('\r\n');
      if (idx === -1) return null;
      const line = str.slice(0, idx).trim();
      return { args: line.split(/\s+/), consumed: Buffer.byteLength(str.slice(0, idx + 2)) };
    }
    const firstCrLf = str.indexOf('\r\n');
    if (firstCrLf === -1) return null;
    const count = Number(str.slice(1, firstCrLf));
    let pos = firstCrLf + 2;
    const args = [];
    for (let i = 0; i < count; i++) {
      if (pos >= str.length || str[pos] !== '$') return null;
      const lenCrLf = str.indexOf('\r\n', pos);
      if (lenCrLf === -1) return null;
      const byteLen = Number(str.slice(pos + 1, lenCrLf));
      const valStart = lenCrLf + 2;
      const sliceBuf = Buffer.from(str.slice(valStart), 'utf8');
      if (sliceBuf.length < byteLen + 2) return null;
      const val = sliceBuf.subarray(0, byteLen).toString('utf8');
      args.push(val);
      pos = valStart + val.length + 2;
    }
    return { args, consumed: Buffer.byteLength(str.slice(0, pos)) };
  }

  _writeSimple(socket, s) {
    socket.write(`+${s}\r\n`);
  }

  _writeInt(socket, n) {
    socket.write(`:${n}\r\n`);
  }

  _writeBulk(socket, val) {
    if (val === null || val === undefined) {
      socket.write('$-1\r\n');
      return;
    }
    const s = String(val);
    socket.write(`$${Buffer.byteLength(s)}\r\n${s}\r\n`);
  }

  _writeArray(socket, items) {
    socket.write(`*${items.length}\r\n`);
    for (const item of items) {
      if (typeof item === 'number') this._writeInt(socket, item);
      else this._writeBulk(socket, item);
    }
  }

  _getVal(key) {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this.kv.delete(key);
      return null;
    }
    return entry.val;
  }

  _dispatch(socket, args) {
    if (!args.length) return;
    const cmd = String(args[0]).toUpperCase();

    if (cmd === 'HELLO') {
      // Respond with RESP2 map/array or error so node-redis falls back cleanly to RESP2
      socket.write('-ERR unknown command HELLO\r\n');
      return;
    }
    if (cmd === 'AUTH' || cmd === 'CLIENT' || cmd === 'SELECT') {
      this._writeSimple(socket, 'OK');
      return;
    }
    if (cmd === 'PING') {
      this._writeSimple(socket, args[1] || 'PONG');
      return;
    }
    if (cmd === 'QUIT') {
      this._writeSimple(socket, 'OK');
      socket.end();
      return;
    }
    if (cmd === 'INFO') {
      this._writeBulk(socket, 'redis_version:7.0.0\r\n');
      return;
    }
    if (cmd === 'SUBSCRIBE') {
      const channels = args.slice(1);
      channels.forEach((ch, idx) => {
        if (!this.channels.has(ch)) this.channels.set(ch, new Set());
        this.channels.get(ch).add(socket);
        this._writeArray(socket, ['subscribe', ch, idx + 1]);
      });
      return;
    }
    if (cmd === 'UNSUBSCRIBE') {
      const channels = args.slice(1);
      channels.forEach((ch) => {
        this.channels.get(ch)?.delete(socket);
        this._writeArray(socket, ['unsubscribe', ch, 0]);
      });
      return;
    }
    if (cmd === 'PUBLISH') {
      const [, channel, message] = args;
      const subs = this.channels.get(channel);
      let delivered = 0;
      if (subs) {
        for (const sub of subs) {
          if (!sub.destroyed) {
            this._writeArray(sub, ['message', channel, message]);
            delivered += 1;
          }
        }
      }
      this._writeInt(socket, delivered);
      return;
    }
    if (cmd === 'GET') {
      this._writeBulk(socket, this._getVal(args[1]));
      return;
    }
    if (cmd === 'SET') {
      const key = args[1];
      const val = args[2];
      let nx = false;
      let expiresAt = null;
      for (let i = 3; i < args.length; i++) {
        const opt = String(args[i]).toUpperCase();
        if (opt === 'NX') nx = true;
        if (opt === 'PX') {
          expiresAt = Date.now() + Number(args[++i]);
        } else if (opt === 'EX') {
          expiresAt = Date.now() + Number(args[++i]) * 1000;
        }
      }
      if (nx && this._getVal(key) !== null) {
        this._writeBulk(socket, null);
        return;
      }
      this.kv.set(key, { val, expiresAt });
      this._writeSimple(socket, 'OK');
      return;
    }
    if (cmd === 'PEXPIRE') {
      const entry = this.kv.get(args[1]);
      if (!entry) {
        this._writeInt(socket, 0);
        return;
      }
      entry.expiresAt = Date.now() + Number(args[2]);
      this._writeInt(socket, 1);
      return;
    }
    this._writeSimple(socket, 'OK');
  }
}
