import { KeyRound, Lock, ScanLine, ShieldCheck } from 'lucide-react';
import type {
  PrivacyEngineMode,
  PrivacyResult,
  WorkflowState,
} from '../lib/browser/contracts';

interface PrivacyStatusProps {
  engineMode: PrivacyEngineMode;
  privacyResult: PrivacyResult | null;
  workflowState: WorkflowState;
  hasScan: boolean;
  backendPaired: boolean;
  onOpenSettings: () => void;
}

/**
 * Displays honest, strictly separated states for:
 * 1. Local page scan
 * 2. Privacy validation gateway
 * 3. Local backend pairing
 */
export function PrivacyStatus({
  engineMode,
  privacyResult,
  workflowState,
  hasScan,
  backendPaired,
  onOpenSettings,
}: PrivacyStatusProps) {
  let scanLabel = 'Not scanned';
  let scanTone: 'neutral' | 'accent' | 'positive' | 'danger' = 'neutral';
  if (workflowState === 'scanning') {
    scanLabel = 'Scanning';
    scanTone = 'accent';
  } else if (workflowState === 'error' && !hasScan) {
    scanLabel = 'Failed';
    scanTone = 'danger';
  } else if (hasScan) {
    scanLabel = 'Complete';
    scanTone = 'positive';
  }

  let privacyLabel = 'Waiting';
  let privacyTone: 'neutral' | 'accent' | 'positive' | 'warning' | 'danger' = 'neutral';
  if (workflowState === 'sanitising') {
    privacyLabel = 'Checking';
    privacyTone = 'accent';
  } else if (engineMode === 'pending' || privacyResult?.status === 'integration_pending') {
    privacyLabel = 'Not connected';
    privacyTone = 'warning';
  } else if (privacyResult?.status === 'blocked') {
    privacyLabel = 'Blocked';
    privacyTone = 'danger';
  } else if (privacyResult?.status === 'sanitized') {
    if (privacyResult.gatewayVerified) {
      privacyLabel = 'Verified';
      privacyTone = 'positive';
    } else {
      privacyLabel = 'Unverified';
      privacyTone = 'danger';
    }
  }

  return (
    <section className="ak-surface" aria-label="Protection status">
      <ul className="ak-row-list">
        <li className="ak-list-row">
          <span className="ak-row-label-group">
            <ScanLine size={16} strokeWidth={1.5} />
            Local scan
          </span>
          <span className={`ak-status-pill ak-tone-${scanTone}`}>
            <span className="ak-status-dot" aria-hidden="true" />
            {scanLabel}
          </span>
        </li>

        <li className="ak-list-row">
          <span className="ak-row-label-group">
            <ShieldCheck size={16} strokeWidth={1.5} />
            Privacy check
          </span>
          <span className={`ak-status-pill ak-tone-${privacyTone}`}>
            <span className="ak-status-dot" aria-hidden="true" />
            {privacyLabel}
          </span>
        </li>

        <li className="ak-list-row">
          <span className="ak-row-label-group">
            <KeyRound size={16} strokeWidth={1.5} />
            Backend pairing
          </span>
          {backendPaired ? (
            <span className="ak-status-pill ak-tone-positive">
              <span className="ak-status-dot" aria-hidden="true" />
              Paired
            </span>
          ) : (
            <button
              type="button"
              className="ak-btn-link"
              onClick={onOpenSettings}
              style={{ fontSize: '12.5px' }}
            >
              Set pairing token
            </button>
          )}
        </li>
      </ul>

      {privacyResult?.status === 'blocked' && (
        <div style={{ padding: '0 16px 12px' }}>
          <div className="ak-banner ak-banner-error" role="alert">
            <Lock size={15} strokeWidth={1.5} />
            <span>{privacyResult.reason}</span>
          </div>
        </div>
      )}
    </section>
  );
}
