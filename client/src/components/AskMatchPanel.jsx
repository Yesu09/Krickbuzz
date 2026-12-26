import React, { useState } from 'react';
import { Sparkles, HelpCircle } from 'lucide-react';

const QUICK_QUESTIONS = [
  'Who is the top scorer?',
  'Who took the most wickets?',
  'What is the current score?',
  'How many sixes so far?',
  'What is the weather?',
];

export function AskMatchPanel({ onAsk }) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');

  const submitQuestion = async (qText) => {
    const clean = qText.trim();
    if (!clean) return;
    setError('');
    setAsking(true);
    try {
      const res = await onAsk(clean);
      setHistory((prev) => [{ q: clean, a: res.answer, ts: Date.now() }, ...prev].slice(0, 6));
      setQuestion('');
    } catch (err) {
      setError(err.message);
    } finally {
      setAsking(false);
    }
  };

  return (
    <section className="card" aria-label="Ask the Match AI">
      <div className="card-header">
        <h2 className="card-title">
          <Sparkles size={16} color="var(--accent-emerald)" aria-hidden="true" />
          Ask the Match
        </h2>
        <span className="card-subtitle">Grounded in stored balls</span>
      </div>

      <div className="chip-row" aria-label="Suggested match questions">
        {QUICK_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            className="quick-chip"
            disabled={asking}
            onClick={() => submitQuestion(q)}
          >
            {q}
          </button>
        ))}
      </div>

      <form
        className="input-row"
        style={{ marginTop: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion(question);
        }}
      >
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a factual question about the match
        </label>
        <input
          id="ask-match-input"
          className="text-input"
          type="text"
          placeholder="Ask e.g. 'Who is the top scorer?'"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={asking}
        />
        <button type="submit" className="btn btn-primary" disabled={asking || !question.trim()}>
          <HelpCircle size={15} aria-hidden="true" />
          <span>{asking ? 'Checking…' : 'Ask'}</span>
        </button>
      </form>

      {error && (
        <div className="banner-alert is-error" role="alert" style={{ marginTop: 8 }}>
          {error}
        </div>
      )}

      {history.length === 0 ? (
        <div className="empty-state" style={{ marginTop: 10, padding: 12 }}>
          Answers strictly from stored match balls — never invents numbers and refuses unrecorded facts.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
          {history.map((item) => (
            <div key={item.ts} className="ask-answer-box">
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: 3 }}>
                Q: {item.q}
              </div>
              <div>{item.a}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
