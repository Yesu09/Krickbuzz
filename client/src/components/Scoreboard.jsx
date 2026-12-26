import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Activity } from 'lucide-react';

export function ballPillClass(ball) {
  if (ball.isWicket) return 'ball-pill is-wicket';
  if (ball.extraType) return 'ball-pill is-extra';
  if (ball.runs === 6 || ball.runsOffBat === 6) return 'ball-pill is-six';
  if (ball.runs === 4 || ball.runsOffBat === 4) return 'ball-pill is-four';
  return 'ball-pill';
}

export function Scoreboard({ scoreboard, loading }) {
  const [showFullCard, setShowFullCard] = useState(false);

  if (loading || !scoreboard) {
    return (
      <section className="card scoreboard-card" aria-label="Live Scoreboard">
        <div className="skeleton" style={{ width: '55%', marginBottom: 12 }} />
        <div className="skeleton" style={{ width: '40%', height: 34, marginBottom: 12 }} />
        <div className="skeleton" style={{ width: '100%', height: 48 }} />
      </section>
    );
  }

  const strikers = scoreboard.batters?.filter((b) => !b.out && (b.isStriker || b.isNonStriker)) || [];
  const striker = strikers.find((b) => b.isStriker) || strikers[0];
  const nonStriker = strikers.find((b) => !b.isStriker) || strikers[1];
  const currentBowler = scoreboard.bowlers?.find((bw) => bw.isCurrent) || scoreboard.bowlers?.[0];

  const activeInnings = scoreboard.currentInnings === 2 && scoreboard.innings2 ? scoreboard.innings2 : scoreboard.innings1;

  return (
    <section className="card scoreboard-card" aria-label="Live Scoreboard">
      <div className="match-meta-row">
        <span className="match-title-text">
          {scoreboard.title} · {scoreboard.format} · {scoreboard.venue} (Loop #{scoreboard.cycle})
        </span>
        <span className={`status-chip ${scoreboard.status}`}>
          {scoreboard.status === 'innings_break'
            ? 'Innings Break'
            : scoreboard.status === 'completed'
              ? 'Final'
              : `Innings ${scoreboard.currentInnings} Live`}
        </span>
      </div>

      <div className="score-main-grid" aria-live="polite">
        <div>
          <div className="team-score-row">
            <span className="team-short-tag">{scoreboard.battingShort}</span>
            <span className="big-score tabular">
              {scoreboard.runs}/{scoreboard.wickets}
            </span>
            <span className="overs-text tabular">
              ({scoreboard.overs} / {scoreboard.oversLimit} ov)
            </span>
          </div>
          {scoreboard.innings2 && (
            <div style={{ marginTop: 4, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              {scoreboard.innings1.battingShort}: {scoreboard.innings1.runs}/{scoreboard.innings1.wickets} ({scoreboard.innings1.overs} ov)
            </div>
          )}
        </div>

        <div className="rr-stack">
          <span className="rr-label">Current RR</span>
          <span className="rr-value tabular">{Number(scoreboard.runRate || 0).toFixed(2)}</span>
          {scoreboard.requiredRunRate !== null && scoreboard.status !== 'completed' && (
            <span style={{ fontSize: '0.73rem', color: 'var(--accent-amber)' }} className="tabular">
              RRR {Number(scoreboard.requiredRunRate).toFixed(2)}
            </span>
          )}
        </div>
      </div>

      {scoreboard.target !== null && !scoreboard.resultText && (
        <div className="chase-banner">
          Target {scoreboard.target} · {scoreboard.battingShort} need {scoreboard.runsNeeded} run
          {scoreboard.runsNeeded === 1 ? '' : 's'} from {scoreboard.ballsRemaining} legal ball
          {scoreboard.ballsRemaining === 1 ? '' : 's'}
        </div>
      )}

      {scoreboard.resultText && <div className="chase-banner">🏆 {scoreboard.resultText}</div>}

      <div className="crease-grid">
        <div className="crease-pill">
          <div>
            <span className="crease-role">Striker *</span>
            <strong>{striker ? striker.name : '—'}</strong>
          </div>
          <span className="tabular">
            {striker ? `${striker.runs} (${striker.balls})` : '0 (0)'}
          </span>
        </div>

        <div className="crease-pill">
          <div>
            <span className="crease-role">Non-Striker</span>
            <strong>{nonStriker ? nonStriker.name : '—'}</strong>
          </div>
          <span className="tabular">
            {nonStriker ? `${nonStriker.runs} (${nonStriker.balls})` : '0 (0)'}
          </span>
        </div>

        <div className="crease-pill">
          <div>
            <span className="crease-role">Bowler</span>
            <strong>{currentBowler ? currentBowler.name : '—'}</strong>
          </div>
          <span className="tabular">
            {currentBowler ? `${currentBowler.wickets}/${currentBowler.runsConceded} (${currentBowler.overs})` : '0/0 (0.0)'}
          </span>
        </div>
      </div>

      <div className="over-strip">
        <span className="over-strip-label">Recent balls:</span>
        {scoreboard.recentBalls?.length ? (
          scoreboard.recentBalls.map((b) => (
            <span key={b.seq} className={`${ballPillClass(b)} tabular`} title={`Seq #${b.seq}`}>
              {b.badge}
            </span>
          ))
        ) : (
          <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>Waiting for first delivery…</span>
        )}
      </div>

      <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setShowFullCard((v) => !v)}
          aria-expanded={showFullCard}
        >
          <Activity size={14} aria-hidden="true" />
          <span>{showFullCard ? 'Hide Full Scorecard' : 'View Full Scorecard'}</span>
          {showFullCard ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
        </button>
      </div>

      {showFullCard && (
        <div className="scorecard-table-wrap">
          <table className="stats-table" aria-label="Batting scorecard">
            <thead>
              <tr>
                <th>Batter ({activeInnings.battingShort})</th>
                <th className="num">R</th>
                <th className="num">B</th>
                <th className="num">4s</th>
                <th className="num">6s</th>
                <th className="num">SR</th>
              </tr>
            </thead>
            <tbody>
              {activeInnings.batters.map((b) => (
                <tr key={b.name}>
                  <td>
                    <strong>{b.name}</strong>
                    {b.isStriker ? '*' : ''}
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{b.dismissalText}</div>
                  </td>
                  <td className="num tabular">{b.runs}</td>
                  <td className="num tabular">{b.balls}</td>
                  <td className="num tabular">{b.fours}</td>
                  <td className="num tabular">{b.sixes}</td>
                  <td className="num tabular">{b.strikeRate.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <table className="stats-table" style={{ marginTop: 12 }} aria-label="Bowling scorecard">
            <thead>
              <tr>
                <th>Bowler ({activeInnings.bowlingShort})</th>
                <th className="num">O</th>
                <th className="num">R</th>
                <th className="num">W</th>
                <th className="num">Econ</th>
              </tr>
            </thead>
            <tbody>
              {activeInnings.bowlers.map((bw) => (
                <tr key={bw.name}>
                  <td>
                    <strong>{bw.name}</strong>
                  </td>
                  <td className="num tabular">{bw.overs}</td>
                  <td className="num tabular">{bw.runsConceded}</td>
                  <td className="num tabular">{bw.wickets}</td>
                  <td className="num tabular">{bw.economy.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
