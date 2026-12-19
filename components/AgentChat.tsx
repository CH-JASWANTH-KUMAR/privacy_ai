import { AlertCircle, ArrowUp, ArrowUpRight, Lock, MessageSquare } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  modelLabel?: string;
}

interface AgentChatProps {
  enabled: boolean;
  backendPaired: boolean;
  hasVerifiedScan: boolean;
  disabledReason: string | null;
  loading: boolean;
  error: string | null;
  messages: ChatMessage[];
  approvalSlot?: ReactNode;
  onSubmitTask: (task: string) => void;
  onGoToOverview: () => void;
  onOpenSettings: () => void;
}

const SUGGESTIONS = [
  'Summarize this page',
  'List the main safe actions available',
  'Check which fields were excluded',
];

export function AgentChat({
  enabled,
  backendPaired,
  hasVerifiedScan,
  disabledReason,
  loading,
  error,
  messages,
  approvalSlot,
  onSubmitTask,
  onGoToOverview,
  onOpenSettings,
}: AgentChatProps) {
  const [task, setTask] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, loading]);

  const submitCurrent = () => {
    if (!enabled || loading) return;
    const trimmed = task.trim();
    if (!trimmed) return;
    onSubmitTask(trimmed);
    setTask('');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitCurrent();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitCurrent();
    }
  };

  const canSend = enabled && !loading && task.trim().length > 0;

  return (
    <div className="ak-main ak-main-chat">
      <div className="ak-chat-scroll" ref={scrollRef}>
        {messages.length === 0 && !loading && (
          <div className="ak-empty-state">
            <span className="ak-empty-icon" aria-hidden="true">
              {enabled ? (
                <MessageSquare size={16} strokeWidth={1.5} />
              ) : (
                <Lock size={16} strokeWidth={1.5} />
              )}
            </span>
            <h2 className="ak-empty-title">
              {enabled ? 'Ask about the sanitised page' : 'Agent is locked'}
            </h2>
            <p className="ak-muted">
              {enabled
                ? 'Only redacted placeholders and safe element metadata are sent to the backend.'
                : disabledReason ?? 'Complete a verified local scan before sending a request.'}
            </p>

            {!hasVerifiedScan && (
              <button
                type="button"
                className="ak-btn ak-btn-secondary"
                onClick={onGoToOverview}
              >
                Go to Overview to scan
              </button>
            )}

            {hasVerifiedScan && !backendPaired && (
              <button
                type="button"
                className="ak-btn ak-btn-secondary"
                onClick={onOpenSettings}
              >
                Add pairing token in Settings
              </button>
            )}

            <div className="ak-suggestions" aria-label="Suggested prompts">
              {SUGGESTIONS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className="ak-suggestion-btn"
                  disabled={!enabled || loading}
                  onClick={() => onSubmitTask(prompt)}
                >
                  <span>{prompt}</span>
                  <ArrowUpRight size={14} strokeWidth={1.5} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <article
            key={msg.id}
            className={`ak-msg ${msg.role === 'user' ? 'ak-msg-user' : 'ak-msg-assistant'}`}
          >
            <div className="ak-msg-bubble">{msg.text}</div>
            <span className="ak-msg-meta">
              {msg.role === 'user' ? 'You' : msg.modelLabel ?? 'AgentKavach'} ·{' '}
              {new Date(msg.timestamp).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          </article>
        ))}

        {loading && (
          <article className="ak-msg ak-msg-assistant" aria-live="polite">
            <div className="ak-msg-bubble" style={{ color: 'var(--ink-secondary)' }}>
              Sending sanitised request…
            </div>
          </article>
        )}

        {error && (
          <div className="ak-banner ak-banner-error" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} />
            <span>{error}</span>
          </div>
        )}
      </div>

      {approvalSlot}

      <form className="ak-composer" onSubmit={handleSubmit}>
        <label htmlFor="ak-task-input" className="ak-sr-only">
          Describe a task for AgentKavach
        </label>
        <div className="ak-composer-box">
          <textarea
            id="ak-task-input"
            className="ak-composer-input"
            rows={1}
            placeholder={
              enabled
                ? 'Ask a question or request a safe action…'
                : 'Scan and verify the page to unlock…'
            }
            value={task}
            onChange={(e) => setTask(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={!enabled || loading}
          />
          <button
            type="submit"
            className="ak-send-btn"
            disabled={!canSend}
            aria-label="Send sanitised request"
          >
            <ArrowUp size={16} strokeWidth={1.75} />
          </button>
        </div>
        {!backendPaired && enabled && (
          <p className="ak-muted" style={{ fontSize: '11.5px' }}>
            No pairing token set.{' '}
            <button
              type="button"
              className="ak-btn-link"
              onClick={onOpenSettings}
            >
              Configure in Settings
            </button>
          </p>
        )}
      </form>
    </div>
  );
}
