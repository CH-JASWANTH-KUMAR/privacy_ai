import type { ActiveTabInfo, PrivacyEngineMode, PrivacyResult } from '../lib/browser/contracts';

interface AppHeaderProps {
  activeTab: ActiveTabInfo | null;
  engineMode: PrivacyEngineMode;
  privacyResult: PrivacyResult | null;
}

function getProtectionBadge(
  engineMode: PrivacyEngineMode,
  privacyResult: PrivacyResult | null,
): { label: string; tone: 'verified' | 'pending' | 'blocked' | 'idle' } {
  if (privacyResult?.status === 'blocked') {
    return { label: 'Blocked', tone: 'blocked' };
  }
  if (privacyResult?.status === 'sanitized' && privacyResult.gatewayVerified) {
    return { label: 'Sanitised', tone: 'verified' };
  }
  if (engineMode === 'pending' || privacyResult?.status === 'integration_pending') {
    return { label: 'Engine Pending', tone: 'pending' };
  }
  return { label: 'Ready', tone: 'idle' };
}

export function AppHeader({
  activeTab,
  engineMode,
  privacyResult,
}: AppHeaderProps) {
  const badge = getProtectionBadge(engineMode, privacyResult);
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
