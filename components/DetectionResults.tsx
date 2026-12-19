import type { PrivacyDetection, PrivacyResult } from '../lib/browser/contracts';

interface DetectionResultsProps {
  privacyResult: PrivacyResult | null;
}

const CATEGORY_LABELS: Record<string, string> = {
  email: 'Email addresses',
  phone: 'Phone numbers',
  financial: 'Financial identifiers',
  sensitive_field: 'Sensitive form fields',
  other: 'Other identifiers',
};

function formatCategory(detection: PrivacyDetection): string {
  return detection.label || CATEGORY_LABELS[detection.category] || detection.category;
}

export function DetectionResults({ privacyResult }: DetectionResultsProps) {
  const detections =
    privacyResult && privacyResult.status !== 'integration_pending'
      ? privacyResult.detections
      : null;

  const total = detections
    ? detections.reduce((sum, item) => sum + item.count, 0)
    : null;

  return (
    <section className="ak-surface" aria-label="Detected items">
      <div className="ak-list-row" style={{ borderBottom: '1px solid var(--border)' }}>
        <h2 className="ak-section-title">Detected items</h2>
        {total !== null && (
          <span className="ak-meta">{total} total</span>
        )}
      </div>

      {!privacyResult && (
        <div className="ak-pad">
          <p className="ak-muted">
            Scan the active page to inspect which sensitive categories are detected and redacted locally.
          </p>
        </div>
      )}

      {privacyResult?.status === 'integration_pending' && (
        <div className="ak-pad">
          <p className="ak-muted">
            Privacy engine is not connected. No counts are shown.
          </p>
        </div>
      )}

      {detections && detections.length === 0 && (
        <div className="ak-pad">
          <p className="ak-muted">
            No supported sensitive patterns were reported in this scan.
          </p>
        </div>
      )}

      {detections && detections.length > 0 && (
        <ul className="ak-row-list">
          {detections.map((item) => {
            const isSensitive = item.category === 'sensitive_field';
            return (
              <li
                key={`${item.category}-${item.placeholderPrefix ?? ''}`}
                className="ak-detection-row"
              >
                <div className="ak-detection-left">
                  <span
                    className={`ak-cat-dot ${isSensitive ? 'ak-cat-dot-sensitive' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="ak-detection-name">{formatCategory(item)}</span>
                </div>
                <div className="ak-detection-right">
                  {item.placeholderPrefix && (
                    <span className="ak-token-tag">
                      [{item.placeholderPrefix}_*]
                    </span>
                  )}
                  <span className="ak-count">{item.count}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
