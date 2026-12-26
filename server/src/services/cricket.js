export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'];

export function isValidBucket(bucket) {
  return PREDICTION_BUCKETS.includes(bucket);
}

export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = bucketForRuns(actualRuns);
  const predIdx = PREDICTION_BUCKETS.indexOf(predictedBucket);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actualIdx === -1) {
    return { actualBucket, points: 0 };
  }
  const diff = Math.abs(predIdx - actualIdx);
  if (diff === 0) return { actualBucket, points: 10 };
  if (diff === 1) return { actualBucket, points: 3 };
  return { actualBucket, points: 0 };
}

export function formatOvers(legalBalls) {
  const completed = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completed}.${rem}`;
}

export function formatBallBadge(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.extras > 1 ? `${ball.extras}Wd` : 'Wd';
  if (ball.extraType === 'noball') return ball.runsOffBat > 0 ? `${ball.runsOffBat}+Nb` : 'Nb';
  if (ball.extraType === 'bye') return `${ball.extras}B`;
  if (ball.extraType === 'legbye') return `${ball.extras}Lb`;
  return String(ball.runsOffBat);
}

function createEmptyBatter(name, order) {
  return {
    name,
    order,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    strikeRate: 0,
    out: false,
    dismissalText: 'not out',
  };
}

function createEmptyBowler(name) {
  return {
    name,
    legalBalls: 0,
    overs: '0.0',
    runsConceded: 0,
    wickets: 0,
    wides: 0,
    noballs: 0,
    dots: 0,
    economy: 0,
  };
}

export function computeInningsStats(inningsBalls, oversLimit, battingTeam, bowlingTeam, target = null) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  const extras = { total: 0, wide: 0, noball: 0, bye: 0, legbye: 0 };

  const batterMap = new Map();
  const bowlerMap = new Map();
  const overMap = new Map();

  let orderCounter = 1;
  const ensureBatter = (name) => {
    if (!name) return null;
    if (!batterMap.has(name)) {
      batterMap.set(name, createEmptyBatter(name, orderCounter++));
    }
    return batterMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!name) return null;
    if (!bowlerMap.has(name)) {
      bowlerMap.set(name, createEmptyBowler(name));
    }
    return bowlerMap.get(name);
  };

  // Pre-seed openers if squad list exists and no balls bowled yet
  if (inningsBalls.length === 0 && battingTeam?.players?.length >= 2) {
    ensureBatter(battingTeam.players[0]);
    ensureBatter(battingTeam.players[1]);
  }
  if (inningsBalls.length === 0 && bowlingTeam?.bowlers?.length >= 1) {
    ensureBowler(bowlingTeam.bowlers[0]);
  }

  let lastStriker = battingTeam?.players?.[0] || null;
  let lastNonStriker = battingTeam?.players?.[1] || null;
  let lastBowler = bowlingTeam?.bowlers?.[0] || null;

  for (const ball of inningsBalls) {
    const runsOffBat = Number(ball.runsOffBat || 0);
    const ballExtras = Number(ball.extras || 0);
    const totalBallRuns = runsOffBat + ballExtras;

    runs += totalBallRuns;
    if (ball.isLegal) legalBalls += 1;
    if (ball.isWicket) wickets += 1;

    if (ball.extraType && ballExtras > 0) {
      extras.total += ballExtras;
      if (extras[ball.extraType] !== undefined) {
        extras[ball.extraType] += ballExtras;
      }
    }

    const batter = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);
    const bowler = ensureBowler(ball.bowler);

    if (batter) {
      const isByeOrLegBye = ball.extraType === 'bye' || ball.extraType === 'legbye';
      if (!isByeOrLegBye) {
        batter.runs += runsOffBat;
        if (runsOffBat === 4) {
          batter.fours += 1;
          fours += 1;
        } else if (runsOffBat === 6) {
          batter.sixes += 1;
          sixes += 1;
        }
      }
      if (ball.extraType !== 'wide') {
        batter.balls += 1;
      }
      batter.strikeRate = batter.balls > 0 ? Number(((batter.runs / batter.balls) * 100).toFixed(1)) : 0;
    }

    if (ball.isWicket) {
      const outName = ball.dismissedBatter || ball.batter;
      const outBatter = ensureBatter(outName);
      if (outBatter) {
        outBatter.out = true;
        outBatter.dismissalText =
          ball.dismissalType === 'bowled'
            ? `b ${ball.bowler}`
            : ball.dismissalType === 'lbw'
              ? `lbw b ${ball.bowler}`
              : ball.dismissalType === 'stumped'
                ? `st wk b ${ball.bowler}`
                : ball.dismissalType === 'run_out'
                  ? `run out`
                  : `c field b ${ball.bowler}`;
      }
    }

    if (bowler) {
      if (ball.isLegal) bowler.legalBalls += 1;
      if (ball.extraType === 'wide') bowler.wides += 1;
      if (ball.extraType === 'noball') bowler.noballs += 1;
      const bowlerCharged =
        ball.extraType === 'bye' || ball.extraType === 'legbye'
          ? 0
          : runsOffBat + (ball.extraType === 'wide' || ball.extraType === 'noball' ? ballExtras : 0);
      bowler.runsConceded += bowlerCharged;
      if (ball.isLegal && totalBallRuns === 0) bowler.dots += 1;
      if (ball.isWicket && ball.dismissalType !== 'run_out') bowler.wickets += 1;
      bowler.overs = formatOvers(bowler.legalBalls);
      bowler.economy =
        bowler.legalBalls > 0 ? Number(((bowler.runsConceded * 6) / bowler.legalBalls).toFixed(2)) : 0;
    }

    if (!overMap.has(ball.over)) {
      overMap.set(ball.over, {
        over: ball.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        deliveries: [],
      });
    }
    const ov = overMap.get(ball.over);
    ov.runs += totalBallRuns;
    if (ball.isWicket) ov.wickets += 1;
    if (ball.isLegal) ov.legalBalls += 1;
    ov.deliveries.push({
      seq: ball.seq,
      badge: formatBallBadge(ball),
      runs: totalBallRuns,
      isWicket: ball.isWicket,
      isLegal: ball.isLegal,
      extraType: ball.extraType,
    });

    lastStriker = ball.batter;
    lastNonStriker = ball.nonStriker;
    lastBowler = ball.bowler;
  }

  const maxWickets = Math.max(1, (battingTeam?.players?.length || 11) - 1);
  const allOut = wickets >= Math.min(10, maxWickets);
  const oversFinished = legalBalls >= oversLimit * 6;
  const targetChased = target !== null && runs >= target;
  const isComplete = allOut || oversFinished || targetChased;

  const overs = formatOvers(legalBalls);
  const runRate = legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0;

  const completedOvers = Math.floor(legalBalls / 6);
  const currentOverNum = isComplete ? oversLimit : completedOvers + 1;
  const currentOverData = overMap.get(currentOverNum);
  const deliveriesInCurrentOver = currentOverData ? currentOverData.deliveries.length : 0;

  // Next over that has NOT started yet (0 deliveries thrown)
  let nextPredictableOver = null;
  if (!isComplete) {
    nextPredictableOver =
      deliveriesInCurrentOver === 0
        ? currentOverNum
        : currentOverNum + 1 <= oversLimit
          ? currentOverNum + 1
          : null;
  }

  const batters = Array.from(batterMap.values()).sort((a, b) => a.order - b.order);
  const bowlers = Array.from(bowlerMap.values());

  // Determine next active pair for upcoming delivery
  const activeBatters = batters.filter((b) => !b.out);
  const strikerName = activeBatters.find((b) => b.name === lastStriker)?.name || activeBatters[0]?.name || null;
  const nonStrikerName =
    activeBatters.find((b) => b.name === lastNonStriker && b.name !== strikerName)?.name ||
    activeBatters.find((b) => b.name !== strikerName)?.name ||
    null;

  return {
    battingTeam: battingTeam?.name || 'Team A',
    battingShort: battingTeam?.shortName || 'TMA',
    bowlingTeam: bowlingTeam?.name || 'Team B',
    bowlingShort: bowlingTeam?.shortName || 'TMB',
    runs,
    wickets,
    legalBalls,
    overs,
    runRate,
    fours,
    sixes,
    extras,
    target,
    isComplete,
    allOut,
    oversFinished,
    targetChased,
    currentOver: currentOverNum,
    deliveriesInCurrentOver,
    nextPredictableOver,
    currentOverDeliveries: currentOverData ? currentOverData.deliveries : [],
    oversBreakdown: Array.from(overMap.values()).sort((a, b) => a.over - b.over),
    batters: batters.map((b) => ({
      ...b,
      isStriker: b.name === strikerName && !b.out,
      isNonStriker: b.name === nonStrikerName && !b.out,
    })),
    bowlers: bowlers.map((bw) => ({
      ...bw,
      isCurrent: bw.name === lastBowler,
    })),
    lastStriker,
    lastNonStriker,
    lastBowler,
  };
}

export function computeMatchState(match, cycleBalls) {
  const innings1Balls = cycleBalls.filter((b) => b.innings === 1);
  const innings2Balls = cycleBalls.filter((b) => b.innings === 2);

  const inn1 = computeInningsStats(innings1Balls, match.oversLimit, match.teamA, match.teamB, null);
  const target = inn1.isComplete ? inn1.runs + 1 : null;
  const inn2 =
    innings2Balls.length > 0 || inn1.isComplete
      ? computeInningsStats(innings2Balls, match.oversLimit, match.teamB, match.teamA, target)
      : null;

  const activeInnings = match.currentInnings === 2 && inn2 ? 2 : 1;
  const current = activeInnings === 2 && inn2 ? inn2 : inn1;

  let status = 'live';
  let resultText = null;
  if (inn2 && inn2.isComplete) {
    status = 'completed';
    if (inn2.runs >= target) {
      const wicketsLeft = Math.min(10, (match.teamB?.players?.length || 11) - 1) - inn2.wickets;
      resultText = `${match.teamB.shortName} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (inn2.runs === inn1.runs) {
      resultText = 'Match Tied!';
    } else {
      const margin = inn1.runs - inn2.runs;
      resultText = `${match.teamA.shortName} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  } else if (inn1.isComplete && activeInnings === 1) {
    status = 'innings_break';
  }

  const ballsRemaining = Math.max(0, match.oversLimit * 6 - current.legalBalls);
  const runsNeeded = target !== null ? Math.max(0, target - current.runs) : null;
  const requiredRunRate =
    target !== null && ballsRemaining > 0 && runsNeeded > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : target !== null && runsNeeded === 0
        ? 0
        : null;

  // Prediction window
  let nextPredictableInnings = activeInnings;
  let nextPredictableOver = current.nextPredictableOver;
  if (activeInnings === 1 && nextPredictableOver === null && status !== 'completed') {
    nextPredictableInnings = 2;
    nextPredictableOver = 1;
  }

  const recentBalls = cycleBalls.slice(-8).map((b) => ({
    seq: b.seq,
    innings: b.innings,
    over: b.over,
    ballInOver: b.ballInOver,
    badge: formatBallBadge(b),
    runs: Number(b.runsOffBat || 0) + Number(b.extras || 0),
    isWicket: b.isWicket,
    isLegal: b.isLegal,
  }));

  return {
    matchId: match.id,
    title: match.title,
    format: match.format,
    venue: match.venue,
    cycle: match.cycle,
    status,
    currentInnings: activeInnings,
    oversLimit: match.oversLimit,
    battingTeam: current.battingTeam,
    battingShort: current.battingShort,
    bowlingTeam: current.bowlingTeam,
    bowlingShort: current.bowlingShort,
    runs: current.runs,
    wickets: current.wickets,
    overs: current.overs,
    legalBalls: current.legalBalls,
    runRate: current.runRate,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    currentOver: current.currentOver,
    deliveriesInCurrentOver: current.deliveriesInCurrentOver,
    nextPredictableInnings,
    nextPredictableOver,
    currentOverDeliveries: current.currentOverDeliveries,
    recentBalls,
    batters: current.batters,
    bowlers: current.bowlers,
    innings1: inn1,
    innings2: inn2,
    resultText,
    lastSeq: cycleBalls.length > 0 ? cycleBalls[cycleBalls.length - 1].seq : 0,
  };
}

/**
 * Determine next striker, non-striker, and bowler for the upcoming delivery in an innings.
 */
export function resolveNextPlayers(inningsBalls, battingTeam, bowlingTeam) {
  const players = battingTeam?.players || ['Batter 1', 'Batter 2', 'Batter 3', 'Batter 4', 'Batter 5', 'Batter 6'];
  const bowlers = bowlingTeam?.bowlers || ['Bowler 1', 'Bowler 2', 'Bowler 3'];

  if (inningsBalls.length === 0) {
    return {
      striker: players[0],
      nonStriker: players[1],
      bowler: bowlers[0],
      over: 1,
      ballInOver: 1,
      legalBallsBefore: 0,
    };
  }

  const outSet = new Set();
  const seenBatters = new Set();
  for (const b of inningsBalls) {
    seenBatters.add(b.batter);
    seenBatters.add(b.nonStriker);
    if (b.isWicket) {
      outSet.add(b.dismissedBatter || b.batter);
    }
  }

  const last = inningsBalls[inningsBalls.length - 1];
  let striker = last.batter;
  let nonStriker = last.nonStriker;

  // Handle wicket on previous ball
  if (last.isWicket) {
    const nextBatter = players.find((p) => !seenBatters.has(p) && !outSet.has(p)) || `Batter ${seenBatters.size + 1}`;
    const dismissed = last.dismissedBatter || last.batter;
    if (dismissed === striker) {
      striker = nextBatter;
    } else {
      nonStriker = nextBatter;
    }
  } else {
    // Rotate strike on odd runs off bat (or byes/legbyes)
    const ranRuns =
      last.extraType === 'wide'
        ? Math.max(0, Number(last.extras || 1) - 1)
        : last.extraType === 'bye' || last.extraType === 'legbye'
          ? Number(last.extras || 0)
          : Number(last.runsOffBat || 0);
    if (ranRuns % 2 === 1) {
      [striker, nonStriker] = [nonStriker, striker];
    }
  }

  const legalBallsBefore = inningsBalls.filter((b) => b.isLegal).length;
  const completedOvers = Math.floor(legalBallsBefore / 6);
  const ballInOver = (legalBallsBefore % 6) + 1;
  const over = completedOvers + 1;

  // Rotate strike and bowler at start of a new over
  if (last.isLegal && legalBallsBefore > 0 && legalBallsBefore % 6 === 0) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const bowler = bowlers[completedOvers % bowlers.length];

  return {
    striker,
    nonStriker,
    bowler,
    over,
    ballInOver,
    legalBallsBefore,
  };
}
