import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { LocalRedisBroker } from './local-redis-broker.js';
import { startServer } from '../src/index.js';

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  const broker = new LocalRedisBroker();
  const redisUrl = process.env.REDIS_URL || (await broker.start());
  const sharedDb = path.join(os.tmpdir(), `krikbuzz-cluster-${Date.now()}.db`);

  const instance1 = await startServer({
    port: 4401,
    instanceId: 'api-1',
    sqlitePath: sharedDb,
    databaseUrl: '',
    redisUrl,
    simulatorEnabled: false,
  });

  const instance2 = await startServer({
    port: 4402,
    instanceId: 'api-2',
    sqlitePath: sharedDb,
    databaseUrl: '',
    redisUrl,
    simulatorEnabled: false,
  });

  try {
    console.log(`Cluster started with Redis Pub/Sub (${redisUrl}): api-1 (:4401) + api-2 (:4402)`);

    // Verify both instances report redis mode
    const h1 = await (await fetch('http://127.0.0.1:4401/api/health')).json();
    const h2 = await (await fetch('http://127.0.0.1:4402/api/health')).json();
    assert.equal(h1.pubsub, 'redis');
    assert.equal(h2.pubsub, 'redis');

    // Login admin on Instance 1
    const loginRes = await fetch('http://127.0.0.1:4401/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@krikbuzz.live', password: 'Admin@12345' }),
    });
    const { token } = await loginRes.json();

    // Connect WS Client A to Instance 1, WS Client B to Instance 2
    const ws1Msgs = [];
    const ws2Msgs = [];

    const ws1 = new WebSocket('ws://127.0.0.1:4401/ws?matchId=mumbai-chennai&since=0');
    const ws2 = new WebSocket('ws://127.0.0.1:4402/ws?matchId=mumbai-chennai&since=0');

    ws1.on('message', (raw) => ws1Msgs.push(JSON.parse(String(raw))));
    ws2.on('message', (raw) => ws2Msgs.push(JSON.parse(String(raw))));

    await Promise.all([
      new Promise((r) => ws1.once('open', r)),
      new Promise((r) => ws2.once('open', r)),
    ]);
    await wait(150);

    // Trigger ball on Instance 1 -> must arrive on Instance 2 WS within <500ms!
    const t0 = Date.now();
    const simRes = await fetch('http://127.0.0.1:4401/api/matches/mumbai-chennai/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ runsOffBat: 6 }),
    });
    assert.equal(simRes.status, 200);
    const simData = await simRes.json();
    const seq = simData.ball.seq;

    await wait(250);
    const latency = Date.now() - t0;

    const ballOnInst1 = ws1Msgs.find((m) => m.type === 'ball' && m.seq === seq);
    const ballOnInst2 = ws2Msgs.find((m) => m.type === 'ball' && m.seq === seq);

    assert.ok(ballOnInst1, 'WS client on api-1 must receive ball');
    assert.ok(ballOnInst2, 'WS client on api-2 must receive ball via Redis Pub/Sub');
    assert.equal(ballOnInst2.runsOffBat, 6);

    // Trigger chat on Instance 2 -> must arrive on Instance 1 WS!
    const chatRes = await fetch('http://127.0.0.1:4402/api/matches/mumbai-chennai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ text: 'Cross-instance Redis Pub/Sub cheer!' }),
    });
    assert.equal(chatRes.status, 201);
    await wait(200);

    const chatOnInst1 = ws1Msgs.find((m) => m.type === 'chat' && m.message?.text.includes('Cross-instance'));
    assert.ok(chatOnInst1, 'Chat posted on api-2 must broadcast to WS client on api-1');

    ws1.close();
    ws2.close();

    console.log(`CLUSTER PUB/SUB TEST PASSED (ball seq #${seq} propagated across instances in <${latency}ms)!`);
  } finally {
    await instance1.stop();
    await instance2.stop();
    await broker.stop();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(sharedDb + suffix);
      } catch {
        // ignore
      }
    }
  }
}

run().catch((err) => {
  console.error('Cluster Test Failed:', err);
  process.exit(1);
});
