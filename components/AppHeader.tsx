import { ArrowLeft, Settings, ShieldCheck } from 'lucide-react';
import type { WorkflowState } from '../lib/browser/contracts';

export type ActiveView = 'overview' | 'agent' | 'audit' | 'activity' | 'settings';

interface AppHeaderProps {
  activeView: ActiveView;
  workflowState: WorkflowState;
  hasPendingAction: boolean;
  onSelectView: (view: ActiveView) => void;
}

const STATE_BADGES: Record<
  WorkflowState,
  { label: string; tone: 'neutral' | 'accent' | 'positive' | 'warning' | 'danger' }
> = {
  idle: { label: 'Ready', tone: 'neutral' },
  scanning: { label: 'Scanning', tone: 'accent' },
  extraction_complete: { label: 'Extracted', tone: 'neutral' },
  integration_pending: { label: 'Unlinked', tone: 'warning' },
  sanitising: { label: 'Validating', tone: 'accent' },
  sanitised: { label: 'Sanitised', tone: 'positive' },
  blocked: { label: 'Blocked', tone: 'danger' },
  error: { label: 'Attention', tone: 'danger' },
  ai_processing: { label: 'Working', tone: 'accent' },
  action_proposed: { label: 'Review', tone: 'warning' },
  action_completed: { label: 'Done', tone: 'positive' },
};

const TABS: Array<{ id: Exclude<ActiveView, 'settings'>; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'agent', label: 'Agent' },
  { id: 'audit', label: 'Audit' },
  { id: 'activity', label: 'Activity' },
];

export function AppHeader({
  activeView,
  workflowState,
  hasPendingAction,
  onSelectView,
}: AppHeaderProps) {
  const badge = STATE_BADGES[workflowState];
  const isSettings = activeView === 'settings';

  return (
    <header className="ak-topbar">
      <div className="ak-header-row">
        <div className="ak-brand">
          {isSettings ? (
            <button
              type="button"
              className="ak-icon-btn"
              onClick={() => onSelectView('overview')}
              aria-label="Back to overview"
            >
              <ArrowLeft size={16} strokeWidth={1.5} />
            </button>
          ) : (
            <span className="ak-logo-mark" aria-hidden="true">
              <ShieldCheck size={16} strokeWidth={1.5} />
            </span>
          )}
          <div className="ak-brand-text">
            <h1 className="ak-wordmark">
              {isSettings ? 'Settings' : 'AgentKavach'}
            </h1>
            {!isSettings && (
              <span className={`ak-status-pill ak-tone-${badge.tone}`}>
                <span className="ak-status-dot" aria-hidden="true" />
                {badge.label}
              </span>
            )}
          </div>
        </div>

        <div className="ak-header-actions">
          <button
            type="button"
            className="ak-icon-btn"
            onClick={() => onSelectView(isSettings ? 'overview' : 'settings')}
            aria-label={isSettings ? 'Close settings' : 'Open settings'}
            aria-pressed={isSettings}
            title="Settings"
          >
            <Settings size={16} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {!isSettings && (
        <nav className="ak-tabs" role="tablist" aria-label="AgentKavach views">
          {TABS.map((tab) => {
            const selected = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className="ak-tab"
                onClick={() => onSelectView(tab.id)}
              >
                {tab.label}
                {tab.id === 'agent' && hasPendingAction && (
                  <span
                    className="ak-tab-dot"
                    aria-label="Action pending approval"
                  />
                )}
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
}
