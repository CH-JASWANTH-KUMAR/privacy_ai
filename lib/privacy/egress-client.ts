import type {
  AgentAction,
  AgentResponse,
  SanitizedObservation,
} from '../../shared/contracts';
import {
  getCanaryValuesForDocument,
  isValidNavigationUrl,
  verifyOutgoingPayload,
} from './privacy-guard.ts';

/**
 * Single approved outbound egress client for AgentKavach.
 *
 * Security invariants:
 * - Every external AI request MUST pass through this module.
 * - Accepts `SanitizedObservation` only.
 * - Runs `verifyOutgoingPayload` (strict nested allowlists + residual PII +
 *   locally registered canary values) BEFORE any network call is attempted.
 * - Defaults strictly to loopback backend `http://127.0.0.1:8787/api/agent`.
 * - Sends session pairing token via `Authorization: Bearer` header when set
 *   (kept strictly in memory; never logged or serialized into the body).
 * - Never falls back to raw observations or bypasses verification errors.
 * - Validates backend `AgentResponse` strictly with exact key allowlists.
 * - Browser-compatible: uses standard `fetch`, zero Node.js-only imports.
 */

export const DEFAULT_AGENT_API_URL = 'http://127.0.0.1:8787/api/agent';

const ALLOWED_RESPONSE_KEYS = new Set([
  'message',
  'proposedAction',
  'actionExplanation',
  'modelLabel',
  'requestId',
]);

const ALLOWED_CLICK_KEYS = new Set(['type', 'elementId']);
const ALLOWED_SCROLL_KEYS = new Set(['type', 'direction']);
const ALLOWED_NAVIGATE_KEYS = new Set(['type', 'url']);

export class PrivacyGatewayError extends Error {
  readonly code:
    | 'PRIVACY_BLOCKED'
    | 'AUTH_ERROR'
    | 'BACKEND_ERROR'
    | 'INVALID_RESPONSE';
  readonly blockedCategories: string[];

  constructor(
    code: 'PRIVACY_BLOCKED' | 'AUTH_ERROR' | 'BACKEND_ERROR' | 'INVALID_RESPONSE',
    message: string,
    blockedCategories: string[] = [],
  ) {
    super(message);
    this.name = 'PrivacyGatewayError';
    this.code = code;
    this.blockedCategories = blockedCategories;
  }
}

export interface EgressClientConfig {
  endpointUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Session-only pairing token sent in the Authorization header. */
  authToken?: string;
  /** Explicit escape hatch for tests or controlled non-loopback deployments. */
  allowNonLoopback?: boolean;
}

const DEFAULT_TIMEOUT_MS = 25_000;

let activeEndpointUrl = DEFAULT_AGENT_API_URL;
let activeFetchImpl: typeof fetch | undefined;
let activeTimeoutMs = DEFAULT_TIMEOUT_MS;
let activeAuthToken: string | undefined;

function hasOnlyKeys(obj: Record<string, unknown>, allowed: Set<string>): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false;
  }
  return true;
}

function isLoopbackUrl(url: URL): boolean {
  return (
    url.hostname === '127.0.0.1' ||
    url.hostname === 'localhost' ||
    url.hostname === '::1' ||
    url.hostname === '[::1]'
  );
}

export function configureEgressClient(config: Partial<EgressClientConfig>): void {
  if (config.endpointUrl !== undefined) {
    const trimmed = config.endpointUrl.trim();
    if (!isValidNavigationUrl(trimmed)) {
      throw new PrivacyGatewayError(
        'BACKEND_ERROR',
        'Agent endpoint URL must be a valid http:// or https:// URL without credentials.',
      );
    }
    const parsed = new URL(trimmed);
    if (!config.allowNonLoopback && !isLoopbackUrl(parsed)) {
      throw new PrivacyGatewayError(
        'BACKEND_ERROR',
        'Agent endpoint URL must point to a local loopback host (127.0.0.1 or localhost).',
      );
    }
    activeEndpointUrl = parsed.href;
  }
  if (config.fetchImpl !== undefined) {
    activeFetchImpl = config.fetchImpl;
  }
  if (
    config.timeoutMs !== undefined &&
    Number.isFinite(config.timeoutMs) &&
    config.timeoutMs >= 50 &&
    config.timeoutMs <= 120_000
  ) {
    activeTimeoutMs = Math.round(config.timeoutMs);
  }
  if (config.authToken !== undefined) {
    const trimmedToken = config.authToken.trim();
    activeAuthToken = trimmedToken.length > 0 ? trimmedToken : undefined;
  }
}

