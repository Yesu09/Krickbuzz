import React, { useState } from 'react';
import { Target, Lock, CheckCircle2 } from 'lucide-react';

const BUCKETS = [
  { id: '0-5', label: '0–5 Runs', hint: 'Tight over' },
  { id: '6-10', label: '6–10 Runs', hint: 'Balanced over' },
  { id: '11+', label: '11+ Runs', hint: 'Big hitting' },
];

export function PredictionsPanel({ scoreboard, predictions, user, onSubmitPrediction, onOpenAuth }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const targetInnings = scoreboard?.nextPredictableInnings || 1;
  const targetOver = scoreboard?.nextPredictableOver || null;

  const existingForTarget = predictions.find(
    (p) => p.innings === targetInnings && p.over === targetOver,
  );

  const handlePredict = async (bucket) => {
    setError('');
    setSuccessMsg('');
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!targetOver) return;

    setSubmitting(true);
    try {
      await onSubmitPrediction({ innings: targetInnings, over: targetOver, bucket });
      setSuccessMsg(`Locked "${bucket}" for Innings ${targetInnings}, Over ${targetOver}!`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="card" aria-label="Over Run Predictions">
      <div className="card-header">
        <h2 className="card-title">
          <Target size={16} color="var(--accent-amber)" aria-hidden="true" />
          Over Run Predictor
        </h2>
        <span className="card-subtitle">10 pts exact · 3 pts adjacent</span>
      </div>

      {!targetOver ? (
        <div className="empty-state">
          <Lock size={15} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} aria-hidden="true" />
          All overs in this match have started or completed. Next loop opens soon!
        </div>
      ) : (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem' }}>
            <span>
              Predict <strong>Innings {targetInnings}, Over {targetOver}</strong>
            </span>
            {existingForTarget ? (
              <span style={{ color: 'var(--accent-emerald)', fontWeight: 700, fontSize: '0.78rem' }}>
                <CheckCircle2 size={13} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} aria-hidden="true" />
                Locked: {existingForTarget.bucket}
              </span>
            ) : (
              <span style={{ color: 'var(--accent-sky)', fontSize: '0.75rem' }}>Open until 1st ball</span>
            )}
          </div>

          <div className="bucket-grid" role="group" aria-label={`Prediction buckets for Innings ${targetInnings} Over ${targetOver}`}>
            {BUCKETS.map((b) => {
              const selected = existingForTarget?.bucket === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  disabled={submitting || Boolean(existingForTarget)}
                  className={`bucket-btn ${selected ? 'is-selected' : ''}`}
                  onClick={() => handlePredict(b.id)}
                  aria-pressed={selected}
                >
                  <span>{b.label}</span>
                  <span style={{ fontSize: '0.69rem', fontWeight: 500, color: 'var(--text-secondary)' }}>{b.hint}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && (
        <div className="banner-alert is-error" role="alert" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}
      {successMsg && (
        <div className="banner-alert is-info" role="status" style={{ marginTop: 10 }}>
          {successMsg}
        </div>
      )}

      <div className="pred-list">
        {!user ? (
          <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '6px 0 0' }}>
            Sign in to save predictions and climb the live fan leaderboard.
          </p>
        ) : predictions.length === 0 ? (
          <div className="empty-state" style={{ padding: 12 }}>
            You haven&apos;t placed a prediction in this cycle yet.
          </div>
        ) : (
          predictions.map((p) => (
            <div key={p.id} className="pred-row">
              <span>
                Inn {p.innings} · Over {p.over} — <strong>{p.bucket}</strong>
              </span>
              {p.status === 'scored' ? (
                <span
                  className="tabular"
                  style={{
                    fontWeight: 700,
                    color: p.points === 10 ? 'var(--accent-emerald)' : p.points === 3 ? 'var(--accent-amber)' : 'var(--text-muted)',
                  }}
                >
                  Actual {p.actualRuns} ({p.actualBucket}) → +{p.points} pts
                </span>
              ) : (
                <span style={{ color: 'var(--text-secondary)' }}>Pending</span>
              )}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
