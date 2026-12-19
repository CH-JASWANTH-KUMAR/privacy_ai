import type { PrivacyDetection, PrivacyResult } from '../lib/browser/contracts';

interface DetectionResultsProps {
  privacyResult: PrivacyResult | null;
}

const CATEGORY_LABELS: Record<string, string> = {
  email: 'Email addresses',
  phone: 'Phone numbers',
  financial: 'Financial identifiers',
  sensitive_field: 'Sensitive form fields',
  other: 'Other sensitive items',
};

function formatCategory(detection: PrivacyDetection): string {
  return (
    detection.label ||
    CATEGORY_LABELS[detection.category] ||
    detection.category
  );
}

export function DetectionResults({ privacyResult }: DetectionResultsProps) {
  const detections =
    privacyResult && privacyResult.status !== 'integration_pending'
      ? privacyResult.detections
      : null;

  return (
    <section className="pa-card">
      <div className="pa-section-head">
        <h2>Detection Results</h2>
        {detections && (
          <span className="pa-muted-mono">
            {detections.reduce((sum, item) => sum + item.count, 0)} total
          </span>
        )}
      </div>

      {!privacyResult && (
        <p className="pa-empty">
          Scan a page to run local privacy detection. No counts are shown before scanning.
        </p>
      )}

      {privacyResult?.status === 'integration_pending' && (
        <p className="pa-empty">
          Unavailable while <code>lib/privacy/**</code> is pending integration. No detection counts are fabricated.
        </p>
      )}

      {detections && detections.length === 0 && (
        <p className="pa-empty">
          The privacy engine reported 0 sensitive detections for this scan.
        </p>
      )}

      {detections && detections.length > 0 && (
        <ul className="pa-detection-list">
          {detections.map((item) => (
            <li key={`${item.category}-${item.placeholderPrefix ?? ''}`} className="pa-detection-item">
              <div>
                <span className="pa-detection-name">{formatCategory(item)}</span>
                {item.placeholderPrefix && (
                  <span className="pa-muted-mono">[{item.placeholderPrefix}_*]</span>
                )}
              </div>
              <span className="pa-count-chip">{item.count}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
