import React from 'react';
import { Radio, Sparkles } from 'lucide-react';
import { ballPillClass } from './Scoreboard.jsx';

function formatBallBadgeLocal(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.extras > 1 ? `${ball.extras}Wd` : 'Wd';
  if (ball.extraType === 'noball') return ball.runsOffBat > 0 ? `${ball.runsOffBat}+Nb` : 'Nb';
  if (ball.extraType === 'bye') return `${ball.extras}B`;
  if (ball.extraType === 'legbye') return `${ball.extras}Lb`;
  return String(ball.runsOffBat ?? ball.runs ?? 0);
}

export function BallFeed({ balls, loading }) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <section className="card" aria-label="Ball-by-ball commentary feed">
      <div className="card-header">
        <h2 className="card-title">
          <Radio size={16} color="var(--accent-emerald)" aria-hidden="true" />
          Ball-by-Ball Commentary
        </h2>
        <span className="card-subtitle tabular">{ordered.length} balls</span>
      </div>

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="skeleton" style={{ height: 54 }} />
          <div className="skeleton" style={{ height: 54 }} />
          <div className="skeleton" style={{ height: 54 }} />
        </div>
      ) : ordered.length === 0 ? (
        <div className="empty-state">No deliveries recorded yet. Waiting for the opening ball…</div>
      ) : (
        <div className="feed-list" role="log" aria-live="polite" aria-relevant="additions">
          {ordered.slice(0, 60).map((ball) => {
            const badge = formatBallBadgeLocal(ball);
            return (
              <article key={ball.seq} className="feed-item">
                <div className="feed-meta">
                  <span className="feed-over tabular">
                    Inn{ball.innings} · {ball.over - 1}.{ball.ballInOver}
                  </span>
                  <span className={`${ballPillClass(ball)} tabular`}>{badge}</span>
                </div>
                <div>
                  <p className="feed-commentary">{ball.commentary}</p>
                  <div className="feed-submeta">
                    <span>seq #{ball.seq}</span>
                    <span>
                      {ball.bowler} → {ball.batter}
                    </span>
                    {ball.commentarySource === 'ai' && (
                      <span style={{ color: 'var(--accent-sky)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Sparkles size={11} aria-hidden="true" /> AI
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
