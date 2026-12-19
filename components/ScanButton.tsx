import type { ExtractionStats } from '../lib/browser/contracts';

interface ScanButtonProps {
  scanning: boolean;
  disabled: boolean;
  error: string | null;
  lastScanAt: string | null;
  truncated: boolean;
  truncationReasons: string[];
  stats: ExtractionStats | null;
  onScan: () => void;
}

export function ScanButton({
  scanning,
  disabled,
  error,
  lastScanAt,
  truncated,
  truncationReasons,
  stats,
  onScan,
}: ScanButtonProps) {
  return (
    <section className="pa-card">
      <div className="pa-section-head">
        <h2>Local Page Scan</h2>
        {lastScanAt && (
          <span className="pa-muted-mono">
            {new Date(lastScanAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })}
          </span>
        )}
      </div>

      <button
        type="button"
        className="pa-btn pa-btn-primary pa-btn-full"
        onClick={onScan}
        disabled={scanning || disabled}
      >
        {scanning ? (
          <>
            <span className="pa-spinner" aria-hidden="true" />
            Scanning active page locally…
          </>
        ) : (
          'Scan Page'
        )}
      </button>

      {error && (
        <div className="pa-alert pa-alert-error" role="alert">
          {error}
        </div>
      )}

      {stats && (
        <div className="pa-stats-grid" aria-label="Local extraction summary">
          <div className="pa-stat">
            <span className="pa-stat-value">{stats.interactiveCount}</span>
            <span className="pa-stat-label">Interactive</span>
          </div>
          <div className="pa-stat">
            <span className="pa-stat-value">{stats.headingCount}</span>
            <span className="pa-stat-label">Headings</span>
          </div>
          <div className="pa-stat">
            <span className="pa-stat-value">{stats.excludedSensitiveFieldCount}</span>
            <span className="pa-stat-label">Excluded fields</span>
          </div>
        </div>
      )}

      {truncated && (
        <div className="pa-alert pa-alert-warning" role="status">
          <strong>Partial observation:</strong>{' '}
          {truncationReasons.length > 0
            ? truncationReasons.join(' ')
            : 'Page exceeded local extraction limits.'}
        </div>
      )}
    </section>
  );
}
