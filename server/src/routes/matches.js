import crypto from 'node:crypto';
import { Router } from 'express';
import { requireAuth, optionalAuth, requireRole } from '../middleware/auth.js';
import { isValidBucket, PREDICTION_BUCKETS } from '../services/cricket.js';
import { moderateChatMessage, answerMatchQuestion } from '../services/ai.js';
import { SlidingWindowRateLimiter } from '../services/rateLimit.js';

export function createMatchesRouter({ store, matchService, eventBus }) {
  const router = Router();
  const chatRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 5, windowMs: 10_000 });

  router.get('/matches', async (_req, res, next) => {
    try {
      const matches = await matchService.listEnrichedMatches();
      res.json({ matches });
    } catch (err) {
      next(err);
    }
  });

  router.post('/matches', requireAuth(store), requireRole('admin'), async (req, res, next) => {
    try {
      const id = String(req.body?.id || crypto.randomUUID().slice(0, 8)).trim();
      const title = String(req.body?.title || 'Exhibition Clash').trim();
      const oversLimit = Math.max(1, Math.min(20, Number(req.body?.oversLimit || 5)));
      const teamA = req.body?.teamA || {
        name: 'Home XI',
        shortName: 'HOM',
        color: '#2563eb',
        players: ['Player A1', 'Player A2', 'Player A3', 'Player A4', 'Player A5', 'Player A6'],
        bowlers: ['Bowler A1', 'Bowler A2', 'Bowler A3'],
      };
      const teamB = req.body?.teamB || {
        name: 'Visitors XI',
        shortName: 'VIS',
        color: '#eab308',
        players: ['Player B1', 'Player B2', 'Player B3', 'Player B4', 'Player B5', 'Player B6'],
        bowlers: ['Bowler B1', 'Bowler B2', 'Bowler B3'],
      };

      const existing = await store.getMatch(id);
      if (existing) {
        return res.status(409).json({ error: `Match "${id}" already exists` });
      }

      await store.upsertMatch({
        id,
        title,
        format: req.body?.format || `T${oversLimit}`,
        venue: req.body?.venue || 'Central Stadium',
        oversLimit,
        teamA,
        teamB,
        currentInnings: 1,
        cycle: 1,
        status: 'live',
        nextSeq: 1,
      });

      const enriched = await matchService.getEnrichedMatch(id);
      return res.status(201).json(enriched);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/matches/:id', async (req, res, next) => {
    try {
      const enriched = await matchService.getEnrichedMatch(req.params.id);
      if (!enriched) {
        return res.status(404).json({ error: 'Match not found' });
      }
      return res.json({
        match: enriched.match,
        scoreboard: enriched.scoreboard,
        summaries: enriched.summaries,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/matches/:id/balls', async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      const sinceRaw = req.query.since;
      const sinceSeq = sinceRaw !== undefined && sinceRaw !== '' && !Number.isNaN(Number(sinceRaw)) ? Math.max(0, Number(sinceRaw)) : 0;
      const balls = await store.getBallsSince(match.id, sinceSeq);
      return res.json({ balls });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/matches/:id/predictions', optionalAuth(store), async (req, res, next) => {
    try {
      const enriched = await matchService.getEnrichedMatch(req.params.id);
      if (!enriched) {
        return res.status(404).json({ error: 'Match not found' });
      }
      const predictions = req.user
        ? await store.getUserPredictions(enriched.match.id, enriched.match.cycle, req.user.id)
        : [];
      return res.json({
        predictions,
        openWindow: {
          innings: enriched.scoreboard.nextPredictableInnings,
          over: enriched.scoreboard.nextPredictableOver,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/matches/:id/predictions', requireAuth(store), async (req, res, next) => {
    try {
      const enriched = await matchService.getEnrichedMatch(req.params.id);
      if (!enriched) {
        return res.status(404).json({ error: 'Match not found' });
      }

      const { match, scoreboard, cycleBalls } = enriched;
      const innings = Number(req.body?.innings);
      const over = Number(req.body?.over);
      const bucket = String(req.body?.bucket || '').trim();

      if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
        return res.status(400).json({ error: 'innings must be 1 or 2' });
      }
      if (!Number.isInteger(over) || over < 1 || over > match.oversLimit) {
        return res.status(400).json({ error: `over must be an integer between 1 and ${match.oversLimit}` });
      }
      if (!isValidBucket(bucket)) {
        return res.status(400).json({ error: `bucket must be one of: ${PREDICTION_BUCKETS.join(', ')}` });
      }

      if (scoreboard.status === 'completed') {
        return res.status(409).json({ error: 'Match cycle has completed; wait for next match start' });
      }

      if (innings < scoreboard.currentInnings) {
        return res.status(409).json({ error: 'Innings has already finished; predictions are locked' });
      }

      if (innings === scoreboard.currentInnings) {
        if (scoreboard.status === 'innings_break') {
          return res.status(409).json({ error: 'Innings 1 has finished; predict for Innings 2 instead' });
        }
        const hasDeliveriesInOver = cycleBalls.some((b) => b.innings === innings && b.over === over);
        if (hasDeliveriesInOver || over < scoreboard.currentOver) {
          return res.status(409).json({
            error: `Predictions for Innings ${innings}, Over ${over} are locked because the over has already started`,
          });
        }
      }

      const prediction = await store.createPrediction({
        id: crypto.randomUUID(),
        matchId: match.id,
        cycle: match.cycle,
        userId: req.user.id,
        innings,
        over,
        bucket,
      });

      return res.status(201).json({
        prediction: {
          id: prediction.id,
          matchId: prediction.match_id || match.id,
          cycle: Number(prediction.cycle ?? match.cycle),
          userId: prediction.user_id || req.user.id,
          innings: Number(prediction.innings),
          over: Number(prediction.over_num ?? over),
          bucket: prediction.bucket,
          status: prediction.status,
          points: Number(prediction.points || 0),
        },
      });
    } catch (err) {
      if (err.code === 'DUPLICATE_PREDICTION') {
        return res.status(409).json({ error: err.message });
      }
      return next(err);
    }
  });

  router.get('/matches/:id/leaderboard', async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      const leaderboard = await store.getLeaderboard(match.id);
      return res.json({ matchId: match.id, leaderboard });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/matches/:id/chat', async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }
      const limit = Math.max(1, Math.min(100, Number(req.query.limit || 50)));
      const messages = await store.getRecentChat(match.id, limit);
      return res.json({ messages });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/matches/:id/chat', requireAuth(store), async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }

      const text = String(req.body?.text || '').trim();
      if (!text) {
        return res.status(400).json({ error: 'Message text cannot be empty' });
      }
      if (text.length > 400) {
        return res.status(400).json({ error: 'Message text cannot exceed 400 characters' });
      }

      // 5 messages per 10 seconds per user
      const limitCheck = chatRateLimiter.peek(req.user.id);
      if (!limitCheck.allowed) {
        res.set('Retry-After', String(Math.ceil(limitCheck.retryAfterMs / 1000)));
        return res.status(429).json({
          error: 'Rate limit exceeded: maximum 5 messages per 10 seconds',
          retryAfterMs: limitCheck.retryAfterMs,
        });
      }

      const mod = await moderateChatMessage(text);
      if (!mod.allowed) {
        return res.status(422).json({
          error: 'Message blocked by AI moderation',
          reason: mod.reason,
        });
      }

      chatRateLimiter.consume(req.user.id);

      const message = await store.createChatMessage({
        id: crypto.randomUUID(),
        matchId: match.id,
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        text,
      });

      await eventBus.publish({
        type: 'chat',
        matchId: match.id,
        message,
      });

      return res.status(201).json({ message });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/matches/:id/ask', optionalAuth(store), async (req, res, next) => {
    try {
      const enriched = await matchService.getEnrichedMatch(req.params.id);
      if (!enriched) {
        return res.status(404).json({ error: 'Match not found' });
      }
      const question = String(req.body?.question || '').trim();
      if (!question) {
        return res.status(400).json({ error: 'Question is required' });
      }
      const answer = await answerMatchQuestion(question, enriched.scoreboard, enriched.cycleBalls, enriched.summaries);
      return res.json({ answer });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/matches/:id/simulate', requireAuth(store), requireRole('admin'), async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) {
        return res.status(404).json({ error: 'Match not found' });
      }

      const body = req.body || {};
      const simulated = [];

      if (Array.isArray(body.balls) && body.balls.length > 0) {
        for (const spec of body.balls.slice(0, 60)) {
          const result = await matchService.recordDelivery(match.id, spec, { autoLoop: true });
          if (result?.ball) simulated.push(result);
        }
      } else {
        const count = Math.max(1, Math.min(60, Number(body.count || 1)));
        const customSpec = { ...body };
        delete customSpec.count;
        const specOrNull = Object.keys(customSpec).length > 0 ? customSpec : null;

        for (let i = 0; i < count; i++) {
          const result = await matchService.recordDelivery(match.id, specOrNull, { autoLoop: true });
          if (result?.ball) simulated.push(result);
        }
      }

      const last = simulated[simulated.length - 1];
      return res.json({
        status: 'ok',
        count: simulated.length,
        ball: last ? last.ball : null,
        balls: simulated.map((r) => r.ball),
        scoreboard: last ? last.scoreboard : null,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
