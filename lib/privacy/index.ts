/**
 * Public browser-compatible exports for AgentKavach's local privacy engine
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

export { sanitizeObservation, PRIVACY_ENGINE_VERSION } from './sanitize.ts';
export {
  sendSanitizedToAgent,
  configureEgressClient,
  setEgressAuthToken,
  hasEgressAuthToken,
  resetEgressClientConfig,
  PrivacyGatewayError,
  DEFAULT_AGENT_API_URL,
  type EgressClientConfig,
} from './egress-client.ts';
export {
  detectPiiInText,
  passesLuhnCheck,
  assessSensitiveFieldMetadata,
  PII_TYPE_META,
  type DetailedPiiType,
  type PiiMatch,
  type SensitiveFieldAssessment,
} from './detect-pii.ts';
export { RedactionSession, redactText } from './redact.ts';
export {
  verifyOutgoingPayload,
  verifyTaskText,
  validateSanitizedObservationStructure,
  isValidNavigationUrl,
  registerCanaryValues,
  getCanaryValuesForDocument,
  clearCanaryValues,
  clearAllCanaryValues,
  getCanaryStoreSize,
  CANARY_TTL_MS,
  MAX_CANARY_DOCUMENTS,
  MAX_CANARIES_PER_DOCUMENT,
  MAX_URL_LENGTH,
  type CanaryRegistration,
  type PrivacyGuardResult,
  type VerifyOptions,
} from './privacy-guard.ts';
