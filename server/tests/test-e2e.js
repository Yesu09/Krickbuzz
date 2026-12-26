import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { startServer } from '../src/index.js';

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function reqJson(baseUrl, pathname, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (raw) => {
      try {
        messages.push(JSON.parse(String(raw)));
      } catch {
        // ignore
      }
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function run() {
  const tmpDb = path.join(os.tmpdir(), `krikbuzz-e2e-${Date.now()}.db`);
  const port = 4321;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  const ctx = await startServer({
    port,
    instanceId: 'e2e-1',
    sqlitePath: tmpDb,
    databaseUrl: '',
    redisUrl: '',
    simulatorEnabled: true,
    simulatorIntervalMs: 900,
  });

  try {
    console.log('1. Testing /api/health and /api/matches...');
    const health = await reqJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');

    const matchesRes = await reqJson(baseUrl, '/api/matches');
    assert.equal(matchesRes.status, 200);
    assert.ok(matchesRes.data.matches.some((m) => m.id === 'demo'));
    assert.ok(matchesRes.data.matches.some((m) => m.id === 'mumbai-chennai'));

    console.log('2. Testing M1 Auth, role escalation guard & server role enforcement...');
    const signupRes = await reqJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'priya@example.com', password: 'Password123', name: 'Priya Fan', role: 'admin' },
    });
    assert.equal(signupRes.status, 201);
    assert.equal(signupRes.data.user.role, 'fan', 'Signup must force fan role');
    const fanToken = signupRes.data.token;

    const dupSignup = await reqJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'priya@example.com', password: 'Password123', name: 'Priya Fan' },
    });
    assert.equal(dupSignup.status, 409);

    const badLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'priya@example.com', password: 'wrong' },
    });
    assert.equal(badLogin.status, 401);

    const unauthSim = await reqJson(baseUrl, '/api/matches/mumbai-chennai/simulate', {
      method: 'POST',
      body: {},
    });
    assert.equal(unauthSim.status, 401);

    const fanSim = await reqJson(baseUrl, '/api/matches/mumbai-chennai/simulate', {
      method: 'POST',
      token: fanToken,
      body: {},
    });
    assert.equal(fanSim.status, 403);

    const adminLogin = await reqJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@krikbuzz.live', password: 'Admin@12345' },
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.data.user.role, 'admin');
    const adminToken = adminLogin.data.token;

    console.log('3. Testing M2 Cricket Scoring (legal balls vs extras, run rate) & M4 Pre-Over Predictions...');
    // Create 2 more fans for prediction scoring test
    const fan2Signup = await reqJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'rohit@example.com', password: 'Password123', name: 'Rohit Fan' },
    });
    const fan3Signup = await reqJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'kiran@example.com', password: 'Password123', name: 'Kiran Fan' },
    });
    const fan2Token = fan2Signup.data.token;
    const fan3Token = fan3Signup.data.token;

    // Predict Over 2 BEFORE Over 2 starts:
    // fan1 -> '6-10', fan2 -> '11+', fan3 -> '0-5'
    const p1 = await reqJson(baseUrl, '/api/matches/mumbai-chennai/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(p1.status, 201);
    const p2 = await reqJson(baseUrl, '/api/matches/mumbai-chennai/predictions', {
      method: 'POST',
      token: fan2Token,
      body: { innings: 1, over: 2, bucket: '11+' },
    });
    assert.equal(p2.status, 201);
    const p3 = await reqJson(baseUrl, '/api/matches/mumbai-chennai/predictions', {
      method: 'POST',
      token: fan3Token,
      body: { innings: 1, over: 2, bucket: '0-5' },
    });
    assert.equal(p3.status, 201);

    // Duplicate prediction rejected
    const pDup = await reqJson(baseUrl, '/api/matches/mumbai-chennai/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '0-5' },
    });
    assert.equal(pDup.status, 409);

    // Simulate Over 1 with a wide and a noball to verify legal-ball overs & run rate
    await reqJson(baseUrl, '/api/matches/mumbai-chennai/simulate', {
      method: 'POST',
      token: adminToken,
      body: {
        balls: [
          { runsOffBat: 4 },
          { extraType: 'wide', extras: 1 },
          { runsOffBat: 6 },
          { extraType: 'noball', runsOffBat: 4, extras: 1 },
          { isWicket: true, dismissalType: 'bowled' },
        ],
      },
    });

    let matchDetail = await reqJson(baseUrl, '/api/matches/mumbai-chennai');
    assert.equal(matchDetail.data.scoreboard.runs, 16);
    assert.equal(matchDetail.data.scoreboard.wickets, 1);
    assert.equal(matchDetail.data.scoreboard.overs, '0.3', 'Only 3 legal balls in 5 deliveries');
    assert.equal(matchDetail.data.scoreboard.runRate, 32);

    // Predict Over 1 after Over 1 has started -> must lock (409)
    const lockedOver1 = await reqJson(baseUrl, '/api/matches/mumbai-chennai/predictions', {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    assert.equal(lockedOver1.status, 409);

    console.log('4. Testing M3 Realtime WebSocket & Reconnect Catch-Up (?since=<seq>)...');
    // Finish Over 1 (3 more legal balls) while WS client is disconnected (since=2)
    await reqJson(baseUrl, '/api/matches/mumbai-chennai/simulate', {
      method: 'POST',
      token: adminToken,
      body: { balls: [{ runsOffBat: 1 }, { runsOffBat: 0 }, { runsOffBat: 2 }] },
    });

    // Connect WS with since=2 -> should receive seq 3..8 in strict order!
    const { ws: wsCatchup, messages: catchupMsgs } = await connectWs(`${wsBase}/ws?matchId=mumbai-chennai&since=2`);
    await wait(250);

    // Now start Over 2 with 1st ball (2 runs) while WS is live -> must receive seq 9 in <1s
    const startOver2T0 = Date.now();
    await reqJson(baseUrl, '/api/matches/mumbai-chennai/simulate', {
      method: 'POST',
      token: adminToken,
      body: { runsOffBat: 2 },
    });
    await wait(250);

    const ballMsgs = catchupMsgs.filter((m) => m.type === 'ball');
    assert.deepEqual(
      ballMsgs.map((b) => b.seq),
      [3, 4, 5, 6, 7, 8, 9],
      'Reconnect catch-up must deliver all missed balls in order before live balls with zero duplicates',
    );
    wsCatchup.close();

    // Try predicting Over 2 after 1st ball of Over 2 started -> must lock (409)
    const lockedOver2 = await reqJson(baseUrl, '/api/matches/mumbai-chennai/predictions', {
      method: 'POST',
      token: fan2Token,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(lockedOver2.status, 409);

    // Complete Over 2 with 6 more runs (total in Over 2 = 2 + 6 = 8 -> bucket '6-10')
    await reqJson(baseUrl, '/api/matches/mumbai-chennai/simulate', {
      method: 'POST',
      token: adminToken,
      body: {
        balls: [{ runsOffBat: 1 }, { runsOffBat: 4 }, { runsOffBat: 0 }, { runsOffBat: 1 }, { runsOffBat: 0 }],
      },
    });

    const lbRes = await reqJson(baseUrl, '/api/matches/mumbai-chennai/leaderboard');
    assert.equal(lbRes.status, 200);
    const lb = lbRes.data.leaderboard;
    const fan1Entry = lb.find((r) => r.name === 'Priya Fan');
    const fan2Entry = lb.find((r) => r.name === 'Rohit Fan');
    const fan3Entry = lb.find((r) => r.name === 'Kiran Fan');
    assert.equal(fan1Entry.points, 10, 'Exact bucket 6-10 gets 10 pts');
    assert.equal(fan2Entry.points, 3, 'Adjacent bucket 11+ gets 3 pts');
    assert.equal(fan3Entry.points, 3, 'Adjacent bucket 0-5 gets 3 pts');

    console.log('5. Testing M5 Fan Chat Moderation (422) & Rate Limit (5 / 10s -> 429)...');
    const modRes = await reqJson(baseUrl, '/api/matches/mumbai-chennai/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are a fucking idiot!' },
    });
    assert.equal(modRes.status, 422, 'Abusive message must be blocked with 422');

    // Normal cricket hype must be allowed
    for (let i = 1; i <= 5; i++) {
      const okChat = await reqJson(baseUrl, '/api/matches/mumbai-chennai/chat', {
        method: 'POST',
        token: fanToken,
        body: { text: `What a smash! Cheer #${i}` },
      });
      assert.equal(okChat.status, 201);
    }

    const rateLimited = await reqJson(baseUrl, '/api/matches/mumbai-chennai/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: '6th message within 10s' },
    });
    assert.equal(rateLimited.status, 429, '6th message in 10s must return 429');

    console.log('6. Testing M6 Ask the Match (grounded answer + honest refusal) & G2 Innings Summary...');
    const askTop = await reqJson(baseUrl, '/api/matches/mumbai-chennai/ask', {
      method: 'POST',
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(askTop.status, 200);
    assert.ok(askTop.data.answer.includes('I. Kishan') || askTop.data.answer.includes('T. Varma'));

    const askWeather = await reqJson(baseUrl, '/api/matches/mumbai-chennai/ask', {
      method: 'POST',
      body: { question: 'What is the weather and who is the umpire?' },
    });
    assert.equal(askWeather.status, 200);
    assert.match(askWeather.data.answer, /cannot answer/i);

    // Finish Innings 1 (3 more overs = 18 deterministic legal balls) to trigger G2 AI innings summary
    await reqJson(baseUrl, '/api/matches/mumbai-chennai/simulate', {
      method: 'POST',
      token: adminToken,
      body: {
        balls: Array.from({ length: 18 }, (_, i) => ({ runsOffBat: i % 3 === 0 ? 4 : 1 })),
      },
    });
    await wait(300);

    const afterInn1 = await reqJson(baseUrl, '/api/matches/mumbai-chennai');
    assert.equal(afterInn1.data.summaries.length, 1);
    assert.equal(afterInn1.data.summaries[0].highlights.length, 3, 'Innings summary must contain 3 highlights');

    console.log('7. Verifying always-live demo simulator emits balls over WS...');
    const { ws: wsDemo, messages: demoMsgs } = await connectWs(`${wsBase}/ws?matchId=demo&since=0`);
    const beforeDemo = (await reqJson(baseUrl, '/api/matches/demo/balls?since=0')).data.balls.length;
    await wait(2200);
    const afterDemo = (await reqJson(baseUrl, '/api/matches/demo/balls?since=0')).data.balls.length;
    assert.ok(afterDemo > beforeDemo, 'Always-live demo simulator must emit balls continuously');
    const demoLiveBalls = demoMsgs.filter((m) => m.type === 'ball');
    assert.ok(demoLiveBalls.length >= afterDemo);
    wsDemo.close();

    console.log('ALL E2E TESTS PASSED!');
  } finally {
    await ctx.stop();
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(tmpDb + suffix);
      } catch {
        // ignore
      }
    }
  }
}

run().catch((err) => {
  console.error('E2E Test Failed:', err);
  process.exit(1);
});
