import { ChevronDown, Lock } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { PrivacyResult } from '../lib/browser/contracts';

interface SanitizedPreviewProps {
  privacyResult: PrivacyResult | null;
}

const TOKEN_SPLIT_PATTERN = /(\[(?:EMAIL|PHONE|PAN|AADHAAR|CARD|UPI|IFSC|SECRET|REDACTED)_\d+\])/g;

function renderSanitizedTokens(text: string): ReactNode[] {
  const parts = text.split(TOKEN_SPLIT_PATTERN);
  return parts.map((part, idx) =>
    /^\[(?:EMAIL|PHONE|PAN|AADHAAR|CARD|UPI|IFSC|SECRET|REDACTED)_\d+\]$/.test(part) ? (
      <span key={`${idx}-${part}`} className="ak-token-inline">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

export function SanitizedPreview({ privacyResult }: SanitizedPreviewProps) {
  const [expanded, setExpanded] = useState(false);

  const observation =
    privacyResult?.status === 'sanitized' && privacyResult.gatewayVerified
      ? privacyResult.observation
      : null;

  return (
    <section className="ak-surface" aria-label="Sanitised preview">
      <button
        type="button"
        className="ak-disclosure-btn"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span>Sanitised preview</span>
        <span className="ak-disclosure-meta">
          {observation ? `${observation.elements.length} elements` : 'Locked'}
          <ChevronDown
            size={16}
            strokeWidth={1.5}
            className={`ak-chevron ${expanded ? 'ak-chevron-open' : ''}`}
            aria-hidden="true"
          />
        </span>
      </button>

      {expanded && (
        <div className="ak-preview-body">
          {!privacyResult && (
            <p className="ak-muted">
              Only verified, redacted content appears here after a scan completes. Raw page text is never previewed.
            </p>
          )}

          {privacyResult?.status === 'integration_pending' && (
            <p className="ak-muted">
              Preview stays locked until local privacy verification is connected.
            </p>
          )}

          {privacyResult?.status === 'blocked' && (
            <div className="ak-banner ak-banner-error" role="alert">
              <Lock size={15} strokeWidth={1.5} />
              <span>Preview suppressed because privacy verification blocked this scan.</span>
            </div>
          )}

          {observation && (
            <>
              <p className="ak-preview-url" title={observation.url}>
                {observation.url}
              </p>
              <pre className="ak-preview-pre">
                {observation.sanitizedText
                  ? renderSanitizedTokens(observation.sanitizedText)
                  : '(No visible text in sanitised observation.)'}
              </pre>
            </>
          )}
        </div>
      )}
    </section>
  );
}
