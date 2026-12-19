/**
 * Browser-side contract mirror for Member 1 (`feat/extension-client`).
 *
 * IMPORTANT: `shared/contracts.ts` is owned by the project contract / Member 2
 * and is not present in this freshly bootstrapped repository yet.
 * Do NOT create or modify `shared/contracts.ts` from this branch.
 *
 * Once `shared/contracts.ts` is merged, replace these definitions with:
 *   export type { ... } from '../../shared/contracts';
 * (or adjust only if field names differ after contract sync).
 */

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageHeading {
  level: number;
  text: string;
}

export interface RawInteractiveElement {
  /** Opaque temporary ID scoped to the current tab/document (e.g. "element_01"). */
  id: string;
  tag: string;
  type?: string;
  role?: string;
  label?: string;
  accessibleName?: string;
  text?: string;
  placeholder?: string;
  autocomplete?: string;
  /**
   * Present only for eligible non-password, non-hidden, non-file form controls.
   * Never populated for excluded sensitive inputs.
   */
  value?: string;
  /** True when the control is password/hidden/file or carries sensitive autocomplete hints. */
  isSensitiveField: boolean;
  /** True when the control's value was intentionally NOT read. */
  valueExcluded: boolean;
  disabled: boolean;
  href?: string;
  boundingBox: BoundingBox;
}

export interface ExtractionStats {
  headingCount: number;
  interactiveCount: number;
  textLength: number;
  excludedSensitiveFieldCount: number;
  excludedElementCount: number;
}

export interface RawObservation {
  /** Ephemeral document token generated per scan/document lifecycle (in-memory only). */
  documentId: string;
  /** Tab ID populated by the extension messaging layer when available. */
  tabId?: number;
  title: string;
  url: string;
  visibleText: string;
  headings: PageHeading[];
  elements: RawInteractiveElement[];
  capturedAt: string;
  truncated: boolean;
  truncationReasons: string[];
  stats: ExtractionStats;
}

export type PrivacyCategory =
  | 'email'
  | 'phone'
  | 'financial'
  | 'sensitive_field'
  | 'other';

export interface PrivacyDetection {
  category: PrivacyCategory | string;
  count: number;
  placeholderPrefix?: string;
  label?: string;
}

export interface SanitizedInteractiveElement {
  id: string;
  tag: string;
  type?: string;
  role?: string;
  label?: string;
  accessibleName?: string;
  text?: string;
  placeholder?: string;
  autocomplete?: string;
  sanitizedValue?: string;
  redacted?: boolean;
  isSensitiveField: boolean;
  disabled: boolean;
  href?: string;
  boundingBox: BoundingBox;
}

export interface SanitizedObservation {
  observationId: string;
  documentId: string;
  tabId?: number;
  title: string;
  url: string;
  sanitizedText: string;
  headings: PageHeading[];
  elements: SanitizedInteractiveElement[];
  capturedAt: string;
  verifiedAt: string;
  truncated: boolean;
  truncationReasons: string[];
  /** Intentionally unavailable until Member 2 implements local screenshot redaction. */
  sanitizedScreenshot?: never;
}

export type PrivacyResult =
  | {
      status: 'sanitized';
      observation: SanitizedObservation;
      detections: PrivacyDetection[];
      gatewayVerified: boolean;
      engineVersion?: string;
    }
  | {
      status: 'blocked';
      reason: string;
      blockedCategories: string[];
      detections: PrivacyDetection[];
    }
  | {
      status: 'integration_pending';
      reason: string;
    };

export type AgentAction =
  | {
      type: 'click';
      elementId: string;
    }
  | {
      type: 'scroll';
      direction: 'up' | 'down';
    }
  | {
      type: 'navigate';
      url: string;
    };

export interface AgentResponse {
  message: string;
  proposedAction?: AgentAction;
  actionExplanation?: string;
  modelLabel?: string;
  requestId?: string;
}

export type PrivacyEngineMode = 'connected' | 'pending';

export type WorkflowState =
  | 'idle'
  | 'scanning'
  | 'extraction_complete'
  | 'integration_pending'
  | 'sanitising'
  | 'sanitised'
  | 'blocked'
  | 'error'
  | 'ai_processing'
  | 'action_proposed'
  | 'action_completed';

export interface PrivacyEngineFunctions {
  sanitizeObservation: (rawObservation: RawObservation) => Promise<PrivacyResult>;
  sendSanitizedToAgent: (
    task: string,
    observation: SanitizedObservation,
  ) => Promise<AgentResponse>;
}

export interface PrivacyEngineAdapter extends PrivacyEngineFunctions {
  readonly mode: PrivacyEngineMode;
  readonly statusMessage: string;
}

export interface VisualPerceptionBoundaryStatus {
  readonly enabled: false;
  readonly mode: 'disabled_pending_privacy_engine';
  readonly reason: string;
}

export interface ActiveTabInfo {
  tabId: number;
  title: string;
  url?: string;
  origin?: string;
  restricted: boolean;
  restrictionReason?: string;
}

export interface ElementValidationSnapshot {
  elementId: string;
  documentId: string;
  tag: string;
  role?: string;
  label?: string;
  text?: string;
  href?: string;
  isHighImpact: boolean;
  highImpactReason?: string;
  valid: boolean;
  rejectionReason?: string;
}

export interface ActionExecutionResult {
  ok: boolean;
  action: AgentAction;
  summary: string;
  error?: string;
  code?:
    | 'STALE_DOCUMENT'
    | 'WRONG_TAB'
    | 'ELEMENT_NOT_FOUND'
    | 'ELEMENT_HIDDEN'
    | 'ELEMENT_DISABLED'
    | 'ELEMENT_CHANGED'
    | 'ELEMENT_NOT_ALLOWED'
    | 'HIGH_IMPACT_BLOCKED'
    | 'UNSAFE_URL'
    | 'EXECUTION_FAILED';
}

export type ActivityEventType =
  | 'scan_started'
  | 'scan_completed'
  | 'scan_truncated'
  | 'scan_failed'
  | 'privacy_pending'
  | 'privacy_sanitized'
  | 'privacy_blocked'
  | 'detections_found'
  | 'agent_request_sent'
  | 'agent_response_received'
  | 'agent_error'
  | 'action_proposed'
  | 'action_approved'
  | 'action_rejected'
  | 'action_executed'
  | 'action_blocked';

/**
 * Strictly safe metadata entry for the Activity Log.
 * Never store raw page text, form values, passwords, or detected PII values here.
 */
export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  type: ActivityEventType;
  code?: string;
  summary: string;
  detail?: string;
}
