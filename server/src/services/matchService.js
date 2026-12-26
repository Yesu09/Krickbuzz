import crypto from 'node:crypto';
import { config } from '../config.js';
import { hashPassword } from '../middleware/auth.js';
import { computeMatchState, resolveNextPlayers, scorePrediction, bucketForRuns } from './cricket.js';
import { buildTemplateCommentary, generateAICommentary, generateInningsSummary } from './ai.js';

export const DEMO_MATCH_DEF = {
  id: 'demo',
  title: 'India Legends vs Australia Strikers',
  format: 'T5 Blitz',
  venue: 'Wankhede Night Arena',
  oversLimit: config.demoOversLimit,
  teamA: {
    name: 'India Legends',
    shortName: 'IND',
    color: '#2563eb',
    players: [
      'R. Sharma',
      'V. Kohli',
      'S. Yadav',
      'R. Pant',
      'H. Pandya',
      'R. Jadeja',
      'A. Patel',
      'K. Yadav',
      'J. Bumrah',
      'M. Siraj',
      'A. Singh',
    ],
    bowlers: ['J. Bumrah', 'M. Siraj', 'A. Singh', 'H. Pandya', 'K. Yadav'],
  },
  teamB: {
    name: 'Australia Strikers',
    shortName: 'AUS',
    color: '#eab308',
    players: [
      'T. Head',
      'M. Marsh',
      'G. Maxwell',
      'M. Stoinis',
      'T. David',
      'J. Inglis',
      'P. Cummins',
      'M. Starc',
      'A. Zampa',
      'J. Hazlewood',
      'N. Ellis',
    ],
    bowlers: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'M. Stoinis'],
  },
};

export const SECONDARY_MATCH_DEF = {
  id: 'mumbai-chennai',
  title: 'Mumbai Mavericks vs Chennai Kings',
  format: 'T5 Super Over Series',
  venue: 'M. Chinnaswamy Stadium',
  oversLimit: 5,
  teamA: {
    name: 'Mumbai Mavericks',
    shortName: 'MUM',
    color: '#0ea5e9',
    players: [
      'I. Kishan',
      'T. Varma',
      'S. Tendulkar',
      'N. Dhir',
      'T. Stubbs',
      'K. Pollard',
      'P. Chawla',
      'D. Chahar',
      'T. Boult',
      'L. Malinga',
      'A. Madhwal',
    ],
    bowlers: ['T. Boult', 'L. Malinga', 'D. Chahar', 'P. Chawla', 'K. Pollard'],
  },
  teamB: {
    name: 'Chennai Kings',
    shortName: 'CHE',
    color: '#f59e0b',
    players: [
      'R. Gaikwad',
      'D. Conway',
      'S. Raina',
      'S. Dube',
      'M. Dhoni',
      'R. Ashwin',
      'S. Curran',
      'M. Pathirana',
      'N. Ahmad',
      'K. Ahmed',
      'T. Deshpande',
    ],
    bowlers: ['M. Pathirana', 'S. Curran', 'R. Ashwin', 'N. Ahmad', 'K. Ahmed'],
  },
};

export function pickRandomDelivery({ oversLimit, over, legalBallsBefore, wickets }) {
  const isPowerDeath = over >= oversLimit;
  const r = Math.random();

  // Occasional extras (~8%)
  if (r < 0.045) {
    return { runsOffBat: 0, extras: 1, extraType: 'wide', isWicket: false };
  }
  if (r < 0.065) {
    const bat = Math.random() < 0.4 ? 4 : Math.random() < 0.5 ? 1 : 0;
    return { runsOffBat: bat, extras: 1, extraType: 'noball', isWicket: false };
  }
  if (r < 0.08) {
    return { runsOffBat: 0, extras: 1, extraType: 'legbye', isWicket: false };
  }

  // Wicket chance (~7% when wickets < 8)
  if (wickets < 9 && r < (isPowerDeath ? 0.16 : 0.14)) {
    const types = ['caught', 'bowled', 'lbw', 'caught', 'run_out'];
    return {
      runsOffBat: 0,
      extras: 0,
      extraType: null,
      isWicket: true,
      dismissalType: types[Math.floor(Math.random() * types.length)],
    };
  }

  // Runs distribution
  const runRoll = Math.random();
  let runsOffBat = 0;
  if (runRoll < 0.24) runsOffBat = 0;
  else if (runRoll < 0.58) runsOffBat = 1;
  else if (runRoll < 0.72) runsOffBat = 2;
  else if (runRoll < 0.75) runsOffBat = 3;
  else if (runRoll < 0.90) runsOffBat = 4;
  else runsOffBat = 6;

  return {
    runsOffBat,
    extras: 0,
    extraType: null,
    isWicket: false,
    dismissalType: null,
  };
}

