import { useState, type FormEvent } from 'react';
import type {
  PrivacyEngineMode,
  PrivacyResult,
  VisualPerceptionBoundaryStatus,
  WorkflowState,
} from '../lib/browser/contracts';

interface PrivacyStatusProps {
  engineMode: PrivacyEngineMode;
  engineMessage: string;
  privacyResult: PrivacyResult | null;
  workflowState: WorkflowState;
  visualBoundary: VisualPerceptionBoundaryStatus;
  backendPaired: boolean;
  onSavePairingToken: (token: string) => void;
  onClearPairingToken: () => void;
}

export function PrivacyStatus({
  engineMode,
  engineMessage,
  privacyResult,
  workflowState,
  visualBoundary,
  backendPaired,
  onSavePairingToken,
  onClearPairingToken,
}: PrivacyStatusProps) {
  const [tokenInput, setTokenInput] = useState('');

  let tone: 'pending' | 'verified' | 'blocked' | 'idle' =
    engineMode === 'pending' ? 'pending' : 'idle';
  let title =
    engineMode === 'pending'
      ? 'Privacy Engine Integration Pending'
      : 'Privacy Engine Connected';
  let body = engineMessage;

  if (workflowState === 'sanitising') {
    tone = 'pending';
    title = 'Sanitising Local Observation';
    body = 'Passing the in-memory observation through the privacy engine and outbound gateway…';
  } else if (workflowState === 'extraction_complete') {
    tone = 'idle';
    title = 'Local Extraction Complete';
    body = 'Structured DOM observation captured locally in memory. Preparing privacy check…';
  } else if (privacyResult?.status === 'sanitized') {
    if (privacyResult.gatewayVerified) {
      tone = 'verified';
      title = 'Sanitised & Gateway Verified';
      body = privacyResult.engineVersion
        ? `Verified by privacy engine ${privacyResult.engineVersion}. Only sanitised data may be sent to the AI backend.`
        : 'Observation passed local sanitisation and outbound gateway verification.';
    } else {
      tone = 'blocked';
      title = 'Gateway Verification Incomplete';
      body = 'Sanitisation returned without gateway verification. AI requests remain locked.';
    }
  } else if (privacyResult?.status === 'blocked') {
    tone = 'blocked';
    title = 'Outbound Request Blocked';
    body = privacyResult.reason;
  } else if (privacyResult?.status === 'integration_pending') {
    tone = 'pending';
    title = 'Privacy Engine Integration Pending';
    body = privacyResult.reason;
  }

  const handlePairSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    onSavePairingToken(trimmed);
    // Clear input state immediately so the token is not retained in the DOM input.
    setTokenInput('');
  };

  return (
    <section className="pa-card">
      <div className="pa-section-head">
        <h2>Privacy Protection</h2>
        <span className={`pa-pill pa-pill-${tone}`}>
          {tone === 'verified'
            ? 'Verified'
            : tone === 'blocked'
              ? 'Blocked'
              : tone === 'pending'
                ? 'Pending'
                : 'Standby'}
        </span>
      </div>

      <div className={`pa-status-box pa-status-${tone}`}>
        <strong>{title}</strong>
        <p>{body}</p>
      </div>

      <div className="pa-visual-note">
        <span className="pa-muted-mono">Local Backend Pairing</span>
        <span className={`pa-pill ${backendPaired ? 'pa-pill-verified' : 'pa-pill-pending'}`}>
          {backendPaired ? 'Paired (Memory)' : 'Unpaired'}
        </span>
        <form className="pa-pair-form" onSubmit={handlePairSubmit}>
          <label htmlFor="pa-pairing-token" className="pa-sr-only">
            Local backend pairing token
          </label>
          <input
            id="pa-pairing-token"
            type="password"
            className="pa-input"
            autoComplete="off"
            spellCheck={false}
            placeholder={
              backendPaired
                ? 'Paired for this session (enter new token to replace)'
                : 'Paste PRIVYAGENT_AUTH_TOKEN (in-memory only)'
            }
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
          />
          <button
            type="submit"
            className="pa-btn pa-btn-secondary pa-btn-sm"
            disabled={tokenInput.trim().length === 0}
          >
            Pair
          </button>
          {backendPaired && (
            <button
              type="button"
              className="pa-btn pa-btn-secondary pa-btn-sm"
              onClick={onClearPairingToken}
            >
              Clear
            </button>
          )}
        </form>
      </div>

      <div className="pa-visual-note">
        <span className="pa-muted-mono">Screenshot Pipeline</span>
        <span className="pa-pill pa-pill-idle">Disabled</span>
        <p>{visualBoundary.reason}</p>
      </div>
    </section>
  );
}
