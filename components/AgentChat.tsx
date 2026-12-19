import {
  AlertCircle,
  ArrowUp,
  ArrowUpRight,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { WorkflowState } from '../lib/browser/contracts';
import { BrandMark } from './BrandMark';
import { MarkdownMessage } from './MarkdownMessage';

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
  workflowState: WorkflowState;
  disabledReason: string | null;
  loading: boolean;
  error: string | null;
  errorRequestId?: string | null;
  lastFailedTask?: string | null;
  messages: ChatMessage[];
  approvalSlot?: ReactNode;
  onSubmitTask: (task: string) => void;
  onRetryLastTask: () => void;
  onGoToOverview: () => void;
  onOpenSettings: () => void;
}

const SUGGESTIONS = [
  'Understand this page',
  'Summarise key information',
  'Find safe actions I can perform',
];

function getThinkingLabel(workflowState: WorkflowState): string {
  if (workflowState === 'sanitising') {
    return 'Checking privacy...';
  }
  if (workflowState === 'scanning') {
    return 'Understanding the page...';
  }
  return 'Preparing a response...';
}

export function AgentChat({
  enabled,
  backendPaired,
  hasVerifiedScan,
  workflowState,
  disabledReason,
  loading,
  error,
  errorRequestId,
  lastFailedTask,
  messages,
  approvalSlot,
  onSubmitTask,
  onRetryLastTask,
  onGoToOverview,
  onOpenSettings,
}: AgentChatProps) {
  const [task, setTask] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, loading, error]);

  // Preserve failed task back into composer only when user had cleared it.
  useEffect(() => {
    if (error && lastFailedTask && task.trim().length === 0) {
      setTask(lastFailedTask);
    }
  }, [error, lastFailedTask, task]);

  // Auto-grow textarea up to 112px for clean compact side-panel ergonomics.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [task]);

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
  const showThinking =
    loading || workflowState === 'sanitising' || workflowState === 'scanning';

  return (
    <div className="ak-main ak-main-chat">
      <div className="ak-chat-scroll" ref={scrollRef}>
        {messages.length === 0 && !showThinking && (
          <section className="ak-welcome" aria-label="Welcome">
            <div className="ak-aurora" aria-hidden="true" />
            <div className="ak-welcome-inner">
              <div className="ak-welcome-emblem">
                <BrandMark size={36} />
              </div>
              <h2 className="ak-welcome-title">Your browser, understood.</h2>
              <p className="ak-welcome-copy">
                Ask AgentKavach to understand a page or perform a task while keeping sensitive information protected.
              </p>

              {!hasVerifiedScan && (
                <div className="ak-welcome-cta-row">
                  <button
                    type="button"
                    className="ak-btn ak-btn-secondary"
                    onClick={onGoToOverview}
                  >
                    <ScanSearch size={15} strokeWidth={1.5} aria-hidden="true" />
                    Scan page on Overview
                  </button>
                  {disabledReason && (
                    <p className="ak-welcome-hint">{disabledReason}</p>
                  )}
                </div>
              )}

              {hasVerifiedScan && !backendPaired && (
                <div className="ak-welcome-cta-row">
                  <button
                    type="button"
                    className="ak-btn ak-btn-secondary"
                    onClick={onOpenSettings}
                  >
                    Pair local backend in Settings
                  </button>
                </div>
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
          </section>
        )}

        <div className="ak-thread">
          {messages.map((msg) => (
            <article
              key={msg.id}
              className={`ak-msg ${msg.role === 'user' ? 'ak-msg-user' : 'ak-msg-assistant'}`}
            >
              {msg.role === 'user' ? (
                <div className="ak-msg-user-bubble">{msg.text}</div>
              ) : (
                <div className="ak-msg-assistant-row">
                  <span className="ak-assistant-avatar" aria-hidden="true">
                    <BrandMark size={18} />
                  </span>
                  <div className="ak-msg-assistant-body">
                    <MarkdownMessage text={msg.text} />
                  </div>
                </div>
              )}
              <span className="ak-msg-meta">
                {msg.role === 'user' ? 'You' : msg.modelLabel ?? 'AgentKavach'} ·{' '}
                {new Date(msg.timestamp).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </article>
          ))}

          {showThinking && (
            <article className="ak-msg ak-msg-assistant ak-thinking-row" aria-live="polite">
              <div className="ak-msg-assistant-row">
                <span className="ak-assistant-avatar ak-avatar-active" aria-hidden="true">
                  <BrandMark size={18} />
                </span>
                <div className="ak-thinking-body">
                  <span className="ak-thinking-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  <span className="ak-thinking-label">
                    {getThinkingLabel(workflowState)}
                  </span>
                </div>
              </div>
            </article>
          )}

          {error && (
            <div className="ak-error-card" role="alert">
              <div className="ak-error-top">
                <AlertCircle size={15} strokeWidth={1.5} aria-hidden="true" />
                <span className="ak-error-text">{error}</span>
              </div>
              <div className="ak-error-footer">
                {errorRequestId ? (
                  <span className="ak-meta ak-mono">ID: {errorRequestId}</span>
                ) : (
                  <span className="ak-meta">Request did not complete</span>
                )}
                {lastFailedTask && (
                  <button
                    type="button"
                    className="ak-retry-btn"
                    onClick={onRetryLastTask}
                    disabled={!enabled || loading}
                  >
                    <RotateCcw size={13} strokeWidth={1.5} aria-hidden="true" />
                    Retry
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {approvalSlot}

      <form className="ak-composer" onSubmit={handleSubmit}>
        <label htmlFor="ak-task-input" className="ak-sr-only">
          Describe a task for AgentKavach
        </label>

        <div className={`ak-composer-frame ${enabled ? 'ak-composer-ready' : 'ak-composer-locked'}`}>
          <div className="ak-composer-box">
            <textarea
              ref={textareaRef}
              id="ak-task-input"
              className="ak-composer-input"
              rows={1}
              placeholder={
                enabled
                  ? 'Ask AgentKavach anything about this page...'
                  : 'Scan and verify the page to unlock'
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
        </div>

        <div className="ak-composer-meta">
          {hasVerifiedScan ? (
            <span className="ak-privacy-note">
              <ShieldCheck size={12} strokeWidth={1.75} aria-hidden="true" />
              Protected by local privacy checks
            </span>
          ) : (
            <span className="ak-meta">Your browser. Your data. Your control.</span>
          )}
          {!backendPaired && enabled && (
            <button
              type="button"
              className="ak-btn-link"
              onClick={onOpenSettings}
            >
              Pair backend
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
