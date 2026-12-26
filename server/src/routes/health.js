import { Router } from 'express';

export function createHealthRouter({ store, eventBus, instanceId }) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId,
      db: store.driver,
      pubsub: eventBus.mode,
      uptimeSec: Math.floor(process.uptime()),
    });
  });

  return router;
}
