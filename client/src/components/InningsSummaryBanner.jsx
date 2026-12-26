import React from 'react';
import { Award } from 'lucide-react';

export function InningsSummaryBanner({ summaries }) {
  if (!summaries || summaries.length === 0) return null;

  return (
    <section className="card summary-card" aria-label="AI Innings Summaries">
      <div className="card-header">
        <h2 className="card-title">
          <Award size={16} color="var(--accent-amber)" aria-hidden="true" />
          AI Innings Summary &amp; 3 Highlights
        </h2>
        <span className="card-subtitle">Auto-generated at innings end</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
        {summaries.map((s) => (
          <div
            key={s.id || `${s.cycle}-${s.innings}`}
            style={{
              background: 'rgba(7, 13, 24, 0.5)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 10,
              padding: 12,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '0.86rem', color: '#fde68a' }}>
              Innings {s.innings}: {s.battingTeam} · {s.finalScore}
            </div>
            <p style={{ margin: '5px 0 0', fontSize: '0.83rem' }}>{s.summary}</p>
            <ul className="highlights-list">
              {(s.highlights || []).map((h, idx) => (
                <li key={idx}>{h}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
