/**
 * Public browser-compatible exports for PrivyAgent's local privacy engine
 * and outbound security gateway.
 *
 * Integration with Member 1's `lib/browser/privacy-bridge.ts`:
 * ```ts
 * import { sanitizeObservation, sendSanitizedToAgent } from '../privacy';
 * import {
 *   createPrivacyEngineAdapter,
 *   setPrivacyEngineAdapter,
 * } from './privacy-bridge';
 *
 * setPrivacyEngineAdapter(
 *   createPrivacyEngineAdapter({ sanitizeObservation, sendSanitizedToAgent }),
 * );
 * ```
 */

export { sanitizeObservation, PRIVACY_ENGINE_VERSION } from './sanitize';
export {
  sendSanitizedToAgent,
  configureEgressClient,
  resetEgressClientConfig,
  PrivacyGatewayError,
  DEFAULT_AGENT_API_URL,
  type EgressClientConfig,
} from './egress-client';
export {
  detectPiiInText,
  passesLuhnCheck,
  assessSensitiveFieldMetadata,
  PII_TYPE_META,
  type DetailedPiiType,
  type PiiMatch,
  type SensitiveFieldAssessment,
} from './detect-pii';
export { RedactionSession, redactText } from './redact';
export {
  verifyOutgoingPayload,
  verifyTaskText,
  validateSanitizedObservationStructure,
  isValidNavigationUrl,
  registerCanaryValues,
  getCanaryValuesForDocument,
  clearCanaryValues,
  clearAllCanaryValues,
  MAX_URL_LENGTH,
  type CanaryRegistration,
  type PrivacyGuardResult,
  type VerifyOptions,
} from './privacy-guard';
