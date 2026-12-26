import React, { useState, useRef, useEffect } from 'react';
import { MessageSquare, Send } from 'lucide-react';

export function ChatPanel({ messages, user, onSendChat, onOpenAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!user) {
      onOpenAuth();
      return;
    }

    setSending(true);
    try {
      await onSendChat(trimmed);
      setText('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card" aria-label="Live Fan Chat">
      <div className="card-header">
        <h2 className="card-title">
          <MessageSquare size={16} color="var(--accent-sky)" aria-hidden="true" />
          Fan Chat
        </h2>
        <span className="card-subtitle">AI moderated · 5 msgs / 10s</span>
      </div>

      {messages.length === 0 ? (
        <div className="empty-state">Quiet stands right now — drop the first cheer!</div>
      ) : (
        <div className="chat-scroll" ref={scrollRef} role="log" aria-live="polite">
          {messages.map((m) => (
            <div key={m.id} className="chat-bubble">
              <div className="chat-sender">
                <span>
                  {m.userName}{' '}
                  {m.userRole === 'admin' && (
                    <span
                      style={{
                        fontSize: '0.65rem',
                        background: 'var(--accent-amber-soft)',
                        color: '#fde68a',
                        padding: '1px 5px',
                        borderRadius: 4,
                        marginLeft: 4,
                      }}
                    >
                      ADMIN
                    </span>
                  )}
                </span>
                <span style={{ color: 'var(--text-muted)', fontWeight: 400, fontSize: '0.69rem' }}>
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              <div>{m.text}</div>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="banner-alert is-error" role="alert" style={{ marginTop: 8 }}>
          {error}
        </div>
      )}

      <form className="input-row" onSubmit={handleSubmit}>
        <label htmlFor="fan-chat-input" className="sr-only">
          Send a message to fan chat
        </label>
        <input
          id="fan-chat-input"
          className="text-input"
          type="text"
          maxLength={400}
          placeholder={user ? 'Cheer for your team…' : 'Sign in to join fan chat…'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={sending}
        />
        <button type="submit" className="btn btn-primary" disabled={sending || (!text.trim() && Boolean(user))} aria-label="Send chat message">
          <Send size={15} aria-hidden="true" />
          <span>{user ? 'Send' : 'Sign In'}</span>
        </button>
      </form>
    </section>
  );
}
