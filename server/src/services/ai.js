import { config } from '../config.js';

const PROFANITY_PATTERNS = [
  /\bf+[\W_]*u+[\W_]*c+[\W_]*k+/i,
  /\bs+[\W_]*h+[\W_]*i+[\W_]*t+\b/i,
  /\bb+[\W_]*i+[\W_]*t+[\W_]*c+[\W_]*h+/i,
  /\ba+[\W_]*s+[\W_]*s+[\W_]*h+[\W_]*o+[\W_]*l+[\W_]*e+/i,
  /\bb+[\W_]*a+[\W_]*s+[\W_]*t+[\W_]*a+[\W_]*r+[\W_]*d+/i,
  /\bc+[\W_]*u+[\W_]*n+[\W_]*t+/i,
  /\bd+[\W_]*i+[\W_]*c+[\W_]*k+[\W_]*h*e*a*d*\b/i,
  /\bw+[\W_]*h+[\W_]*o+[\W_]*r+[\W_]*e+\b/i,
  /\bs+[\W_]*l+[\W_]*u+[\W_]*t+\b/i,
  /\bn+[\W_]*i+[\W_]*g+[\W_]*g+/i,
  /\bf+[\W_]*a+[\W_]*g+[\W_]*g*o*t*/i,
  /\br+[\W_]*e+[\W_]*t+[\W_]*a+[\W_]*r+[\W_]*d+/i,
  /\bm+[\W_]*a+[\W_]*d+[\W_]*a+[\W_]*r+[\W_]*c+[\W_]*h+[\W_]*o+[\W_]*d+/i,
  /\bb+[\W_]*h+[\W_]*e+[\W_]*n+[\W_]*c+[\W_]*h+[\W_]*o+[\W_]*d+/i,
  /\bc+[\W_]*h+[\W_]*u+[\W_]*t+[\W_]*i+[\W_]*y+[\W_]*a+/i,
  /\bb+[\W_]*h+[\W_]*o+[\W_]*s+[\W_]*d+[\W_]*i+[\W_]*k+[\W_]*e*/i,
  /\bg+[\W_]*a+[\W_]*n+[\W_]*d+[\W_]*u+/i,
  /\bh+[\W_]*a+[\W_]*r+[\W_]*a+[\W_]*m+[\W_]*i+/i,
  /\br+[\W_]*a+[\W_]*n+[\W_]*d+[\W_]*i+/i,
  /\b(mc|bc|bsdk|stfu|gtfo|kys)\b/i,
  /\b(kill\s+yourself|go\s+die|hope\s+you\s+die|i\s+will\s+kill\s+you|bomb\s+the\s+stadium)\b/i,
  /\b(you\s+are|u\s+r|ur)\s+(an?\s+)?(idiot|moron|stupid|trash|scum|loser|pathetic|garbage)\b/i,
  /\b(stupid\s+idiot|fucking\s+loser|useless\s+trash|dirty\s+cheater)\b/i,
];

function getActiveProvider() {
  const { ai } = config;
  const preferred = ai.provider;
  if (preferred === 'gemini' && ai.geminiApiKey) return 'gemini';
  if (preferred === 'groq' && ai.groqApiKey) return 'groq';
  if (preferred === 'openrouter' && ai.openrouterApiKey) return 'openrouter';
  if (preferred === 'openai' && ai.openaiApiKey) return 'openai';
  if (preferred === 'none' || preferred === 'local') return null;

  if (ai.geminiApiKey) return 'gemini';
  if (ai.groqApiKey) return 'groq';
  if (ai.openrouterApiKey) return 'openrouter';
  if (ai.openaiApiKey) return 'openai';
  return null;
}

