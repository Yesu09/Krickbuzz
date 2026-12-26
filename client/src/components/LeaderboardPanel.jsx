import React from 'react';
import { Trophy } from 'lucide-react';

export function LeaderboardPanel({ leaderboard, currentUserId }) {
  return (
    <section className="card" aria-label="Prediction Leaderboard">
      <div className="card-header">
        <h2 className="card-title">
          <Trophy size={16} color="var(--accent-amber)" aria-hidden="true" />
          Live Leaderboard
        </h2>
        <span className="card-subtitle">{leaderboard.length} fans</span>
      </div>

      {leaderboard.length === 0 ? (
        <div className="empty-state">No scored predictions yet. Be the first to top the table!</div>
      ) : (
        <div className="scorecard-table-wrap" style={{ marginTop: 0 }}>
          <table className="stats-table" aria-label="Top prediction fans">
            <thead>
              <tr>
                <th>#</th>
                <th>Fan</th>
                <th className="num">Exact</th>
                <th className="num">Close</th>
                <th className="num">Pts</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.slice(0, 12).map((row) => {
                const isMe = row.userId === currentUserId;
                return (
                  <tr
                    key={row.userId}
                    style={isMe ? { background: 'rgba(16, 185, 129, 0.12)' } : undefined}
                  >
                    <td className="tabular">{row.rank}</td>
                    <td>
                      <strong>{row.name}</strong>
                      {isMe ? ' (You)' : ''}
                    </td>
                    <td className="num tabular">{row.exactHits}</td>
                    <td className="num tabular">{row.closeHits}</td>
                    <td className="num tabular" style={{ color: 'var(--accent-emerald)', fontWeight: 700 }}>
                      {row.points}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