export class MatchService {
  constructor({ store, eventBus }) {
    this.store = store;
    this.eventBus = eventBus;
  }

  async seedDefaults() {
    // Seed admin and demo fan users
    const existingAdmin = await this.store.getUserByEmail(config.adminEmail);
    if (!existingAdmin) {
      await this.store.createUser({
        id: 'user-admin-1',
        email: config.adminEmail,
        name: config.adminName,
        passwordHash: hashPassword(config.adminPassword),
        role: 'admin',
      });
    }

    const existingFan = await this.store.getUserByEmail(config.fanDemoEmail);
    if (!existingFan) {
      await this.store.createUser({
        id: 'user-fan-1',
        email: config.fanDemoEmail,
        name: config.fanDemoName,
        passwordHash: hashPassword(config.fanDemoPassword),
        role: 'fan',
      });
    }

    await this.store.upsertMatch({ ...DEMO_MATCH_DEF, oversLimit: config.demoOversLimit });
    await this.store.upsertMatch(SECONDARY_MATCH_DEF);

    // Seed Over 1 (6 balls) in `demo` if empty so first-time visitors see live scoreboard + Over 2 open to predict
    const demoBalls = await this.store.getBallsSince('demo', 0);
    if (demoBalls.length === 0) {
      const openingOver = [
        { runsOffBat: 1, extras: 0, extraType: null, isWicket: false },
        { runsOffBat: 4, extras: 0, extraType: null, isWicket: false },
        { runsOffBat: 0, extras: 0, extraType: null, isWicket: true, dismissalType: 'caught' },
        { runsOffBat: 2, extras: 0, extraType: null, isWicket: false },
        { runsOffBat: 6, extras: 0, extraType: null, isWicket: false },
        { runsOffBat: 1, extras: 0, extraType: null, isWicket: false },
      ];
      for (const delivery of openingOver) {
        await this.recordDelivery('demo', delivery, { silent: true });
      }

      // Seed an opening welcome chat message
      await this.store.createChatMessage({
        id: crypto.randomUUID(),
        matchId: 'demo',
        userId: 'user-admin-1',
        userName: config.adminName,
        userRole: 'admin',
        text: 'Welcome to Krikbuzz Live! Over 2 predictions are open now — lock in your bucket before the first ball.',
      });
    }
  }

  async getEnrichedMatch(matchId) {
    const match = await this.store.getMatch(matchId);
    if (!match) return null;
    const cycleBalls = await this.store.getCycleBalls(match.id, match.cycle);
    const scoreboard = computeMatchState(match, cycleBalls);
    const summaries = await this.store.getInningsSummaries(match.id, match.cycle);
    return { match, scoreboard, cycleBalls, summaries };
  }

  async listEnrichedMatches() {
    const matches = await this.store.listMatches();
    const results = [];
    for (const match of matches) {
      const cycleBalls = await this.store.getCycleBalls(match.id, match.cycle);
      const scoreboard = computeMatchState(match, cycleBalls);
      results.push({
        id: match.id,
        title: match.title,
        format: match.format,
        venue: match.venue,
        oversLimit: match.oversLimit,
        currentInnings: scoreboard.currentInnings,
        cycle: match.cycle,
        status: scoreboard.status,
        teamA: match.teamA,
        teamB: match.teamB,
        scoreboard,
      });
    }
    return results;
  }