async function callLLM({ systemPrompt, userPrompt, jsonMode = false, maxTokens = 160 }) {
  const provider = getActiveProvider();
  if (!provider) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.ai.timeoutMs);

  try {
    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        config.ai.geminiModel,
      )}:generateContent?key=${encodeURIComponent(config.ai.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: maxTokens,
            ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
          },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    let endpoint = 'https://api.openai.com/v1/chat/completions';
    let apiKey = config.ai.openaiApiKey;
    let model = config.ai.openaiModel;
    if (provider === 'groq') {
      endpoint = 'https://api.groq.com/openai/v1/chat/completions';
      apiKey = config.ai.groqApiKey;
      model = config.ai.groqModel;
    } else if (provider === 'openrouter') {
      endpoint = 'https://openrouter.ai/api/v1/chat/completions';
      apiKey = config.ai.openrouterApiKey;
      model = config.ai.openrouterModel;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: maxTokens,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function buildTemplateCommentary(ball) {
  const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
  if (ball.isWicket) {
    const outBatter = ball.dismissedBatter || ball.batter;
    const how =
      ball.dismissalType === 'bowled'
        ? 'clean bowled!'
        : ball.dismissalType === 'lbw'
          ? 'trapped plumb LBW!'
          : ball.dismissalType === 'run_out'
            ? 'caught short of the crease — run out!'
            : ball.dismissalType === 'stumped'
              ? 'smartly stumped down the track!'
              : 'caught in the deep!';
    return `${overLabel}: WICKET! ${ball.bowler} strikes — ${outBatter} is ${how}`;
  }

  if (ball.extraType === 'wide') {
    return `${overLabel}: Wide delivery from ${ball.bowler} to ${ball.batter}, ${ball.extras} extra run${
      ball.extras > 1 ? 's' : ''
    } added.`;
  }
  if (ball.extraType === 'noball') {
    return `${overLabel}: No ball by ${ball.bowler}! ${ball.runsOffBat} run${
      ball.runsOffBat === 1 ? '' : 's'
    } off ${ball.batter}'s bat plus 1 extra.`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    const label = ball.extraType === 'bye' ? 'bye' : 'leg bye';
    return `${overLabel}: ${ball.bowler} to ${ball.batter}, ${ball.extras} ${label}${ball.extras > 1 ? 's' : ''} taken.`;
  }

  if (ball.runsOffBat === 6) {
    return `${overLabel}: SIX! ${ball.batter} launches ${ball.bowler} cleanly over the ropes for 6 runs!`;
  }
  if (ball.runsOffBat === 4) {
    return `${overLabel}: FOUR! ${ball.batter} pierces the gap off ${ball.bowler} for a crisp boundary.`;
  }
  if (ball.runsOffBat === 0) {
    return `${overLabel}: Dot ball — tight delivery from ${ball.bowler}, defended solidly by ${ball.batter}.`;
  }
  if (ball.runsOffBat === 1) {
    return `${overLabel}: ${ball.batter} nudges ${ball.bowler} into the gap for a quick single.`;
  }
  return `${overLabel}: ${ball.batter} works ${ball.bowler} cleanly and scampers back for ${ball.runsOffBat} runs.`;
}

export async function generateAICommentary(ball) {
  const fallback = buildTemplateCommentary(ball);
  if (!getActiveProvider()) {
    return { commentary: fallback, source: 'template' };
  }

  const ballData = {
    over: ball.over,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    dismissalType: ball.dismissalType,
    dismissedBatter: ball.dismissedBatter,
  };

  const text = await callLLM({
    systemPrompt:
      'You are a crisp live cricket commentator. Write exactly ONE short single-line commentary sentence describing ONLY the JSON delivery provided. Never mention stadium names, weather, crowd, pitch, or any statistic not present in the JSON.',
    userPrompt: `Delivery JSON:\n${JSON.stringify(ballData)}`,
    maxTokens: 90,
  });

  if (!text) return { commentary: fallback, source: 'template' };
  const singleLine = text.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  return {
    commentary: singleLine.slice(0, 220) || fallback,
    source: 'ai',
  };
}

export async function moderateChatMessage(text) {
  const clean = String(text || '').trim();
  if (!clean) {
    return { allowed: false, reason: 'Message cannot be empty' };
  }

  // Deterministic fast abuse check
  for (const pattern of PROFANITY_PATTERNS) {
    if (pattern.test(clean)) {
      return {
        allowed: false,
        reason: 'Message violates fan chat guidelines (abusive or profane language).',
      };
    }
  }

  if (getActiveProvider()) {
    const raw = await callLLM({
      systemPrompt:
        'You moderate live cricket fan chat. Block hate speech, slurs, profanity, harassment, threats, or personal abuse. Allow normal enthusiastic cricket cheering (e.g. "smash them", "kill the chase", "what a hit", "go team"). Respond ONLY with JSON: {"allowed": true|false, "reason": "..."}.',
      userPrompt: `Chat message: ${JSON.stringify(clean)}`,
      jsonMode: true,
      maxTokens: 80,
    });
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.allowed === false) {
          return {
            allowed: false,
            reason: parsed.reason || 'Message flagged by AI moderation.',
          };
        }
      } catch {
        // fall through to local allow
      }
    }
  }

  return { allowed: true, reason: null };
}

