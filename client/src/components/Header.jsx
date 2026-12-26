import React from 'react';
import { Wifi, WifiOff, User, LogOut, ShieldCheck } from 'lucide-react';

export function Header({ matches, selectedMatchId, onSelectMatch, wsStatus, caughtUpCount, user, onOpenAuth, onLogout }) {
  return (
    <header className="top-header">
      <div className="header-inner">
        <div className="brand-group">
          <div className="brand-logo">
            <span aria-hidden="true">🏏</span>
            <span>Krickbuzz</span>
            <span className="brand-badge">
              <span className="live-dot" aria-hidden="true" />
              LIVE
            </span>
          </div>
        </div>

        <div className="header-controls">
          <label htmlFor="match-selector" className="sr-only">
            Select match
          </label>
          <select
            id="match-selector"
            className="match-select"
            value={selectedMatchId}
            onChange={(e) => onSelectMatch(e.target.value)}
            aria-label="Select live cricket match"
          >
            {matches.map((m) => (
              <option key={m.id} value={m.id}>
                {m.teamA.shortName} vs {m.teamB.shortName} ({m.id})
              </option>
            ))}
          </select>

          <div
            className={`ws-pill ${wsStatus === 'live' ? 'is-live' : 'is-reconnecting'}`}
            role="status"
            aria-live="polite"
            title="Real-time WebSocket stream status"
          >
            {wsStatus === 'live' ? <Wifi size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}
            <span>
              {wsStatus === 'live'
                ? caughtUpCount > 0
                  ? `Live (+${caughtUpCount} synced)`
                  : 'Live <1s'
                : 'Catching up...'}
            </span>
          </div>

          {user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="ws-pill" title={user.email}>
                {user.role === 'admin' ? <ShieldCheck size={14} aria-hidden="true" /> : <User size={14} aria-hidden="true" />}
                <span>
                  {user.name.split(' ')[0]} · {user.role.toUpperCase()}
                </span>
              </span>
              <button type="button" className="btn btn-ghost" onClick={onLogout} aria-label="Sign out">
                <LogOut size={15} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onOpenAuth}>
              Sign In
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
