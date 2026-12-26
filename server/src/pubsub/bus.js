import { EventEmitter } from 'node:events';
import { createClient } from 'redis';

const CHANNEL_EVENTS = 'krikbuzz:events';
const LEADER_KEY = 'krikbuzz:demo:leader';

export class EventBus {
  constructor({ redisUrl = '', instanceId = 'api-1' } = {}) {
    this.redisUrl = redisUrl;
    this.instanceId = instanceId;
    this.local = new EventEmitter();
    this.local.setMaxListeners(100);
    this.pubClient = null;
    this.subClient = null;
    this.mode = 'local';
  }

  async init() {
    if (!this.redisUrl) {
      this.mode = 'local';
      return;
    }

    try {
      this.pubClient = createClient({ url: this.redisUrl });
      this.subClient = this.pubClient.duplicate();

      this.pubClient.on('error', (err) => console.warn('[Redis Pub error]', err.message));
      this.subClient.on('error', (err) => console.warn('[Redis Sub error]', err.message));

      await Promise.all([this.pubClient.connect(), this.subClient.connect()]);

      await this.subClient.subscribe(CHANNEL_EVENTS, (raw) => {
        try {
          const event = JSON.parse(raw);
          this.local.emit('event', event);
        } catch (err) {
          console.warn('[Redis] Failed to parse event:', err.message);
        }
      });

      this.mode = 'redis';
      console.log(`[PubSub] Connected to Redis Pub/Sub (${this.redisUrl}) as ${this.instanceId}`);
    } catch (err) {
      console.warn(`[PubSub] Redis connection failed (${err.message}); using local EventEmitter bus`);
      this.mode = 'local';
      await this.closeClients();
    }
  }

  async publish(event) {
    const payload = { ...event, originInstance: this.instanceId, emittedAt: Date.now() };
    if (this.mode === 'redis' && this.pubClient?.isReady) {
      await this.pubClient.publish(CHANNEL_EVENTS, JSON.stringify(payload));
      return;
    }
    this.local.emit('event', payload);
  }

  subscribe(handler) {
    this.local.on('event', handler);
    return () => this.local.off('event', handler);
  }

  /**
   * Distributed leader lock so only one API instance drives the demo simulator
   * when running horizontally scaled instances behind Redis.
   */
  async tryAcquireSimulatorLock(ttlMs = 6000) {
    if (this.mode !== 'redis' || !this.pubClient?.isReady) {
      return true;
    }
    try {
      const current = await this.pubClient.get(LEADER_KEY);
      if (current === this.instanceId) {
        await this.pubClient.pExpire(LEADER_KEY, ttlMs);
        return true;
      }
      const res = await this.pubClient.set(LEADER_KEY, this.instanceId, {
        NX: true,
        PX: ttlMs,
      });
      return res === 'OK';
    } catch {
      return true;
    }
  }

  async closeClients() {
    const tasks = [];
    if (this.subClient) tasks.push(this.subClient.quit().catch(() => {}));
    if (this.pubClient) tasks.push(this.pubClient.quit().catch(() => {}));
    await Promise.all(tasks);
    this.subClient = null;
    this.pubClient = null;
  }

  async close() {
    await this.closeClients();
    this.local.removeAllListeners();
  }
}
