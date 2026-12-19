import { AlertCircle, Globe, ScanSearch } from 'lucide-react';
import type {
  ActiveTabInfo,
  ExtractionStats,
} from '../lib/browser/contracts';

interface ScanButtonProps {
  activeTab: ActiveTabInfo | null;
  scanning: boolean;
  disabled: boolean;
  error: string | null;
  lastScanAt: string | null;
  truncated: boolean;
  truncationReasons: string[];
  stats: ExtractionStats | null;
  detectionTotal: number | null;
  onScan: () => void;
}

export function ScanButton({
  activeTab,
  scanning,
  disabled,
  error,
  lastScanAt,
  truncated,
  truncationReasons,
  stats,
  detectionTotal,
  onScan,
}: ScanButtonProps) {
  const needsPermission = Boolean(activeTab && !activeTab.url && !activeTab.restricted);
  const pageTitle = activeTab?.title
    ? activeTab.title
    : needsPermission
      ? 'Active tab awaiting permission'
      : 'No active tab';
  const pageOrigin = activeTab
    ? activeTab.origin ??
      (activeTab.restricted
        ? 'Restricted browser page'
        : needsPermission
          ? 'Click AgentKavach icon to grant access'
          : 'Active page')
    : 'Open an http or https webpage to scan';

  return (
    <section className="ak-surface" aria-label="Current page and scan">
      <div className="ak-page-row">
        <span className="ak-page-icon" aria-hidden="true">
          <Globe size={16} strokeWidth={1.5} />
        </span>
        <div className="ak-page-meta">
          <p className="ak-page-title" title={pageTitle}>
            {pageTitle}
          </p>
          <p
            className="ak-page-origin"
            style={
              activeTab?.origin
                ? undefined
                : { fontFamily: 'var(--font-sans)', fontSize: '12px' }
            }
          >
            {pageOrigin}
          </p>
        </div>
        {lastScanAt && (
          <span className="ak-meta">
            {new Date(lastScanAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        )}
      </div>

      <div className="ak-pad ak-stack-sm">
        <button
          type="button"
          className="ak-btn ak-btn-primary ak-btn-full"
          onClick={onScan}
          disabled={scanning || disabled}
        >
          {scanning ? (
            <>
              <span className="ak-spinner" aria-hidden="true" />
              Scanning locally…
            </>
          ) : (
            <>
              <ScanSearch size={16} strokeWidth={1.5} />
              {lastScanAt ? 'Scan page again' : 'Scan page'}
            </>
          )}
        </button>

        {error && (
          <div className="ak-banner ak-banner-error" role="alert">
            <AlertCircle size={15} strokeWidth={1.5} />
            <span>{error}</span>
          </div>
        )}

        {truncated && (
          <div className="ak-banner ak-banner-warning" role="status">
            <AlertCircle size={15} strokeWidth={1.5} />
            <span>
              Partial observation:{' '}
              {truncationReasons.length > 0
                ? truncationReasons.join(' ')
                : 'Page exceeded local extraction limits.'}
            </span>
          </div>
        )}
      </div>

      {stats && (
        <div className="ak-stat-strip" aria-label="Scan summary">
          <div className="ak-stat-cell">
            <span className="ak-stat-num">
              {detectionTotal === null ? '—' : detectionTotal}
            </span>
            <span className="ak-stat-label">Redacted</span>
          </div>
          <div className="ak-stat-cell">
            <span className="ak-stat-num">{stats.interactiveCount}</span>
            <span className="ak-stat-label">Elements</span>
          </div>
          <div className="ak-stat-cell">
            <span className="ak-stat-num">{stats.excludedSensitiveFieldCount}</span>
            <span className="ak-stat-label">Excluded fields</span>
          </div>
        </div>
      )}
    </section>
  );
}
