import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { createStore } from './db/index.js';
import { EventBus } from './pubsub/bus.js';
import { MatchService } from './services/matchService.js';
import { DemoSimulator } from './services/simulator.js';
import { WsHub } from './ws/hub.js';
import { createApp } from './app.js';

export async function startServer(overrides = {}) {
  const port = overrides.port ?? config.port;
  const instanceId = overrides.instanceId ?? config.instanceId;
  const sqlitePath = overrides.sqlitePath ?? config.sqlitePath;
  const databaseUrl = overrides.databaseUrl ?? config.databaseUrl;
  const redisUrl = overrides.redisUrl ?? config.redisUrl;
  const simulatorEnabled = overrides.simulatorEnabled ?? config.simulatorEnabled;
  const simulatorIntervalMs = overrides.simulatorIntervalMs ?? config.simulatorIntervalMs;

  const store = await createStore({ databaseUrl, sqlitePath });
  const eventBus = new EventBus({ redisUrl, instanceId });
  await eventBus.init();

  const matchService = new MatchService({ store, eventBus });
  await matchService.seedDefaults();

  const app = createApp({ store, matchService, eventBus, instanceId });
  const server = http.createServer(app);

  const wsHub = new WsHub({ server, store, eventBus, instanceId });
  wsHub.init();

  const simulator = simulatorEnabled
    ? new DemoSimulator({ matchService, eventBus, intervalMs: simulatorIntervalMs })
    : null;

  await new Promise((resolve) => {
    server.listen(port, () => {
      console.log(`[Server:${instanceId}] Listening on http://localhost:${port}`);
      resolve();
    });
  });

  if (simulator) {
    simulator.start();
  }

  const stop = async () => {
    simulator?.stop();
    await wsHub.close();
    await new Promise((resolve) => server.close(() => resolve()));
    await eventBus.close();
    await store.close();
  };

  return {
    port,
    instanceId,
    store,
    eventBus,
    matchService,
    wsHub,
    simulator,
    server,
    stop,
  };
}

// Run directly when invoked as main entrypoint
const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  startServer()
    .then((ctx) => {
      const shutdown = async () => {
        console.log(`\n[Server:${ctx.instanceId}] Shutting down...`);
        await ctx.stop();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
