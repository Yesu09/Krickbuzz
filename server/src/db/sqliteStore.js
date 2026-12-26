import fs from 'node:fs';
import path from 'node:path';

export class SqliteStore {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
    this.driver = 'sqlite';
    this.writeQueues = new Map();
  }

  async init() {
    const dir = path.dirname(this.dbPath);
    fs.mkdirSync(dir, { recursive: true });
    const { DatabaseSync } = await import('node:sqlite');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        format TEXT NOT NULL,
        venue TEXT NOT NULL,
        team_a TEXT NOT NULL,
        team_b TEXT NOT NULL,
        overs_limit INTEGER NOT NULL,
        current_innings INTEGER NOT NULL DEFAULT 1,
        cycle INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'live',
        next_seq INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS balls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        cycle INTEGER NOT NULL DEFAULT 1,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        legal_balls_in_innings INTEGER NOT NULL,
        batter TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        runs_off_bat INTEGER NOT NULL DEFAULT 0,
        extras INTEGER NOT NULL DEFAULT 0,
        extra_type TEXT,
        is_legal INTEGER NOT NULL DEFAULT 1,
        is_wicket INTEGER NOT NULL DEFAULT 0,
        dismissal_type TEXT,
        dismissed_batter TEXT,
        commentary TEXT NOT NULL,
        commentary_source TEXT NOT NULL DEFAULT 'template',
        created_at TEXT NOT NULL,
        UNIQUE (match_id, seq)
      );

      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls (match_id, cycle, seq);

      CREATE TABLE IF NOT EXISTS predictions (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        cycle INTEGER NOT NULL DEFAULT 1,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        innings INTEGER NOT NULL,
        over_num INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
        status TEXT NOT NULL CHECK (status IN ('pending', 'scored')) DEFAULT 'pending',
        actual_runs INTEGER,
        actual_bucket TEXT,
        points INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        scored_at TEXT,
        UNIQUE (match_id, cycle, user_id, innings, over_num)
      );

      CREATE INDEX IF NOT EXISTS idx_predictions_match ON predictions (match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        user_name TEXT NOT NULL,
        user_role TEXT NOT NULL DEFAULT 'fan',
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages (match_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        cycle INTEGER NOT NULL DEFAULT 1,
        innings INTEGER NOT NULL,
        batting_team TEXT NOT NULL,
        final_score TEXT NOT NULL,
        summary TEXT NOT NULL,
        highlights TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'template',
        created_at TEXT NOT NULL,
        UNIQUE (match_id, cycle, innings)
      );
    `);
  }

  async close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  _serialize(key, fn) {
    const prev = this.writeQueues.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    this.writeQueues.set(
      key,
      next.catch(() => {}),
    );
    return next;
  }

  _mapUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      passwordHash: row.password_hash,
      role: row.role,
      createdAt: row.created_at,
    };
  }

  _mapMatch(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      format: row.format,
      venue: row.venue,
      teamA: JSON.parse(row.team_a),
      teamB: JSON.parse(row.team_b),
      oversLimit: Number(row.overs_limit),
      currentInnings: Number(row.current_innings),
      cycle: Number(row.cycle),
      status: row.status,
      nextSeq: Number(row.next_seq),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  _mapBall(row) {
    if (!row) return null;
    return {
      seq: Number(row.seq),
      matchId: row.match_id,
      cycle: Number(row.cycle),
      innings: Number(row.innings),
      over: Number(row.over_num),
      ballInOver: Number(row.ball_in_over),
      legalBalls: Number(row.legal_balls_in_innings),
      batter: row.batter,
      nonStriker: row.non_striker,
      bowler: row.bowler,
      runs: Number(row.runs_off_bat) + Number(row.extras),
      runsOffBat: Number(row.runs_off_bat),
      extras: Number(row.extras),
      extraType: row.extra_type || null,
      isLegal: Boolean(row.is_legal),
      isWicket: Boolean(row.is_wicket),
      dismissalType: row.dismissal_type || null,
      dismissedBatter: row.dismissed_batter || null,
      commentary: row.commentary,
      commentarySource: row.commentary_source || 'template',
      timestamp: row.created_at,
    };
  }

  async getUserByEmail(email) {
    const row = this.db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)').get(email);
    return this._mapUser(row);
  }

  async getUserById(id) {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    return this._mapUser(row);
  }

  async createUser({ id, email, name, passwordHash, role }) {
    const now = new Date().toISOString();
    try {
      this.db
        .prepare('INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, email.toLowerCase(), name, passwordHash, role, now);
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        const conflict = new Error('Email already registered');
        conflict.code = 'DUPLICATE_EMAIL';
        throw conflict;
      }
      throw err;
    }
    return this.getUserById(id);
  }

  async listMatches() {
    const rows = this.db.prepare('SELECT * FROM matches ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END, created_at ASC').all('demo');
    return rows.map((r) => this._mapMatch(r));
  }

  async getMatch(id) {
    const row = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    return this._mapMatch(row);
  }

  async upsertMatch(match) {
    const now = new Date().toISOString();
    const existing = await this.getMatch(match.id);
    if (existing) return existing;
    this.db
      .prepare(
        `INSERT INTO matches (id, title, format, venue, team_a, team_b, overs_limit, current_innings, cycle, status, next_seq, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        match.id,
        match.title,
        match.format || 'T5 Blitz',
        match.venue || 'Wankhede Night Arena',
        JSON.stringify(match.teamA),
        JSON.stringify(match.teamB),
        match.oversLimit || 5,
        match.currentInnings || 1,
        match.cycle || 1,
        match.status || 'live',
        match.nextSeq || 1,
        now,
        now,
      );
    return this.getMatch(match.id);
  }

  async getCycleBalls(matchId, cycle) {
    const rows = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
      .all(matchId, cycle);
    return rows.map((r) => this._mapBall(r));
  }

  async getBallsSince(matchId, sinceSeq = 0) {
    const rows = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
      .all(matchId, Number(sinceSeq || 0));
    return rows.map((r) => this._mapBall(r));
  }

  async appendBallAtomic(matchId, builderFn) {
    return this._serialize(`match:${matchId}`, async () => {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const matchRow = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
        if (!matchRow) {
          this.db.exec('ROLLBACK');
          return null;
        }
        let match = this._mapMatch(matchRow);

        const cycleBallRows = this.db
          .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
          .all(matchId, match.cycle);
        let cycleBalls = cycleBallRows.map((r) => this._mapBall(r));

        const plan = builderFn({ match, cycleBalls });
        if (!plan) {
          this.db.exec('ROLLBACK');
          return null;
        }

        const {
          newCycle,
          newInnings,
          newStatus,
          ballInput,
        } = plan;

        const targetCycle = newCycle ?? match.cycle;
        if (targetCycle !== match.cycle) {
          cycleBalls = [];
        }

        const seq = match.nextSeq;
        const now = new Date().toISOString();

        this.db
          .prepare(
            `INSERT INTO balls (
              match_id, seq, cycle, innings, over_num, ball_in_over, legal_balls_in_innings,
              batter, non_striker, bowler, runs_off_bat, extras, extra_type,
              is_legal, is_wicket, dismissal_type, dismissed_batter, commentary, commentary_source, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            matchId,
            seq,
            targetCycle,
            ballInput.innings,
            ballInput.over,
            ballInput.ballInOver,
            ballInput.legalBalls,
            ballInput.batter,
            ballInput.nonStriker,
            ballInput.bowler,
            ballInput.runsOffBat,
            ballInput.extras,
            ballInput.extraType,
            ballInput.isLegal ? 1 : 0,
            ballInput.isWicket ? 1 : 0,
            ballInput.dismissalType,
            ballInput.dismissedBatter,
            ballInput.commentary,
            ballInput.commentarySource || 'template',
            now,
          );

        this.db
          .prepare(
            `UPDATE matches SET current_innings = ?, cycle = ?, status = ?, next_seq = ?, updated_at = ? WHERE id = ?`,
          )
          .run(newInnings ?? match.currentInnings, targetCycle, newStatus ?? match.status, seq + 1, now, matchId);

        // Prune very old cycles if ball count grows beyond 2000 so demo loops forever cleanly
        if (seq > 2000) {
          this.db.prepare('DELETE FROM balls WHERE match_id = ? AND seq < ?').run(matchId, seq - 1800);
        }

        this.db.exec('COMMIT');

        const insertedRow = this.db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?').get(matchId, seq);
        const updatedMatch = await this.getMatch(matchId);
        const updatedCycleBalls = await this.getCycleBalls(matchId, updatedMatch.cycle);
        return {
          ball: this._mapBall(insertedRow),
          match: updatedMatch,
          cycleBalls: updatedCycleBalls,
          previousCycle: targetCycle !== match.cycle ? match.cycle : null,
        };
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    });
  }

  async updateBallCommentary(matchId, seq, commentary, source = 'ai') {
    this.db
      .prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?')
      .run(commentary, source, matchId, seq);
  }

  async createPrediction({ id, matchId, cycle, userId, innings, over, bucket }) {
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(
          `INSERT INTO predictions (id, match_id, cycle, user_id, innings, over_num, bucket, status, points, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
        )
        .run(id, matchId, cycle, userId, innings, over, bucket, now);
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) {
        const conflict = new Error('You have already submitted a prediction for this over');
        conflict.code = 'DUPLICATE_PREDICTION';
        throw conflict;
      }
      throw err;
    }
    return this.db.prepare('SELECT * FROM predictions WHERE id = ?').get(id);
  }

  async getUserPredictions(matchId, cycle, userId) {
    const rows = this.db
      .prepare(
        `SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND user_id = ? ORDER BY innings ASC, over_num ASC`,
      )
      .all(matchId, cycle, userId);
    return rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      cycle: Number(r.cycle),
      userId: r.user_id,
      innings: Number(r.innings),
      over: Number(r.over_num),
      bucket: r.bucket,
      status: r.status,
      actualRuns: r.actual_runs !== null ? Number(r.actual_runs) : null,
      actualBucket: r.actual_bucket || null,
      points: Number(r.points),
      createdAt: r.created_at,
      scoredAt: r.scored_at || null,
    }));
  }

  async getPendingPredictionsForOver(matchId, cycle, innings, over) {
    const rows = this.db
      .prepare(
        `SELECT * FROM predictions WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND status = 'pending'`,
      )
      .all(matchId, cycle, innings, over);
    return rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      cycle: Number(r.cycle),
      userId: r.user_id,
      innings: Number(r.innings),
      over: Number(r.over_num),
      bucket: r.bucket,
    }));
  }

  async markPredictionsScored(updates) {
    if (!updates.length) return;
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `UPDATE predictions SET status = 'scored', actual_runs = ?, actual_bucket = ?, points = ?, scored_at = ? WHERE id = ?`,
    );
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const u of updates) {
        stmt.run(u.actualRuns, u.actualBucket, u.points, now, u.id);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async getLeaderboard(matchId) {
    const rows = this.db
      .prepare(
        `SELECT
           u.id AS user_id,
           u.name AS name,
           COALESCE(SUM(p.points), 0) AS points,
           SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
           SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS close_hits,
           COUNT(p.id) AS total_predictions
         FROM predictions p
         JOIN users u ON u.id = p.user_id
         WHERE p.match_id = ?
         GROUP BY u.id, u.name
         ORDER BY points DESC, exact_hits DESC, u.name ASC
         LIMIT 50`,
      )
      .all(matchId);

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.user_id,
      name: r.name,
      points: Number(r.points),
      exactHits: Number(r.exact_hits),
      closeHits: Number(r.close_hits),
      totalPredictions: Number(r.total_predictions),
    }));
  }

  async createChatMessage({ id, matchId, userId, userName, userRole, text }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, matchId, userId, userName, userRole, text, now);

    return {
      id,
      matchId,
      userId,
      userName,
      userRole,
      text,
      createdAt: now,
    };
  }

  async getRecentChat(matchId, limit = 50) {
    const rows = this.db
      .prepare('SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(matchId, limit);
    return rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      userRole: r.user_role,
      text: r.text,
      createdAt: r.created_at,
    }));
  }

  async saveInningsSummary({ id, matchId, cycle, innings, battingTeam, finalScore, summary, highlights, source }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO innings_summaries (id, match_id, cycle, innings, batting_team, final_score, summary, highlights, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (match_id, cycle, innings) DO UPDATE SET
           summary = excluded.summary,
           highlights = excluded.highlights,
           source = excluded.source`,
      )
      .run(id, matchId, cycle, innings, battingTeam, finalScore, summary, JSON.stringify(highlights), source || 'template', now);
    return {
      id,
      matchId,
      cycle,
      innings,
      battingTeam,
      finalScore,
      summary,
      highlights,
      source: source || 'template',
      createdAt: now,
    };
  }

  async getInningsSummaries(matchId, cycle) {
    const rows = this.db
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC')
      .all(matchId, cycle);
    return rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      cycle: Number(r.cycle),
      innings: Number(r.innings),
      battingTeam: r.batting_team,
      finalScore: r.final_score,
      summary: r.summary,
      highlights: JSON.parse(r.highlights),
      source: r.source,
      createdAt: r.created_at,
    }));
  }
}