export function setEgressAuthToken(token: string | undefined): void {
  const trimmed = token?.trim();
  activeAuthToken = trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function hasEgressAuthToken(): boolean {
  return Boolean(activeAuthToken);
}

export function resetEgressClientConfig(): void {
  activeEndpointUrl = DEFAULT_AGENT_API_URL;
  activeFetchImpl = undefined;
  activeTimeoutMs = DEFAULT_TIMEOUT_MS;
  activeAuthToken = undefined;
}

function isValidAgentAction(value: unknown): value is AgentAction {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (obj.type === 'click') {
    return (
      hasOnlyKeys(obj, ALLOWED_CLICK_KEYS) &&
      typeof obj.elementId === 'string' &&
      obj.elementId.trim().length > 0
    );
  }
  if (obj.type === 'scroll') {
    return (
      hasOnlyKeys(obj, ALLOWED_SCROLL_KEYS) &&
      (obj.direction === 'up' || obj.direction === 'down')
    );
  }
  if (obj.type === 'navigate') {
    return (
      hasOnlyKeys(obj, ALLOWED_NAVIGATE_KEYS) &&
      typeof obj.url === 'string' &&
      isValidNavigationUrl(obj.url)
    );
  }
  return false;
}

function validateAgentResponse(payload: unknown): AgentResponse {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new PrivacyGatewayError(
      'INVALID_RESPONSE',
      'AI backend returned a malformed response payload.',
    );
  }

  const obj = payload as Record<string, unknown>;
  if (!hasOnlyKeys(obj, ALLOWED_RESPONSE_KEYS)) {
    throw new PrivacyGatewayError(
      'INVALID_RESPONSE',
      'AI backend response contained unexpected properties.',
    );
  }

  if (typeof obj.message !== 'string' || obj.message.trim().length === 0) {
    throw new PrivacyGatewayError(
      'INVALID_RESPONSE',
      'AI backend response is missing a valid message.',
    );
  }

  if (obj.actionExplanation !== undefined && typeof obj.actionExplanation !== 'string') {
    throw new PrivacyGatewayError(
      'INVALID_RESPONSE',
      'AI backend returned an invalid actionExplanation.',
    );
  }

  if (obj.modelLabel !== undefined && typeof obj.modelLabel !== 'string') {
    throw new PrivacyGatewayError(
      'INVALID_RESPONSE',
      'AI backend returned an invalid modelLabel.',
    );
  }

  if (obj.requestId !== undefined && typeof obj.requestId !== 'string') {
    throw new PrivacyGatewayError(
      'INVALID_RESPONSE',
      'AI backend returned an invalid requestId.',
    );
  }

  let proposedAction: AgentAction | undefined;
  if (obj.proposedAction !== undefined) {
    if (!isValidAgentAction(obj.proposedAction)) {
      throw new PrivacyGatewayError(
        'INVALID_RESPONSE',
        'AI backend returned an unsupported or unsafe proposedAction.',
      );
    }
    proposedAction = obj.proposedAction;
  }

  return {
    message: obj.message,
    ...(proposedAction ? { proposedAction } : {}),
    ...(typeof obj.actionExplanation === 'string'
      ? { actionExplanation: obj.actionExplanation }
      : {}),
    ...(typeof obj.modelLabel === 'string' ? { modelLabel: obj.modelLabel } : {}),
    ...(typeof obj.requestId === 'string' ? { requestId: obj.requestId } : {}),
  };
}

/**
 * Approved outbound gateway call.
 * Validates both `task` and `observation` locally before performing HTTP POST
 * to the AgentKavach AI backend. Never retries automatically.
 */
export async function sendSanitizedToAgent(
  task: string,
  observation: SanitizedObservation,
  knownRawValues?: readonly string[],
): Promise<AgentResponse> {
  const registeredCanaries =
    observation && typeof observation === 'object' && typeof observation.documentId === 'string'
      ? getCanaryValuesForDocument(observation.documentId)
      : [];
  const mergedCanaries = knownRawValues
    ? [...registeredCanaries, ...knownRawValues]
    : registeredCanaries;

  const verification = verifyOutgoingPayload(observation, task, {
    knownRawValues: mergedCanaries,
  });

  if (!verification.allowed) {
    throw new PrivacyGatewayError(
      'PRIVACY_BLOCKED',
      verification.reason ?? 'Sanitisation could not be verified',
      verification.blockedCategories,
    );
  }

  const fetchFn = activeFetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new PrivacyGatewayError(
      'BACKEND_ERROR',
      'No fetch implementation available for agent communication.',
    );
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (activeAuthToken) {
    headers.Authorization = `Bearer ${activeAuthToken}`;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), activeTimeoutMs);

  try {
    const response = await fetchFn(activeEndpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        task: task.trim(),
        observation,
      }),
      signal: controller.signal,
    });

    let responseBody: unknown;
    try {
      responseBody = await response.json();
    } catch {
      throw new PrivacyGatewayError(
        'INVALID_RESPONSE',
        `AI backend returned non-JSON response (HTTP ${response.status}).`,
      );
    }

    if (!response.ok) {
      const candidateErr =
        typeof responseBody === 'object' && responseBody !== null
          ? (responseBody as Record<string, unknown>).error
          : undefined;
      const errMsg =
        typeof candidateErr === 'string' && candidateErr.length > 0
          ? candidateErr
          : `AI backend request failed with HTTP ${response.status}.`;
      if (response.status === 401 || response.status === 403) {
        throw new PrivacyGatewayError('AUTH_ERROR', errMsg);
      }
      throw new PrivacyGatewayError('BACKEND_ERROR', errMsg);
    }

    return validateAgentResponse(responseBody);
  } catch (err) {
    if (err instanceof PrivacyGatewayError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new PrivacyGatewayError(
        'BACKEND_ERROR',
        'AI backend request timed out.',
      );
    }
    throw new PrivacyGatewayError(
      'BACKEND_ERROR',
      'Unable to reach the AgentKavach AI backend.',
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