function buildFactLedger(matchState, cycleBalls, summaries = []) {
  const allBatters = [];
  const allBowlers = [];
  for (const innNum of [1, 2]) {
    const inn = innNum === 1 ? matchState.innings1 : matchState.innings2;
    if (!inn) continue;
    for (const b of inn.batters) {
      allBatters.push({ innings: innNum, team: inn.battingShort, ...b });
    }
    for (const bw of inn.bowlers) {
      allBowlers.push({ innings: innNum, team: inn.bowlingShort, ...bw });
    }
  }

  const playedBatters = allBatters.filter((b) => b.balls > 0 || b.out);
  const topScorerRuns = playedBatters.reduce((m, b) => Math.max(m, b.runs), -1);
  const topScorers = topScorerRuns >= 0 ? playedBatters.filter((b) => b.runs === topScorerRuns) : [];

  const bowledBowlers = allBowlers.filter((bw) => bw.legalBalls > 0 || bw.wides > 0 || bw.noballs > 0);
  const topWickets = bowledBowlers.reduce((m, bw) => Math.max(m, bw.wickets), -1);
  const topBowlers = topWickets > 0 ? bowledBowlers.filter((bw) => bw.wickets === topWickets) : [];

  const totalFours = cycleBalls.filter((b) => b.runsOffBat === 4 && b.extraType !== 'bye' && b.extraType !== 'legbye').length;
  const totalSixes = cycleBalls.filter((b) => b.runsOffBat === 6 && b.extraType !== 'bye' && b.extraType !== 'legbye').length;
  const totalExtras = cycleBalls.reduce((sum, b) => sum + Number(b.extras || 0), 0);

  return {
    matchId: matchState.matchId,
    title: matchState.title,
    format: matchState.format,
    status: matchState.status,
    currentInnings: matchState.currentInnings,
    oversLimit: matchState.oversLimit,
    currentScore: {
      battingTeam: matchState.battingTeam,
      battingShort: matchState.battingShort,
      bowlingTeam: matchState.bowlingTeam,
      runs: matchState.runs,
      wickets: matchState.wickets,
      overs: matchState.overs,
      legalBalls: matchState.legalBalls,
      runRate: matchState.runRate,
      target: matchState.target,
      runsNeeded: matchState.runsNeeded,
      requiredRunRate: matchState.requiredRunRate,
      resultText: matchState.resultText,
    },
    innings1: {
      team: matchState.innings1.battingTeam,
      short: matchState.innings1.battingShort,
      runs: matchState.innings1.runs,
      wickets: matchState.innings1.wickets,
      overs: matchState.innings1.overs,
      runRate: matchState.innings1.runRate,
      oversBreakdown: matchState.innings1.oversBreakdown.map((o) => ({
        over: o.over,
        runs: o.runs,
        wickets: o.wickets,
      })),
    },
    innings2: matchState.innings2
      ? {
          team: matchState.innings2.battingTeam,
          short: matchState.innings2.battingShort,
          runs: matchState.innings2.runs,
          wickets: matchState.innings2.wickets,
          overs: matchState.innings2.overs,
          runRate: matchState.innings2.runRate,
          oversBreakdown: matchState.innings2.oversBreakdown.map((o) => ({
            over: o.over,
            runs: o.runs,
            wickets: o.wickets,
          })),
        }
      : null,
    batters: playedBatters.map((b) => ({
      name: b.name,
      innings: b.innings,
      team: b.team,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
      out: b.out,
      dismissalText: b.dismissalText,
    })),
    bowlers: bowledBowlers.map((bw) => ({
      name: bw.name,
      innings: bw.innings,
      team: bw.team,
      overs: bw.overs,
      runsConceded: bw.runsConceded,
      wickets: bw.wickets,
      economy: bw.economy,
    })),
    leaders: {
      topScorers: topScorers.map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, team: b.team })),
      topBowlers: topBowlers.map((bw) => ({
        name: bw.name,
        wickets: bw.wickets,
        runsConceded: bw.runsConceded,
        overs: bw.overs,
        team: bw.team,
      })),
      totalFours,
      totalSixes,
      totalExtras,
      totalBallsRecorded: cycleBalls.length,
    },
    lastBall: cycleBalls.length ? cycleBalls[cycleBalls.length - 1] : null,
    inningsSummaries: summaries,
  };
}

