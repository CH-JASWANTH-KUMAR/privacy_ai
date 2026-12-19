import type {
  AgentAction,
  AgentResponse,
  SanitizedObservation,
} from '../../shared/contracts';
import {
  getCanaryValuesForDocument,
  isValidNavigationUrl,
  verifyOutgoingPayload,
} from './privacy-guard';

/**
 * Single approved outbound egress client for PrivyAgent.
 *
 * Security invariants:
 * - Every external AI request MUST pass through this module.
 * - Accepts `SanitizedObservation` only.
 * - Runs `verifyOutgoingPayload` (including locally registered canary values
 *   for `observation.documentId`) BEFORE any network call is attempted.
 * - Never falls back to raw observations or bypasses verification errors.
 * - Validates backend `AgentResponse` strictly (only click | scroll | navigate).
 * - Browser-compatible: uses standard `fetch`, zero Node.js-only imports.
 */

export const DEFAULT_AGENT_API_URL = 'http://127.0.0.1:8787/api/agent';

export class PrivacyGatewayError extends Error {
  readonly code: 'PRIVACY_BLOCKED' | 'BACKEND_ERROR' | 'INVALID_RESPONSE';
  readonly blockedCategories: string[];

  constructor(
    code: 'PRIVACY_BLOCKED' | 'BACKEND_ERROR' | 'INVALID_RESPONSE',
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
  endpointUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 25_000;

let activeEndpointUrl = DEFAULT_AGENT_API_URL;
let activeFetchImpl: typeof fetch | undefined;

export function configureEgressClient(config: Partial<EgressClientConfig>): void {
  if (config.endpointUrl !== undefined) {
    const trimmed = config.endpointUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      throw new PrivacyGatewayError(
        'BACKEND_ERROR',
        'Agent endpoint URL must use http:// or https:// protocol.',
      );
    }
    activeEndpointUrl = trimmed;
  }
  if (config.fetchImpl !== undefined) {
    activeFetchImpl = config.fetchImpl;
  }
}

export function resetEgressClientConfig(): void {
  activeEndpointUrl = DEFAULT_AGENT_API_URL;
  activeFetchImpl = undefined;
}

function isValidAgentAction(value: unknown): value is AgentAction {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (obj.type === 'click') {
    return typeof obj.elementId === 'string' && obj.elementId.trim().length > 0;
  }
  if (obj.type === 'scroll') {
    return obj.direction === 'up' || obj.direction === 'down';
  }
  if (obj.type === 'navigate') {
    return typeof obj.url === 'string' && isValidNavigationUrl(obj.url);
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
  if (typeof obj.message !== 'string' || obj.message.trim().length === 0) {
    throw new PrivacyGatewayError(
      'INVALID_RESPONSE',
      'AI backend response is missing a valid message.',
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
 * to the PrivyAgent AI backend.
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

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

  try {
    const response = await fetchFn(activeEndpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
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
      'Unable to reach the PrivyAgent AI backend.',
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