  async recordDelivery(matchId, customInput = null, { silent = false, autoLoop = true } = {}) {
    let outcomeMeta = null;

    const txResult = await this.store.appendBallAtomic(matchId, ({ match, cycleBalls }) => {
      const preState = computeMatchState(match, cycleBalls);

      let workingCycle = match.cycle;
      let workingCycleBalls = cycleBalls;
      let workingInnings = match.currentInnings;

      if (preState.status === 'completed') {
        if (match.id === 'demo' || autoLoop) {
          workingCycle = match.cycle + 1;
          workingCycleBalls = [];
          workingInnings = 1;
        } else {
          outcomeMeta = { matchCompleted: true, preState };
          return null;
        }
      } else if (preState.status === 'innings_break' || (preState.innings1.isComplete && workingInnings === 1)) {
        workingInnings = 2;
      }

      const inn1Balls = workingCycleBalls.filter((b) => b.innings === 1);
      const inn1Runs = inn1Balls.reduce((sum, b) => sum + Number(b.runsOffBat || 0) + Number(b.extras || 0), 0);
      const target = workingInnings === 2 ? inn1Runs + 1 : null;

      const inningsBalls = workingCycleBalls.filter((b) => b.innings === workingInnings);
      const battingTeam = workingInnings === 1 ? match.teamA : match.teamB;
      const bowlingTeam = workingInnings === 1 ? match.teamB : match.teamA;

      const nextPlayers = resolveNextPlayers(inningsBalls, battingTeam, bowlingTeam);
      const prevRuns = inningsBalls.reduce((s, b) => s + Number(b.runsOffBat || 0) + Number(b.extras || 0), 0);
      const prevWickets = inningsBalls.filter((b) => b.isWicket).length;

      const raw =
        customInput && Object.keys(customInput).length > 0
          ? customInput
          : pickRandomDelivery({
              oversLimit: match.oversLimit,
              over: nextPlayers.over,
              legalBallsBefore: nextPlayers.legalBallsBefore,
              wickets: prevWickets,
            });

      const validExtraTypes = ['wide', 'noball', 'bye', 'legbye'];
      const extraType = validExtraTypes.includes(raw.extraType) ? raw.extraType : null;
      const isLegal = extraType !== 'wide' && extraType !== 'noball';

      let runsOffBat = Number(raw.runsOffBat ?? (extraType ? 0 : raw.runs ?? 0));
      if (Number.isNaN(runsOffBat) || runsOffBat < 0) runsOffBat = 0;

      let extras = Number(raw.extras ?? (extraType ? 1 : 0));
      if (Number.isNaN(extras) || extras < 0) extras = 0;
      if ((extraType === 'wide' || extraType === 'noball') && extras === 0) extras = 1;

      const isWicket = Boolean(raw.isWicket);
      const dismissalType = isWicket ? raw.dismissalType || 'caught' : null;
      const batter = raw.batter || nextPlayers.striker;
      const nonStriker = raw.nonStriker || nextPlayers.nonStriker;
      const bowler = raw.bowler || nextPlayers.bowler;
      const dismissedBatter = isWicket ? raw.dismissedBatter || batter : null;

      const legalBallsAfter = nextPlayers.legalBallsBefore + (isLegal ? 1 : 0);
      const newRuns = prevRuns + runsOffBat + extras;
      const newWickets = prevWickets + (isWicket ? 1 : 0);
      const maxWickets = Math.min(10, (battingTeam?.players?.length || 11) - 1);

      const inningsEnded =
        newWickets >= maxWickets ||
        legalBallsAfter >= match.oversLimit * 6 ||
        (target !== null && newRuns >= target);

      const newInnings = workingInnings;
      let newStatus = 'live';
      if (inningsEnded && workingInnings === 1) {
        newStatus = 'innings_break';
      } else if (inningsEnded && workingInnings === 2) {
        newStatus = 'completed';
      }

      const provisionalBall = {
        over: nextPlayers.over,
        ballInOver: nextPlayers.ballInOver,
        legalBalls: legalBallsAfter,
        batter,
        nonStriker,
        bowler,
        runsOffBat,
        extras,
        extraType,
        isLegal,
        isWicket,
        dismissalType,
        dismissedBatter,
      };

      const commentary = raw.commentary ? String(raw.commentary) : buildTemplateCommentary(provisionalBall);

      outcomeMeta = {
        inningsEnded,
        endedInningsNum: workingInnings,
        overCompleted: (isLegal && legalBallsAfter % 6 === 0) || inningsEnded,
        completedOverNum: nextPlayers.over,
        completedOverInnings: workingInnings,
      };

      return {
        newCycle: workingCycle,
        newInnings,
        newStatus,
        ballInput: {
          innings: workingInnings,
          ...provisionalBall,
          commentary,
          commentarySource: raw.commentary ? 'custom' : 'template',
        },
      };
    });

    if (!txResult) {
      return outcomeMeta || null;
    }

    const { ball, match, cycleBalls, previousCycle } = txResult;
    const scoreboard = computeMatchState(match, cycleBalls);

    if (!silent) {
      if (previousCycle !== null) {
        await this.eventBus.publish({
          type: 'match_reset',
          matchId,
          cycle: match.cycle,
          scoreboard,
        });
      }

      // Immediately fan out the ball (never waiting on AI commentary!)
      await this.eventBus.publish({
        type: 'ball',
        ...ball,
        seq: ball.seq,
        scoreboard,
      });

      // Score predictions if this over just finished
      if (outcomeMeta?.overCompleted) {
        await this._scoreCompletedOver(
          matchId,
          match.cycle,
          outcomeMeta.completedOverInnings,
          outcomeMeta.completedOverNum,
          cycleBalls,
        );
      }

      // Generate AI innings summary if innings ended (G2)
      if (outcomeMeta?.inningsEnded) {
        this._handleInningsEnded(match, outcomeMeta.endedInningsNum, cycleBalls).catch((err) => {
          console.warn('[InningsSummary] error:', err.message);
        });
      }

      // Non-blocking AI commentary enhancement (M6a)
      if (ball.commentarySource === 'template') {
        this._enhanceCommentaryAsync(ball).catch(() => {});
      }
    }

    return { ball, match, scoreboard };
  }

