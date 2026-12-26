const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const WS_BASE = (import.meta.env.VITE_WS_URL || '').replace(/\/+$/, '');

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';

export function getSavedAuth() {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const userRaw = localStorage.getItem(USER_KEY);
    const user = userRaw ? JSON.parse(userRaw) : null;
    return { token, user };
  } catch {
    return { token: null, user: null };
  }
}

export function saveAuth(token, user) {
  try {
    if (token && user) {
      localStorage.setItem(TOKEN_KEY, token);
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function apiFetch(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.reason || data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  health: () => apiFetch('/api/health'),
  signup: (payload) => apiFetch('/api/auth/signup', { method: 'POST', body: payload }),
  login: (payload) => apiFetch('/api/auth/login', { method: 'POST', body: payload }),
  me: (token) => apiFetch('/api/auth/me', { token }),
  listMatches: () => apiFetch('/api/matches'),
  getMatch: (id) => apiFetch(`/api/matches/${encodeURIComponent(id)}`),
  getBalls: (id, since = 0) => apiFetch(`/api/matches/${encodeURIComponent(id)}/balls?since=${since}`),
  getPredictions: (id, token) => apiFetch(`/api/matches/${encodeURIComponent(id)}/predictions`, { token }),
  submitPrediction: (id, payload, token) =>
    apiFetch(`/api/matches/${encodeURIComponent(id)}/predictions`, { method: 'POST', body: payload, token }),
  getLeaderboard: (id) => apiFetch(`/api/matches/${encodeURIComponent(id)}/leaderboard`),
  getChat: (id) => apiFetch(`/api/matches/${encodeURIComponent(id)}/chat`),
  sendChat: (id, text, token) =>
    apiFetch(`/api/matches/${encodeURIComponent(id)}/chat`, { method: 'POST', body: { text }, token }),
  askMatch: (id, question, token) =>
    apiFetch(`/api/matches/${encodeURIComponent(id)}/ask`, { method: 'POST', body: { question }, token }),
  simulate: (id, payload, token) =>
    apiFetch(`/api/matches/${encodeURIComponent(id)}/simulate`, { method: 'POST', body: payload || {}, token }),
};

export function createMatchSocket({ matchId, getLastSeq, onEvent, onStatus }) {
  let ws = null;
  let closedByClient = false;
  let reconnectTimer = null;
  let attempt = 0;

  const connect = () => {
    if (closedByClient) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const since = Math.max(0, Number(getLastSeq() || 0));
    const wsRoot = WS_BASE || `${protocol}//${window.location.host}`;
    const url = `${wsRoot}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

    onStatus(attempt === 0 ? 'connecting' : 'reconnecting');
    ws = new WebSocket(url);

    ws.onopen = () => {
      attempt = 0;
      onStatus('live');
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        onEvent(msg);
      } catch {
        // ignore malformed message
      }
    };

    ws.onerror = () => {
      // handled in onclose
    };

    ws.onclose = () => {
      if (closedByClient) return;
      attempt += 1;
      const delay = Math.min(5000, 600 * Math.pow(1.5, Math.min(attempt, 5)));
      onStatus('reconnecting');
      reconnectTimer = window.setTimeout(connect, delay);
    };
  };

  connect();

  return {
    close() {
      closedByClient = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    },
    reconnectNow() {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    },
  };
}
