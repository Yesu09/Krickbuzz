import { WebSocketServer, WebSocket } from 'ws';

/**
 * WebSocket Hub for `/ws?matchId=<id>&since=<seq>`
 *
 * Guarantees strict per-connection delivery order:
 * 1. Immediately buffers incoming live Pub/Sub ball events while fetching historical missed balls (`seq > since`).
 * 2. Sends missed balls in ascending `seq` order.
 * 3. Drains buffered live balls strictly greater than `lastSentSeq`.
 * 4. Streams live events with <1s fan-out and deduplication.
 */
export class WsHub {
  constructor({ server, store, eventBus, instanceId }) {
    this.store = store;
    this.eventBus = eventBus;
    this.instanceId = instanceId;
    this.rooms = new Map(); // matchId -> Set<clientState>
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.unsubscribeBus = null;
  }

  init() {
    this.wss.on('connection', (ws, req) => {
      this._handleConnection(ws, req).catch((err) => {
        console.error('[WS] Connection setup error:', err.message);
        try {
          ws.close(1011, 'Internal server error');
        } catch {
          // ignore
        }
      });
    });

    this.unsubscribeBus = this.eventBus.subscribe((event) => {
      this._fanOutEvent(event);
    });
  }

  async _handleConnection(ws, req) {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceRaw = url.searchParams.get('since');
    const sinceSeq = sinceRaw !== null && sinceRaw !== '' && !Number.isNaN(Number(sinceRaw)) ? Math.max(0, Number(sinceRaw)) : 0;

    const match = await this.store.getMatch(matchId);
    if (!match) {
      ws.send(JSON.stringify({ type: 'error', message: `Match "${matchId}" not found` }));
      ws.close(1008, 'Match not found');
      return;
    }

    const clientState = {
      ws,
      matchId,
      hydrating: true,
      lastSentSeq: sinceSeq,
      pendingEvents: [],
    };

    if (!this.rooms.has(matchId)) {
      this.rooms.set(matchId, new Set());
    }
    this.rooms.get(matchId).add(clientState);

    ws.on('close', () => {
      const room = this.rooms.get(matchId);
      if (room) {
        room.delete(clientState);
        if (room.size === 0) this.rooms.delete(matchId);
      }
    });

    ws.on('error', () => {
      const room = this.rooms.get(matchId);
      if (room) room.delete(clientState);
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg?.type === 'ping') {
          this._safeSend(ws, { type: 'pong', ts: Date.now(), instanceId: this.instanceId });
        }
      } catch {
        // ignore non-json client pings
      }
    });

    // Notify connection metadata
    this._safeSend(ws, {
      type: 'connected',
      matchId,
      since: sinceSeq,
      instanceId: this.instanceId,
    });

    // Fetch missed balls (`seq > sinceSeq`) while live events queue in pendingEvents
    const missedBalls = await this.store.getBallsSince(matchId, sinceSeq);
    if (ws.readyState !== WebSocket.OPEN) return;

    for (const ball of missedBalls) {
      if (ball.seq > clientState.lastSentSeq) {
        this._safeSend(ws, { type: 'ball', ...ball, seq: ball.seq });
        clientState.lastSentSeq = ball.seq;
      }
    }

    // Drain queued events in ascending sequence order for balls, then other events
    const queuedBalls = clientState.pendingEvents
      .filter((e) => e.type === 'ball')
      .sort((a, b) => a.seq - b.seq);
    const otherEvents = clientState.pendingEvents.filter((e) => e.type !== 'ball');

    for (const ev of queuedBalls) {
      if (ev.seq > clientState.lastSentSeq) {
        this._safeSend(ws, ev);
        clientState.lastSentSeq = ev.seq;
      }
    }
    for (const ev of otherEvents) {
      this._safeSend(ws, ev);
    }

    clientState.pendingEvents = [];
    clientState.hydrating = false;
  }

  _fanOutEvent(event) {
    if (!event || !event.matchId) return;
    const room = this.rooms.get(event.matchId);
    if (!room || room.size === 0) return;

    const outbound = { ...event };
    delete outbound.originInstance;
    delete outbound.emittedAt;

    for (const clientState of room) {
      if (clientState.ws.readyState !== WebSocket.OPEN) continue;

      if (clientState.hydrating) {
        clientState.pendingEvents.push(outbound);
        continue;
      }

      if (outbound.type === 'ball') {
        if (outbound.seq <= clientState.lastSentSeq) {
          continue; // deduplicate
        }
        // Gap guard (e.g., out-of-order cross-instance delivery)
        if (clientState.lastSentSeq > 0 && outbound.seq > clientState.lastSentSeq + 1) {
          this._catchUpGap(clientState, outbound);
          continue;
        }
        clientState.lastSentSeq = outbound.seq;
      }

      this._safeSend(clientState.ws, outbound);
    }
  }

  async _catchUpGap(clientState, triggeringBall) {
    try {
      const missed = await this.store.getBallsSince(clientState.matchId, clientState.lastSentSeq);
      for (const b of missed) {
        if (b.seq > clientState.lastSentSeq && clientState.ws.readyState === WebSocket.OPEN) {
          this._safeSend(clientState.ws, { type: 'ball', ...b, seq: b.seq });
          clientState.lastSentSeq = b.seq;
        }
      }
      if (triggeringBall.seq > clientState.lastSentSeq && clientState.ws.readyState === WebSocket.OPEN) {
        this._safeSend(clientState.ws, triggeringBall);
        clientState.lastSentSeq = triggeringBall.seq;
      }
    } catch (err) {
      console.warn('[WS] Gap catch-up error:', err.message);
    }
  }

  _safeSend(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  getConnectedCount(matchId) {
    if (matchId) return this.rooms.get(matchId)?.size || 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  async close() {
    if (this.unsubscribeBus) {
      this.unsubscribeBus();
      this.unsubscribeBus = null;
    }
    await new Promise((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
