import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class PgStore {
  constructor(connectionString) {
    this.connectionString = connectionString;
    this.pool = null;
    this.driver = 'postgres';
  }

  async init() {
    this.pool = new Pool({ connectionString: this.connectionString });
    const schemaPath = path.join(__dirname, 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await this.pool.query(schemaSql);
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  _mapUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      passwordHash: row.password_hash,
      role: row.role,
      createdAt: new Date(row.created_at).toISOString(),
    };
  }

  _mapMatch(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      format: row.format,
      venue: row.venue,
      teamA: typeof row.team_a === 'string' ? JSON.parse(row.team_a) : row.team_a,
      teamB: typeof row.team_b === 'string' ? JSON.parse(row.team_b) : row.team_b,
      oversLimit: Number(row.overs_limit),
      currentInnings: Number(row.current_innings),
      cycle: Number(row.cycle),
      status: row.status,
      nextSeq: Number(row.next_seq),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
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
      timestamp: new Date(row.created_at).toISOString(),
    };
  }

  async getUserByEmail(email) {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
    return this._mapUser(rows[0]);
  }

  async getUserById(id) {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
    return this._mapUser(rows[0]);
  }

  async createUser({ id, email, name, passwordHash, role }) {
    try {
      const { rows } = await this.pool.query(
        'INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [id, email.toLowerCase(), name, passwordHash, role],
      );
      return this._mapUser(rows[0]);
    } catch (err) {
      if (err.code === '23505') {
        const conflict = new Error('Email already registered');
        conflict.code = 'DUPLICATE_EMAIL';
        throw conflict;
      }
      throw err;
    }
  }

  async listMatches() {
    const { rows } = await this.pool.query(
      "SELECT * FROM matches ORDER BY CASE WHEN id = 'demo' THEN 0 ELSE 1 END, created_at ASC",
    );
    return rows.map((r) => this._mapMatch(r));
  }

  async getMatch(id) {
    const { rows } = await this.pool.query('SELECT * FROM matches WHERE id = $1', [id]);
    return this._mapMatch(rows[0]);
  }

  async upsertMatch(match) {
    await this.pool.query(
      `INSERT INTO matches (id, title, format, venue, team_a, team_b, overs_limit, current_innings, cycle, status, next_seq)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11)
       ON CONFLICT (id) DO NOTHING`,
      [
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
      ],
    );
    return this.getMatch(match.id);
  }

  async getCycleBalls(matchId, cycle) {
    const { rows } = await this.pool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
      [matchId, cycle],
    );
    return rows.map((r) => this._mapBall(r));
  }

  async getBallsSince(matchId, sinceSeq = 0) {
    const { rows } = await this.pool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC',
      [matchId, Number(sinceSeq || 0)],
    );
    return rows.map((r) => this._mapBall(r));
  }

  async appendBallAtomic(matchId, builderFn) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const matchRes = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
      if (!matchRes.rows.length) {
        await client.query('ROLLBACK');
        return null;
      }
      const match = this._mapMatch(matchRes.rows[0]);
      const cycleRes = await client.query(
        'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq ASC',
        [matchId, match.cycle],
      );
      const cycleBalls = cycleRes.rows.map((r) => this._mapBall(r));

      const plan = builderFn({ match, cycleBalls });
      if (!plan) {
        await client.query('ROLLBACK');
        return null;
      }

      const { newCycle, newInnings, newStatus, ballInput } = plan;
      const targetCycle = newCycle ?? match.cycle;
      const seq = match.nextSeq;

      const insertRes = await client.query(
        `INSERT INTO balls (
          match_id, seq, cycle, innings, over_num, ball_in_over, legal_balls_in_innings,
          batter, non_striker, bowler, runs_off_bat, extras, extra_type,
          is_legal, is_wicket, dismissal_type, dismissed_batter, commentary, commentary_source
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
        RETURNING *`,
        [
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
          ballInput.isLegal,
          ballInput.isWicket,
          ballInput.dismissalType,
          ballInput.dismissedBatter,
          ballInput.commentary,
          ballInput.commentarySource || 'template',
        ],
      );

      await client.query(
        `UPDATE matches SET current_innings = $1, cycle = $2, status = $3, next_seq = $4, updated_at = NOW() WHERE id = $5`,
        [newInnings ?? match.currentInnings, targetCycle, newStatus ?? match.status, seq + 1, matchId],
      );

      if (seq > 2000) {
        await client.query('DELETE FROM balls WHERE match_id = $1 AND seq < $2', [matchId, seq - 1800]);
      }

      await client.query('COMMIT');

      const updatedMatch = await this.getMatch(matchId);
      const updatedCycleBalls = await this.getCycleBalls(matchId, updatedMatch.cycle);
      return {
        ball: this._mapBall(insertRes.rows[0]),
        match: updatedMatch,
        cycleBalls: updatedCycleBalls,
        previousCycle: targetCycle !== match.cycle ? match.cycle : null,
      };
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async updateBallCommentary(matchId, seq, commentary, source = 'ai') {
    await this.pool.query(
      'UPDATE balls SET commentary = $1, commentary_source = $2 WHERE match_id = $3 AND seq = $4',
      [commentary, source, matchId, seq],
    );
  }

  async createPrediction({ id, matchId, cycle, userId, innings, over, bucket }) {
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO predictions (id, match_id, cycle, user_id, innings, over_num, bucket)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [id, matchId, cycle, userId, innings, over, bucket],
      );
      return rows[0];
    } catch (err) {
      if (err.code === '23505') {
        const conflict = new Error('You have already submitted a prediction for this over');
        conflict.code = 'DUPLICATE_PREDICTION';
        throw conflict;
      }
      throw err;
    }
  }

  async getUserPredictions(matchId, cycle, userId) {
    const { rows } = await this.pool.query(
      `SELECT * FROM predictions WHERE match_id = $1 AND cycle = $2 AND user_id = $3 ORDER BY innings ASC, over_num ASC`,
      [matchId, cycle, userId],
    );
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
      createdAt: new Date(r.created_at).toISOString(),
      scoredAt: r.scored_at ? new Date(r.scored_at).toISOString() : null,
    }));
  }

  async getPendingPredictionsForOver(matchId, cycle, innings, over) {
    const { rows } = await this.pool.query(
      `SELECT * FROM predictions WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND status = 'pending'`,
      [matchId, cycle, innings, over],
    );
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      for (const u of updates) {
        await client.query(
          `UPDATE predictions SET status = 'scored', actual_runs = $1, actual_bucket = $2, points = $3, scored_at = NOW() WHERE id = $4`,
          [u.actualRuns, u.actualBucket, u.points, u.id],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getLeaderboard(matchId) {
    const { rows } = await this.pool.query(
      `SELECT
         u.id AS user_id,
         u.name AS name,
         COALESCE(SUM(p.points), 0) AS points,
         SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END) AS exact_hits,
         SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END) AS close_hits,
         COUNT(p.id) AS total_predictions
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
       GROUP BY u.id, u.name
       ORDER BY points DESC, exact_hits DESC, u.name ASC
       LIMIT 50`,
      [matchId],
    );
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
    const { rows } = await this.pool.query(
      `INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [id, matchId, userId, userName, userRole, text],
    );
    const r = rows[0];
    return {
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      userRole: r.user_role,
      text: r.text,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async getRecentChat(matchId, limit = 50) {
    const { rows } = await this.pool.query(
      'SELECT * FROM chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2',
      [matchId, limit],
    );
    return rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      userRole: r.user_role,
      text: r.text,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  async saveInningsSummary({ id, matchId, cycle, innings, battingTeam, finalScore, summary, highlights, source }) {
    const { rows } = await this.pool.query(
      `INSERT INTO innings_summaries (id, match_id, cycle, innings, batting_team, final_score, summary, highlights, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
       ON CONFLICT (match_id, cycle, innings) DO UPDATE SET
         summary = EXCLUDED.summary,
         highlights = EXCLUDED.highlights,
         source = EXCLUDED.source
       RETURNING *`,
      [id, matchId, cycle, innings, battingTeam, finalScore, summary, JSON.stringify(highlights), source || 'template'],
    );
    const r = rows[0];
    return {
      id: r.id,
      matchId: r.match_id,
      cycle: Number(r.cycle),
      innings: Number(r.innings),
      battingTeam: r.batting_team,
      finalScore: r.final_score,
      summary: r.summary,
      highlights: typeof r.highlights === 'string' ? JSON.parse(r.highlights) : r.highlights,
      source: r.source,
      createdAt: new Date(r.created_at).toISOString(),
    };
  }

  async getInningsSummaries(matchId, cycle) {
    const { rows } = await this.pool.query(
      'SELECT * FROM innings_summaries WHERE match_id = $1 AND cycle = $2 ORDER BY innings ASC',
      [matchId, cycle],
    );
    return rows.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      cycle: Number(r.cycle),
      innings: Number(r.innings),
      battingTeam: r.batting_team,
      finalScore: r.final_score,
      summary: r.summary,
      highlights: typeof r.highlights === 'string' ? JSON.parse(r.highlights) : r.highlights,
      source: r.source,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }
}
