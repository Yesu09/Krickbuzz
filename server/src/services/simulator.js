import { config } from '../config.js';

export class DemoSimulator {
  constructor({ matchService, eventBus, intervalMs = config.simulatorIntervalMs }) {
    this.matchService = matchService;
    this.eventBus = eventBus;
    this.intervalMs = intervalMs;
    this.timer = null;
    this.running = false;
    this.inFlight = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      this.tick().catch((err) => {
        console.warn('[Simulator] tick error:', err.message);
      });
    }, this.intervalMs);
    console.log(`[Simulator] Started demo loop (interval ${this.intervalMs}ms)`);
  }

  async tick() {
    if (!this.running || this.inFlight) return;
    this.inFlight = true;
    try {
      const isLeader = await this.eventBus.tryAcquireSimulatorLock(Math.max(5000, this.intervalMs * 2 + 1000));
      if (!isLeader) return;
      await this.matchService.recordDelivery('demo', null, { autoLoop: true });
    } finally {
      this.inFlight = false;
    }
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
