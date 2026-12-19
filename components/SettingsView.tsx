import { EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { VisualPerceptionBoundaryStatus } from '../lib/browser/contracts';

interface SettingsViewProps {
  backendPaired: boolean;
  visualBoundary: VisualPerceptionBoundaryStatus;
  onSavePairingToken: (token: string) => void;
  onClearPairingToken: () => void;
}

export function SettingsView({
  backendPaired,
  visualBoundary,
  onSavePairingToken,
  onClearPairingToken,
}: SettingsViewProps) {
  const [tokenInput, setTokenInput] = useState('');

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = tokenInput.trim();
    if (!trimmed) return;
    onSavePairingToken(trimmed);
    // Clear input immediately so the secret never lingers in the DOM.
    setTokenInput('');
  };

  return (
    <div className="ak-main">
      <section className="ak-surface ak-pad ak-stack" aria-label="Backend pairing">
        <div className="ak-section-head">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <KeyRound size={16} strokeWidth={1.5} color="var(--ink-secondary)" aria-hidden="true" />
            <h2 className="ak-section-title">Local backend pairing</h2>
          </span>
          <span className={`ak-status-pill ${backendPaired ? 'ak-tone-positive' : 'ak-tone-warning'}`}>
            <span className="ak-status-dot" aria-hidden="true" />
            {backendPaired ? 'Paired' : 'Not paired'}
          </span>
        </div>

        <p className="ak-muted">
          Enter the pairing token configured on your local backend service. It is kept in memory for this session only and is never displayed or saved to browser storage.
        </p>

        <form onSubmit={handleSave}>
          <label htmlFor="ak-pairing-token" className="ak-field-label">
            Backend pairing token
          </label>
          <input
            id="ak-pairing-token"
            type="password"
            className="ak-input"
            autoComplete="off"
            spellCheck={false}
            placeholder={
              backendPaired
                ? 'Token saved in memory (enter a new one to replace)'
                : 'Enter pairing token'
            }
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
          />
          <div className="ak-btn-row">
            <button
              type="submit"
              className="ak-btn ak-btn-primary"
              disabled={tokenInput.trim().length === 0}
            >
              Save token
            </button>
            {backendPaired && (
              <button
                type="button"
                className="ak-btn ak-btn-secondary"
                onClick={onClearPairingToken}
              >
                Remove token
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="ak-surface" aria-label="Privacy boundaries">
        <div className="ak-list-row" style={{ borderBottom: '1px solid var(--border)' }}>
          <span className="ak-row-label-group" style={{ color: 'var(--ink)', fontWeight: 600 }}>
            <EyeOff size={16} strokeWidth={1.5} />
            Screenshot protection
          </span>
          <span className="ak-status-pill ak-tone-neutral">Disabled</span>
        </div>
        <div className="ak-pad">
          <p className="ak-muted">
            {visualBoundary.enabled
              ? 'Local visual redaction is active.'
              : 'Screenshot capture and transmission remain off until local face detection and screenshot redaction are ready.'}
          </p>
        </div>
      </section>

      <section className="ak-surface ak-pad ak-stack-sm" aria-label="Session memory policy">
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <ShieldCheck size={16} strokeWidth={1.5} color="var(--accent-blue)" aria-hidden="true" />
          <h2 className="ak-section-title">Session-only memory</h2>
        </div>
        <p className="ak-muted">
          Page observations, redacted previews, canary checks, and your pairing token remain in memory while this panel is open. Nothing is written to cookies, history, or browser storage.
        </p>
      </section>
    </div>
  );
}
