import { AlertCircle, ShieldAlert, ShieldCheck } from 'lucide-react';
import type {
  AgentAction,
  ElementValidationSnapshot,
} from '../lib/browser/contracts';

interface ActionApprovalProps {
  action: AgentAction;
  explanation?: string;
  validation: ElementValidationSnapshot | null;
  validationError: string | null;
  executing: boolean;
  onApprove: () => void;
  onReject: () => void;
}

function describeActionTarget(
  action: AgentAction,
  validation: ElementValidationSnapshot | null,
): string {
  if (action.type === 'scroll') {
    return `Scroll ${action.direction} (480px)`;
  }
  if (action.type === 'navigate') {
    return action.url;
  }
  if (validation) {
    const name = validation.label ?? validation.text;
    return name
      ? `${name} (${validation.tag})`
      : `${action.elementId} (${validation.tag})`;
  }
  return action.elementId;
}

export function ActionApproval({
  action,
  explanation,
  validation,
  validationError,
  executing,
  onApprove,
  onReject,
}: ActionApprovalProps) {
  const isBlocked = Boolean(validationError) || (validation !== null && !validation.valid);
  const targetText = describeActionTarget(action, validation);

  return (
    <section
      className={`ak-approval ${isBlocked ? 'ak-approval-blocked' : ''}`}
      aria-label="Proposed browser action"
    >
      <div className="ak-section-head">
        <span className="ak-inline-head">
          {isBlocked ? (
            <ShieldAlert
              size={16}
              strokeWidth={1.5}
              color="var(--danger)"
              aria-hidden="true"
            />
          ) : (
            <ShieldCheck
              size={16}
              strokeWidth={1.5}
              color="var(--accent-blue)"
              aria-hidden="true"
            />
          )}
          <h3 className="ak-section-title">
            {isBlocked ? 'Action blocked locally' : 'Approve proposed action'}
          </h3>
        </span>
        <span className={`ak-status-pill ${isBlocked ? 'ak-tone-danger' : 'ak-tone-accent'}`}>
          {action.type}
        </span>
      </div>

      <dl className="ak-approval-dl">
        <div>
          <dt>{action.type === 'navigate' ? 'Destination' : 'Target element'}</dt>
          <dd className="ak-mono ak-break">{targetText}</dd>
        </div>
        {explanation && (
          <div>
            <dt>Reason</dt>
            <dd>{explanation}</dd>
          </div>
        )}
      </dl>

      {isBlocked && (
        <div className="ak-banner ak-banner-error" role="alert">
          <AlertCircle size={15} strokeWidth={1.5} />
          <span>
            {validationError ?? validation?.rejectionReason ?? 'Blocked by local safety validation.'}
          </span>
        </div>
      )}

      <div className="ak-approval-actions">
        <button
          type="button"
          className="ak-btn ak-btn-secondary"
          onClick={onReject}
          disabled={executing}
        >
          {isBlocked ? 'Dismiss' : 'Reject'}
        </button>
        <button
          type="button"
          className="ak-btn ak-btn-approve"
          onClick={onApprove}
          disabled={executing || isBlocked}
        >
          {executing ? 'Executing...' : 'Approve & execute'}
        </button>
      </div>
    </section>
  );
}
