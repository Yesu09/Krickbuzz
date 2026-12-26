import React, { useState } from 'react';
import { ShieldAlert, Zap } from 'lucide-react';

export function AdminPanel({ matchId, onSimulate }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  const trigger = async (label, payload) => {
    setBusy(true);
    setFeedback('');
    try {
      const res = await onSimulate(matchId, payload);
      setFeedback(`${label}: emitted seq #${res.ball?.seq}`);
    } catch (err) {
      setFeedback(`Error: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card" aria-label="Admin Match Simulator Controls" style={{ borderColor: 'rgba(245, 158, 11, 0.35)' }}>
      <div className="card-header">
        <h2 className="card-title">
          <ShieldAlert size={16} color="var(--accent-amber)" aria-hidden="true" />
          Admin Ball Simulator
        </h2>
        <span className="card-subtitle">Role: ADMIN only</span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
        <button type="button" className="btn btn-amber" disabled={busy} onClick={() => trigger('Random ball', {})}>
          <Zap size={13} aria-hidden="true" /> +1 Ball
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => trigger('FOUR', { runsOffBat: 4 })}>
          +FOUR (4)
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => trigger('SIX', { runsOffBat: 6 })}>
          +SIX (6)
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => trigger('WICKET', { isWicket: true, dismissalType: 'caught' })}>
          +Wicket
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => trigger('Wide', { extraType: 'wide', extras: 1 })}>
          +Wide
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => trigger('Complete Over (6 balls)', { count: 6 })}>
          +6 Balls
        </button>
      </div>

      {feedback && (
        <div style={{ marginTop: 8, fontSize: '0.77rem', color: 'var(--text-secondary)' }} role="status">
          {feedback}
        </div>
      )}
    </section>
  );
}
