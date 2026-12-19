/**
 * Browser-layer contract entrypoint.
 *
 * Re-exports all canonical shared contracts from `../../shared/contracts`
 * without duplicating definitions. Keeps browser-UI-only extensions local.
 */
import type { ActivityLogEntry as SharedActivityLogEntry } from '../../shared/contracts';

export type {
  BoundingBox,
  PageHeading,
  RawInteractiveElement,
  ExtractionStats,
  RawObservation,
  PrivacyCategory,
  PrivacyDetection,
  SanitizedInteractiveElement,
  SanitizedObservation,
  PrivacyResult,
  AgentAction,
  AgentResponse,
  PrivacyEngineMode,
  PrivacyEngineFunctions,
  PrivacyEngineAdapter,
  VisualPerceptionBoundaryStatus,
  ActiveTabInfo,
  ElementValidationSnapshot,
  ActionExecutionResult,
  ActivityEventType,
} from '../../shared/contracts';

/** Browser side-panel workflow state union (UI-local). */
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

/**
 * Browser Activity Log entry extending the canonical shared type with an
 * optional structured error/event code.
 */
export interface ActivityLogEntry extends SharedActivityLogEntry {
  code?: string;
}
