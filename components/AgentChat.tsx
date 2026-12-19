import { useState, type FormEvent } from 'react';
import type { AgentResponse } from '../lib/browser/contracts';

interface AgentChatProps {
  enabled: boolean;
  disabledReason: string | null;
  loading: boolean;
  error: string | null;
  response: AgentResponse | null;
  onSubmitTask: (task: string) => void;
}

export function AgentChat({
  enabled,
  disabledReason,
  loading,
  error,
  response,
  onSubmitTask,
}: AgentChatProps) {
  const [task, setTask] = useState('');

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!enabled || loading) return;
    const trimmed = task.trim();
    if (!trimmed) return;
    onSubmitTask(trimmed);
  };

  return (
    <section className="pa-card">
      <div className="pa-section-head">
        <h2>AI Assistant</h2>
        <span className={`pa-pill ${enabled ? 'pa-pill-verified' : 'pa-pill-idle'}`}>
          {enabled ? 'Unlocked' : 'Locked'}
        </span>
      </div>

      {!enabled && disabledReason && (
        <p className="pa-empty">{disabledReason}</p>
      )}

      <form className="pa-chat-form" onSubmit={handleSubmit}>
        <label htmlFor="pa-task-input" className="pa-sr-only">
          Describe a task for PrivyAgent
        </label>
        <textarea
          id="pa-task-input"
          className="pa-textarea"
          rows={3}
          placeholder={
            enabled
              ? 'Ask about the sanitised page or propose a safe browser action…'
              : 'Locked until privacy verification succeeds…'
          }
          value={task}
          onChange={(e) => setTask(e.target.value)}
          disabled={!enabled || loading}
        />
        <button
          type="submit"
          className="pa-btn pa-btn-primary"
          disabled={!enabled || loading || task.trim().length === 0}
        >
          {loading ? 'Sending sanitised task…' : 'Send Sanitised Request'}
        </button>
      </form>

      {error && (
        <div className="pa-alert pa-alert-error" role="alert">
          {error}
        </div>
      )}

      {response && (
        <div className="pa-response-box">
          <div className="pa-response-meta">
            <span>Assistant</span>
            {response.modelLabel && (
              <span className="pa-muted-mono">{response.modelLabel}</span>
            )}
          </div>
          <p>{response.message}</p>
        </div>
      )}
    </section>
  );
}