  async _scoreCompletedOver(matchId, cycle, innings, over, cycleBalls) {
    const overBalls = cycleBalls.filter((b) => b.innings === innings && b.over === over);
    const overRuns = overBalls.reduce((sum, b) => sum + Number(b.runsOffBat || 0) + Number(b.extras || 0), 0);
    const actualBucket = bucketForRuns(overRuns);

    const pending = await this.store.getPendingPredictionsForOver(matchId, cycle, innings, over);
    if (pending.length > 0) {
      const updates = pending.map((p) => {
        const { points } = scorePrediction(p.bucket, overRuns);
        return {
          id: p.id,
          actualRuns: overRuns,
          actualBucket,
          points,
        };
      });
      await this.store.markPredictionsScored(updates);

      const leaderboard = await this.store.getLeaderboard(matchId);
      await this.eventBus.publish({
        type: 'predictions_scored',
        matchId,
        cycle,
        innings,
        over,
        actualRuns: overRuns,
        actualBucket,
        leaderboard,
      });
    }
  }

  async _handleInningsEnded(match, inningsNum, cycleBalls) {
    const scoreboard = computeMatchState(match, cycleBalls);
    const inningsStats = inningsNum === 1 ? scoreboard.innings1 : scoreboard.innings2;
    if (!inningsStats) return;
    const inningsBalls = cycleBalls.filter((b) => b.innings === inningsNum);

    const generated = await generateInningsSummary({
      match,
      inningsNum,
      inningsStats,
      inningsBalls,
    });

    const saved = await this.store.saveInningsSummary({
      id: crypto.randomUUID(),
      matchId: match.id,
      cycle: match.cycle,
      innings: inningsNum,
      battingTeam: inningsStats.battingTeam,
      finalScore: generated.finalScore,
      summary: generated.summary,
      highlights: generated.highlights,
      source: generated.source,
    });

    await this.eventBus.publish({
      type: 'innings_summary',
      matchId: match.id,
      summary: saved,
    });
  }

  async _enhanceCommentaryAsync(ball) {
    const { commentary, source } = await generateAICommentary(ball);
    if (source !== 'ai' || !commentary || commentary === ball.commentary) return;

    await this.store.updateBallCommentary(ball.matchId, ball.seq, commentary, 'ai');
    await this.eventBus.publish({
      type: 'ball_commentary',
      matchId: ball.matchId,
      seq: ball.seq,
      commentary,
      commentarySource: 'ai',
    });
  }
}
