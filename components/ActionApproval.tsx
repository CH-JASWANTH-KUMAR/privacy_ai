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
    return `Scroll viewport ${action.direction} (bounded 480px)`;
  }
  if (action.type === 'navigate') {
    return action.url;
  }
  if (validation) {
    const name = validation.label ?? validation.text;
    return name
      ? `${action.elementId} — <${validation.tag}> "${name}"`
      : `${action.elementId} — <${validation.tag}>`;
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
    <section className="pa-card pa-card-highlight" aria-label="Proposed browser action">
      <div className="pa-section-head">
        <h2>Action Approval Required</h2>
        <span className={`pa-pill ${isBlocked ? 'pa-pill-blocked' : 'pa-pill-pending'}`}>
          {action.type}
        </span>
      </div>

      <dl className="pa-action-details">
        <div>
          <dt>Type</dt>
          <dd className="pa-mono">{action.type}</dd>
        </div>
        <div>
          <dt>{action.type === 'navigate' ? 'Destination' : 'Target'}</dt>
          <dd className="pa-mono">{targetText}</dd>
        </div>
        {explanation && (
          <div>
            <dt>Reason</dt>
            <dd>{explanation}</dd>
          </div>
        )}
      </dl>

      {isBlocked && (
        <div className="pa-alert pa-alert-error" role="alert">
          {validationError ?? validation?.rejectionReason ?? 'Action blocked by local safety validator.'}
        </div>
      )}

      <div className="pa-btn-row">
        <button
          type="button"
          className="pa-btn pa-btn-secondary"
          onClick={onReject}
          disabled={executing}
        >
          Reject
        </button>
        <button
          type="button"
          className="pa-btn pa-btn-primary"
          onClick={onApprove}
          disabled={executing || isBlocked}
        >
          {executing ? 'Executing…' : 'Approve & Execute'}
        </button>
      </div>
    </section>
  );
}
