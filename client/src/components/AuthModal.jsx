import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';

export function AuthModal({ open, onClose, onLogin, onSignup }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'signup') {
        await onSignup({ name, email, password });
      } else {
        await onLogin({ email, password });
      }
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const quickLogin = async (demoEmail, demoPassword) => {
    setError('');
    setSubmitting(true);
    try {
      await onLogin({ email: demoEmail, password: demoPassword });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
      <div className="modal-card">
        <div className="card-header">
          <h2 id="auth-modal-title" className="card-title">
            {mode === 'login' ? 'Sign In to Krikbuzz Live' : 'Create Fan Account'}
          </h2>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close authentication modal">
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 14 }} role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`btn ${mode === 'login' ? 'btn-primary' : ''}`}
            style={{ flex: 1 }}
            onClick={() => {
              setMode('login');
              setError('');
            }}
          >
            Log In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={`btn ${mode === 'signup' ? 'btn-primary' : ''}`}
            style={{ flex: 1 }}
            onClick={() => {
              setMode('signup');
              setError('');
            }}
          >
            Sign Up
          </button>
        </div>

        {error && (
          <div className="banner-alert is-error" role="alert" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {mode === 'signup' && (
            <div className="form-field">
              <label htmlFor="auth-name">Display Name</label>
              <input
                id="auth-name"
                className="text-input"
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Priya Verma"
              />
            </div>
          )}

          <div className="form-field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              className="text-input"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
            />
          </div>

          <div className="form-field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              className="text-input"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
            />
          </div>

          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={submitting}>
            {submitting ? 'Please wait…' : mode === 'login' ? 'Log In' : 'Create Fan Account'}
          </button>
        </form>

        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: 8 }}>
            Quick demo accounts:
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn"
              style={{ flex: 1 }}
              disabled={submitting}
              onClick={() => quickLogin('fan@krikbuzz.live', 'Fan@12345')}
            >
              Demo Fan
            </button>
            <button
              type="button"
              className="btn btn-amber"
              style={{ flex: 1 }}
              disabled={submitting}
              onClick={() => quickLogin('admin@krikbuzz.live', 'Admin@12345')}
            >
              Match Admin
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