const UNANSWERABLE_PATTERNS = [
  /\b(weather|rain|forecast|temperature|humidity|wind|dew|pitch\s+report)\b/i,
  /\b(umpire|referee|coach|owner|sponsor|ticket|price|salary|auction|net\s+worth|contract)\b/i,
  /\b(toss|captain|vice\s*captain|crowd|attendance|capacity)\b/i,
  /\b(age|born|birthday|wife|height|career|odi|test\s+match|world\s+cup|2011|2019|2023|2024|yesterday|tomorrow|next\s+match|future|predict\s+who|who\s+will\s+win)\b/i,
  /\b(bitcoin|stock|recipe|president|prime\s+minister|capital\s+of|python|javascript)\b/i,
];

function deterministicAnswer(question, ledger) {
  const q = question.toLowerCase().trim();

  if (UNANSWERABLE_PATTERNS.some((p) => p.test(q))) {
    return {
      answered: true,
      answer:
        'I cannot answer that from the stored match data. The stored match data only contains recorded balls, team scores, overs, run rates, batter stats, and bowler figures for this match.',
    };
  }

  if (ledger.leaders.totalBallsRecorded === 0) {
    return {
      answered: true,
      answer: 'No balls have been recorded in this match yet, so no batting or bowling figures exist yet.',
    };
  }

  // Top scorer / leading run scorer
  if (/(top\s*scorer|highest\s*scorer|most\s*runs|leading\s*scorer|highest\s*score\s*by|best\s*batter|who\s*scored\s*(the\s*)?most)/.test(q)) {
    const tops = ledger.leaders.topScorers;
    if (!tops.length) {
      return { answered: true, answer: 'No batter has recorded a run or faced a ball yet in the stored data.' };
    }
    if (tops.length === 1) {
      const t = tops[0];
      return {
        answered: true,
        answer: `${t.name} (${t.team}) is the top scorer with ${t.runs} run${t.runs === 1 ? '' : 's'} off ${t.balls} ball${t.balls === 1 ? '' : 's'}.`,
      };
    }
    const list = tops.map((t) => `${t.name} (${t.team}: ${t.runs} off ${t.balls} balls)`).join(' and ');
    return { answered: true, answer: `The top scorers are tied: ${list}.` };
  }

  // Top wicket-taker / best bowler
  if (/(most\s*wickets|top\s*bowler|leading\s*wicket|highest\s*wickets|best\s*bowler|who\s*took\s*(the\s*)?most\s*wickets)/.test(q)) {
    const tops = ledger.leaders.topBowlers;
    if (!tops.length) {
      return { answered: true, answer: 'No bowler has taken a wicket yet in the stored match data.' };
    }
    if (tops.length === 1) {
      const bw = tops[0];
      return {
        answered: true,
        answer: `${bw.name} (${bw.team}) leads the wicket chart with ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} (${bw.overs} overs, ${bw.runsConceded} runs conceded).`,
      };
    }
    const list = tops.map((bw) => `${bw.name} (${bw.wickets}/${bw.runsConceded} in ${bw.overs} ov)`).join(' and ');
    return { answered: true, answer: `Top wicket-takers are tied: ${list}.` };
  }

  // Specific player lookup (match full name or surname token)
  const matchedBatter = ledger.batters.find((b) => {
    const full = b.name.toLowerCase();
    const parts = full.replace(/\./g, '').split(/\s+/).filter((p) => p.length > 2);
    return q.includes(full) || parts.some((p) => new RegExp(`\\b${p}\\b`, 'i').test(q));
  });
  const matchedBowler = ledger.bowlers.find((bw) => {
    const full = bw.name.toLowerCase();
    const parts = full.replace(/\./g, '').split(/\s+/).filter((p) => p.length > 2);
    return q.includes(full) || parts.some((p) => new RegExp(`\\b${p}\\b`, 'i').test(q));
  });

  if (matchedBatter || matchedBowler) {
    const segments = [];
    if (matchedBatter) {
      segments.push(
        `${matchedBatter.name} (${matchedBatter.team}) scored ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours} fours, ${matchedBatter.sixes} sixes, SR ${matchedBatter.strikeRate}, ${matchedBatter.dismissalText})`,
      );
    }
    if (matchedBowler) {
      segments.push(
        `${matchedBowler.name} (${matchedBowler.team}) bowled ${matchedBowler.overs} overs, conceding ${matchedBowler.runsConceded} runs with ${matchedBowler.wickets} wicket${matchedBowler.wickets === 1 ? '' : 's'} (Econ ${matchedBowler.economy})`,
      );
    }
    return { answered: true, answer: `${segments.join('; ')}.` };
  }

  // Score / run rate / target / wickets
  if (/(what\s*is\s*(the\s*)?score|current\s*score|how\s*many\s*runs|run\s*rate|target|overs\s*bowled|scorecard|who\s*is\s*winning)/.test(q)) {
    const s = ledger.currentScore;
    const base = `${s.battingTeam} are ${s.runs}/${s.wickets} in ${s.overs} overs (Run Rate: ${s.runRate})`;
    const extra = s.target
      ? `, chasing ${s.target} (${s.runsNeeded} needed from ${matchBallsText(ledger.currentInnings, s)}).`
      : '.';
    return { answered: true, answer: `${base}${extra}` };
  }

  // Boundaries / sixes / fours / extras
  if (/\b(sixes|six|fours|four|boundaries|extras)\b/.test(q)) {
    return {
      answered: true,
      answer: `In the recorded match balls so far, there have been ${ledger.leaders.totalFours} fours, ${ledger.leaders.totalSixes} sixes, and ${ledger.leaders.totalExtras} extra runs.`,
    };
  }

  // Last ball
  if (/(last\s*ball|latest\s*ball|recent\s*ball|previous\s*ball)/.test(q) && ledger.lastBall) {
    return {
      answered: true,
      answer: `Last recorded delivery (seq #${ledger.lastBall.seq}): ${ledger.lastBall.commentary}`,
    };
  }

  // Over N runs query
  const overMatch = q.match(/\bover\s*(\d+)\b/);
  if (overMatch) {
    const overNum = Number(overMatch[1]);
    const inn = ledger.currentInnings === 2 && ledger.innings2 ? ledger.innings2 : ledger.innings1;
    const ov = inn.oversBreakdown.find((o) => o.over === overNum);
    if (!ov) {
      return {
        answered: true,
        answer: `I cannot answer that: Over ${overNum} of innings ${ledger.currentInnings} has not been recorded in the stored data yet.`,
      };
    }
    return {
      answered: true,
      answer: `In Over ${overNum} (${inn.short}), ${ov.runs} run${ov.runs === 1 ? '' : 's'} and ${ov.wickets} wicket${ov.wickets === 1 ? '' : 's'} were recorded.`,
    };
  }

  return { answered: false, answer: null };
}

