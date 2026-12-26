import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Radio, Target, MessageSquare, Sparkles, RefreshCw } from 'lucide-react';
import { api, createMatchSocket, getSavedAuth, saveAuth } from './api/client.js';
import { Header } from './components/Header.jsx';
import { Scoreboard } from './components/Scoreboard.jsx';
import { BallFeed } from './components/BallFeed.jsx';
import { PredictionsPanel } from './components/PredictionsPanel.jsx';
import { LeaderboardPanel } from './components/LeaderboardPanel.jsx';
import { ChatPanel } from './components/ChatPanel.jsx';
import { AskMatchPanel } from './components/AskMatchPanel.jsx';
import { InningsSummaryBanner } from './components/InningsSummaryBanner.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { AdminPanel } from './components/AdminPanel.jsx';

export function App() {
  const savedAuth = getSavedAuth();
  const [token, setToken] = useState(savedAuth.token);
  const [user, setUser] = useState(savedAuth.user);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [matches, setMatches] = useState([]);
  const [selectedMatchId, setSelectedMatchId] = useState('demo');
  const [scoreboard, setScoreboard] = useState(null);
  const [balls, setBalls] = useState([]);
  const [summaries, setSummaries] = useState([]);
  const [predictions, setPredictions] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [wsStatus, setWsStatus] = useState('connecting');
  const [caughtUpCount, setCaughtUpCount] = useState(0);
  const [mobileTab, setMobileTab] = useState('feed');

  const lastSeqRef = useRef(0);
  const wasReconnectingRef = useRef(false);
  const cycleRef = useRef(1);

  const refreshUserPredictions = useCallback(
    async (matchId, authToken) => {
      if (!authToken) {
        setPredictions([]);
        return;
      }
      try {
        const res = await api.getPredictions(matchId, authToken);
        setPredictions(res.predictions || []);
      } catch {
        // ignore if token expired
      }
    },
    [],
  );

  const loadMatchData = useCallback(
    async (matchId, authToken) => {
      setLoading(true);
      setLoadError('');
      try {
        const [matchesRes, detailRes, ballsRes, lbRes, chatRes] = await Promise.all([
          api.listMatches(),
          api.getMatch(matchId),
          api.getBalls(matchId, 0),
          api.getLeaderboard(matchId),
          api.getChat(matchId),
        ]);

        setMatches(matchesRes.matches || []);
        setScoreboard(detailRes.scoreboard);
        setSummaries(detailRes.summaries || []);
        cycleRef.current = detailRes.scoreboard?.cycle || 1;

        const allBalls = ballsRes.balls || [];
        const maxSeq = allBalls.reduce((m, b) => Math.max(m, b.seq), 0);
        lastSeqRef.current = maxSeq;

        const currentCycleBalls = allBalls.filter((b) => b.cycle === cycleRef.current);
        setBalls(currentCycleBalls);
        setLeaderboard(lbRes.leaderboard || []);
        setChatMessages(chatRes.messages || []);

        await refreshUserPredictions(matchId, authToken);
      } catch (err) {
        setLoadError(err.message || 'Could not load live match data.');
      } finally {
        setLoading(false);
      }
    },
    [refreshUserPredictions],
  );

  // Validate saved session on mount
  useEffect(() => {
    if (!token) return;
    api
      .me(token)
      .then((res) => {
        setUser(res.user);
        saveAuth(token, res.user);
      })
      .catch(() => {
        setToken(null);
        setUser(null);
        saveAuth(null, null);
      });
  }, [token]);

  // Initial fetch & WebSocket subscription per match
  useEffect(() => {
    let active = true;
    let socketHandle = null;
    lastSeqRef.current = 0;

    loadMatchData(selectedMatchId, token).then(() => {
      if (!active) return;

      socketHandle = createMatchSocket({
        matchId: selectedMatchId,
        getLastSeq: () => lastSeqRef.current,
        onStatus: (status) => {
          if (!active) return;
          if (status === 'reconnecting') {
            wasReconnectingRef.current = true;
          } else if (status === 'live') {
            if (!wasReconnectingRef.current) setCaughtUpCount(0);
          }
          setWsStatus(status);
        },
        onEvent: (event) => {
          if (!active) return;

          if (event.type === 'match_reset') {
            cycleRef.current = event.cycle;
            setBalls([]);
            setSummaries([]);
            setScoreboard(event.scoreboard);
            refreshUserPredictions(selectedMatchId, token);
            return;
          }

          if (event.type === 'ball') {
            if (event.seq > lastSeqRef.current) {
              if (wasReconnectingRef.current) {
                setCaughtUpCount((c) => c + 1);
              }
              lastSeqRef.current = event.seq;
            }

            if (event.cycle && event.cycle !== cycleRef.current) {
              cycleRef.current = event.cycle;
              setBalls([event]);
              setSummaries([]);
              refreshUserPredictions(selectedMatchId, token);
            } else {
              setBalls((prev) => {
                if (prev.some((b) => b.seq === event.seq)) return prev;
                return [...prev, event];
              });
            }

            if (event.scoreboard) {
              setScoreboard(event.scoreboard);
            }
            return;
          }

          if (event.type === 'ball_commentary') {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === event.seq
                  ? { ...b, commentary: event.commentary, commentarySource: event.commentarySource || 'ai' }
                  : b,
              ),
            );
            return;
          }

          if (event.type === 'chat' && event.message) {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === event.message.id)) return prev;
              return [...prev, event.message].slice(-100);
            });
            return;
          }

          if (event.type === 'predictions_scored') {
            if (event.leaderboard) {
              setLeaderboard(event.leaderboard);
            }
            refreshUserPredictions(selectedMatchId, token);
            return;
          }

          if (event.type === 'innings_summary' && event.summary) {
            setSummaries((prev) => {
              const filtered = prev.filter(
                (s) => !(s.cycle === event.summary.cycle && s.innings === event.summary.innings),
              );
              return [...filtered, event.summary].sort((a, b) => a.innings - b.innings);
            });
          }
        },
      });
    });

    return () => {
      active = false;
      wasReconnectingRef.current = false;
      if (socketHandle) socketHandle.close();
    };
  }, [selectedMatchId, token, loadMatchData, refreshUserPredictions]);

  const handleLogin = async ({ email, password }) => {
    const res = await api.login({ email, password });
    setToken(res.token);
    setUser(res.user);
    saveAuth(res.token, res.user);
  };

  const handleSignup = async ({ name, email, password }) => {
    const res = await api.signup({ name, email, password });
    setToken(res.token);
    setUser(res.user);
    saveAuth(res.token, res.user);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setPredictions([]);
    saveAuth(null, null);
  };

  const handleSubmitPrediction = async (payload) => {
    const res = await api.submitPrediction(selectedMatchId, payload, token);
    setPredictions((prev) => [...prev, res.prediction]);
  };

  const handleSendChat = async (text) => {
    const res = await api.sendChat(selectedMatchId, text, token);
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === res.message.id)) return prev;
      return [...prev, res.message].slice(-100);
    });
  };

  const handleAsk = async (question) => {
    return api.askMatch(selectedMatchId, question, token);
  };

  const handleSimulate = async (matchId, payload) => {
    return api.simulate(matchId, payload, token);
  };

  return (
    <div className="app-shell">
      <Header
        matches={matches}
        selectedMatchId={selectedMatchId}
        onSelectMatch={(id) => {
          setSelectedMatchId(id);
          setCaughtUpCount(0);
        }}
        wsStatus={wsStatus}
        caughtUpCount={caughtUpCount}
        user={user}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogout={handleLogout}
      />

      <main className="main-container">
        {loadError && (
          <div className="banner-alert is-error" role="alert">
            <span>{loadError}</span>
            <button type="button" className="btn" onClick={() => loadMatchData(selectedMatchId, token)}>
              <RefreshCw size={14} aria-hidden="true" /> Retry
            </button>
          </div>
        )}

        <Scoreboard scoreboard={scoreboard} loading={loading} />

        <InningsSummaryBanner summaries={summaries} />

        {user?.role === 'admin' && <AdminPanel matchId={selectedMatchId} onSimulate={handleSimulate} />}

        <div className="desktop-grid">
          <div className={`col-stack ${mobileTab !== 'feed' ? 'mobile-hidden' : ''}`}>
            <BallFeed balls={balls} loading={loading} />
          </div>

          <div className={`col-stack ${mobileTab !== 'predict' ? 'mobile-hidden' : ''}`}>
            <PredictionsPanel
              scoreboard={scoreboard}
              predictions={predictions}
              user={user}
              onSubmitPrediction={handleSubmitPrediction}
              onOpenAuth={() => setAuthModalOpen(true)}
            />
            <LeaderboardPanel leaderboard={leaderboard} currentUserId={user?.id} />
          </div>

          <div className={`col-stack ${mobileTab !== 'chat' && mobileTab !== 'ask' ? 'mobile-hidden' : ''}`}>
            <div className={mobileTab === 'ask' ? 'mobile-hidden' : ''} style={{ display: mobileTab === 'ask' ? undefined : 'block' }}>
              <ChatPanel
                messages={chatMessages}
                user={user}
                onSendChat={handleSendChat}
                onOpenAuth={() => setAuthModalOpen(true)}
              />
            </div>
            <div className={mobileTab === 'chat' ? 'mobile-hidden' : ''} style={{ display: mobileTab === 'chat' ? undefined : 'block' }}>
              <AskMatchPanel onAsk={handleAsk} />
            </div>
          </div>
        </div>
      </main>

      <nav className="mobile-nav" role="tablist" aria-label="Match centre sections">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'feed'}
          className="mobile-nav-btn"
          onClick={() => setMobileTab('feed')}
        >
          <Radio size={18} aria-hidden="true" />
          <span>Feed</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'predict'}
          className="mobile-nav-btn"
          onClick={() => setMobileTab('predict')}
        >
          <Target size={18} aria-hidden="true" />
          <span>Predict</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'chat'}
          className="mobile-nav-btn"
          onClick={() => setMobileTab('chat')}
        >
          <MessageSquare size={18} aria-hidden="true" />
          <span>Chat</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === 'ask'}
          className="mobile-nav-btn"
          onClick={() => setMobileTab('ask')}
        >
          <Sparkles size={18} aria-hidden="true" />
          <span>Ask AI</span>
        </button>
      </nav>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onLogin={handleLogin}
        onSignup={handleSignup}
      />
    </div>
  );
}

export default App;
