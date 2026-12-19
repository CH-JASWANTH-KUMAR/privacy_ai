import type { PrivacyResult } from '../lib/browser/contracts';

interface SanitizedPreviewProps {
  privacyResult: PrivacyResult | null;
}

export function SanitizedPreview({ privacyResult }: SanitizedPreviewProps) {
  const observation =
    privacyResult?.status === 'sanitized' && privacyResult.gatewayVerified
      ? privacyResult.observation
      : null;

  return (
    <section className="pa-card">
      <div className="pa-section-head">
        <h2>Sanitised Preview</h2>
        {observation && (
          <span className="pa-muted-mono">
            {observation.elements.length} elements
          </span>
        )}
      </div>

      {!privacyResult && (
        <p className="pa-empty">
          Sanitised content appears here only after local sanitisation completes. Raw page text is never previewed.
        </p>
      )}

      {privacyResult?.status === 'integration_pending' && (
        <p className="pa-empty">
          Preview locked: raw observation is intentionally withheld until <code>lib/privacy/**</code> returns a verified sanitised observation.
        </p>
      )}

      {privacyResult?.status === 'blocked' && (
        <div className="pa-alert pa-alert-error" role="alert">
          Sanitised preview suppressed because the privacy gateway blocked this observation.
        </div>
      )}

      {observation && (
        <div className="pa-preview-wrap">
          <div className="pa-preview-meta">
            <span className="pa-muted-mono">{observation.title || 'Untitled'}</span>
            <span className="pa-muted-mono">{observation.url}</span>
          </div>
          <pre className="pa-preview-box">
            {observation.sanitizedText || '(No visible text in sanitised observation.)'}
          </pre>
        </div>
      )}
    </section>
  );
}