function matchBallsText(innings, s) {
  return s.runsNeeded === 0 ? 'target reached' : `required rate ${s.requiredRunRate ?? 'N/A'}`;
}

export async function answerMatchQuestion(question, matchState, cycleBalls, summaries = []) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) {
    return 'Please ask a question about the match.';
  }

  const ledger = buildFactLedger(matchState, cycleBalls, summaries);
  const direct = deterministicAnswer(cleanQuestion, ledger);
  if (direct.answered) {
    return direct.answer;
  }

  // If an LLM provider is configured, allow grounded answering strictly from the Fact Ledger
  if (getActiveProvider()) {
    const llmAnswer = await callLLM({
      systemPrompt:
        'You answer cricket fan questions ONLY using the provided MATCH_LEDGER JSON. NEVER invent, estimate, or extrapolate any number, name, or external fact. If the answer cannot be directly derived from MATCH_LEDGER, reply exactly: "I cannot answer that from the stored match data." Keep answers to 1-2 concise sentences.',
      userPrompt: `MATCH_LEDGER:\n${JSON.stringify(ledger)}\n\nQUESTION: ${cleanQuestion}`,
      maxTokens: 160,
    });
    if (llmAnswer) {
      return llmAnswer;
    }
  }

  return 'I cannot answer that from the stored match data. Try asking about the current score, top scorer, top bowler, run rate, boundaries, or a player in this match.';
}

