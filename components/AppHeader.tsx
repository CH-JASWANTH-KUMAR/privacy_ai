import type { ActiveTabInfo, WorkflowState } from '../lib/browser/contracts';

interface AppHeaderProps {
  activeTab: ActiveTabInfo | null;
  workflowState: WorkflowState;
}

const WORKFLOW_BADGES: Record<
  WorkflowState,
  { label: string; tone: 'verified' | 'pending' | 'blocked' | 'idle' }
> = {
  idle: { label: 'Idle', tone: 'idle' },
  scanning: { label: 'Scanning', tone: 'pending' },
  extraction_complete: { label: 'Extracted', tone: 'idle' },
  integration_pending: { label: 'Engine Pending', tone: 'pending' },
  sanitising: { label: 'Sanitising', tone: 'pending' },
  sanitised: { label: 'Sanitised', tone: 'verified' },
  blocked: { label: 'Blocked', tone: 'blocked' },
  error: { label: 'Error', tone: 'blocked' },
  ai_processing: { label: 'AI Processing', tone: 'pending' },
  action_proposed: { label: 'Action Proposed', tone: 'pending' },
  action_completed: { label: 'Action Completed', tone: 'verified' },
};

export function AppHeader({
  activeTab,
  workflowState,
}: AppHeaderProps) {
  const badge = WORKFLOW_BADGES[workflowState];
  const pageLabel = activeTab
    ? activeTab.origin ?? (activeTab.restricted ? 'Restricted page' : activeTab.title)
    : 'No active tab';

  return (
    <header className="pa-header">
      <div className="pa-header-top">
        <div className="pa-brand">
          <span className="pa-logo" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 2.5L4.5 5.8v5.9c0 4.8 3.2 8.9 7.5 10.3 4.3-1.4 7.5-5.5 7.5-10.3V5.8L12 2.5Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path
                d="M9 12.2l2 2 4-4.4"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div>
            <h1 className="pa-title">PRIVYAGENT</h1>
            <p className="pa-tagline">Your browser. Your data. Your control.</p>
          </div>
        </div>
        <span className={`pa-badge pa-badge-${badge.tone}`}>
          <span className="pa-dot" aria-hidden="true" />
          {badge.label}
        </span>
      </div>

      <div className="pa-page-bar" title={activeTab?.title ?? undefined}>
        <span className="pa-page-label">Page</span>
        <span className="pa-page-value">{pageLabel}</span>
      </div>
    </header>
  );
}