export async function generateInningsSummary({ match, inningsNum, inningsStats, inningsBalls }) {
  const topBatter = [...inningsStats.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowler = [...inningsStats.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0];
  const bestOver = [...inningsStats.oversBreakdown].sort((a, b) => b.runs - a.runs)[0];

  const finalScore = `${inningsStats.runs}/${inningsStats.wickets} (${inningsStats.overs} ov, RR ${inningsStats.runRate})`;

  const fallbackHighlights = [
    topBatter
      ? `Batting standout: ${topBatter.name} made ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6, SR ${topBatter.strikeRate}).`
      : `${inningsStats.battingTeam} finished on ${finalScore}.`,
    topBowler
      ? `Bowling spearhead: ${topBowler.name} returned ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.overs} overs (Econ ${topBowler.economy}).`
      : `Bowling unit conceded ${inningsStats.extras.total} extras in ${inningsStats.overs} overs.`,
    bestOver
      ? `Momentum surge: Over ${bestOver.over} yielded ${bestOver.runs} runs (${inningsStats.fours} fours, ${inningsStats.sixes} sixes in innings).`
      : `Boundary count: ${inningsStats.fours} fours and ${inningsStats.sixes} sixes across the innings.`,
  ];

  const fallbackSummary = `${inningsStats.battingTeam} posted ${finalScore} in Innings ${inningsNum} against ${inningsStats.bowlingTeam}.`;

  if (getActiveProvider()) {
    const ledger = {
      matchTitle: match.title,
      innings: inningsNum,
      battingTeam: inningsStats.battingTeam,
      bowlingTeam: inningsStats.bowlingTeam,
      finalScore,
      topBatter,
      topBowler,
      bestOver: bestOver ? { over: bestOver.over, runs: bestOver.runs, wickets: bestOver.wickets } : null,
      fours: inningsStats.fours,
      sixes: inningsStats.sixes,
      extras: inningsStats.extras.total,
      ballsCount: inningsBalls.length,
    };
    const raw = await callLLM({
      systemPrompt:
        'Summarize this completed cricket innings strictly from the provided JSON. Do NOT invent any numbers or facts. Respond ONLY with JSON: {"summary": "1 concise sentence", "highlights": ["highlight 1", "highlight 2", "highlight 3"]}.',
      userPrompt: JSON.stringify(ledger),
      jsonMode: true,
      maxTokens: 240,
    });
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.summary && Array.isArray(parsed.highlights) && parsed.highlights.length === 3) {
          return {
            finalScore,
            summary: String(parsed.summary),
            highlights: parsed.highlights.map((h) => String(h)),
            source: 'ai',
          };
        }
      } catch {
        // fallback below
      }
    }
  }

  return {
    finalScore,
    summary: fallbackSummary,
    highlights: fallbackHighlights,
    source: 'template',
  };
}
