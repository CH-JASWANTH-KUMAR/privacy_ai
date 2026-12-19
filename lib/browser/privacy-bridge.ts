import type {
  AgentResponse,
  PrivacyEngineAdapter,
  PrivacyEngineFunctions,
  PrivacyEngineMode,
  PrivacyResult,
  RawObservation,
  SanitizedObservation,
  VisualPerceptionBoundaryStatus,
} from './contracts';

/**
 * Browser-side integration boundary for Member 2's privacy & AI engine (`lib/privacy/**`).
 *
 * Security invariants:
 * - Never implements a fake privacy engine or fake detection counts.
 * - Never provides a raw-data fallback when the privacy engine is pending or blocked.
 * - Never logs, persists, or transmits `RawObservation` directly.
 * - Blocks AI task dispatch unless `PrivacyResult.status === 'sanitized'`
 *   AND `gatewayVerified === true`.
 */

export class PrivacyIntegrationError extends Error {
  readonly code: 'INTEGRATION_PENDING' | 'PRIVACY_BLOCKED' | 'UNVERIFIED_OBSERVATION';

  constructor(
    code: 'INTEGRATION_PENDING' | 'PRIVACY_BLOCKED' | 'UNVERIFIED_OBSERVATION',
    message: string,
  ) {
    super(message);
    this.name = 'PrivacyIntegrationError';
    this.code = code;
  }
}

export const VISUAL_PERCEPTION_BOUNDARY: VisualPerceptionBoundaryStatus = {
  enabled: false,
  mode: 'disabled_pending_privacy_engine',
  reason:
    'Screenshot capture and transmission are disabled until local face detection and screenshot redaction are implemented and verified in lib/privacy/**.',
};

const pendingPrivacyEngineAdapter: PrivacyEngineAdapter = {
  mode: 'pending',
  statusMessage:
    'Privacy engine integration pending (lib/privacy/** not yet connected). Raw observations stay strictly in memory and are never transmitted.',
  async sanitizeObservation(_rawObservation: RawObservation): Promise<PrivacyResult> {
    return {
      status: 'integration_pending',
      reason:
        'Privacy engine (lib/privacy/**) is not yet connected. Local extraction completed, raw observation was not sent externally, and AI chat remains locked.',
    };
  },
  async sendSanitizedToAgent(
    _task: string,
    _observation: SanitizedObservation,
  ): Promise<AgentResponse> {
    throw new PrivacyIntegrationError(
      'INTEGRATION_PENDING',
      'Cannot send AI requests before the privacy engine is integrated and verifies sanitisation.',
    );
  },
};

let activeAdapter: PrivacyEngineAdapter = pendingPrivacyEngineAdapter;

/**
 * Wraps Member 2's exact agreed functions into a browser-bridge adapter:
 *
 * ```ts
 * import { sanitizeObservation, sendSanitizedToAgent } from '../privacy';
 * import { createPrivacyEngineAdapter, setPrivacyEngineAdapter } from './privacy-bridge';
 *
 * setPrivacyEngineAdapter(
 *   createPrivacyEngineAdapter({ sanitizeObservation, sendSanitizedToAgent }),
 * );
 * ```
 */
export function createPrivacyEngineAdapter(
  engine: PrivacyEngineFunctions,
  statusMessage = 'Privacy engine connected (local sanitisation + verification gateway).',
): PrivacyEngineAdapter {
  return {
    mode: 'connected',
    statusMessage,
    sanitizeObservation: engine.sanitizeObservation,
    sendSanitizedToAgent: engine.sendSanitizedToAgent,
  };
}

export function setPrivacyEngineAdapter(adapter: PrivacyEngineAdapter): void {
  activeAdapter = adapter;
}

export function resetPrivacyEngineAdapter(): void {
  activeAdapter = pendingPrivacyEngineAdapter;
}

export function getPrivacyEngineStatus(): {
  mode: PrivacyEngineMode;
  statusMessage: string;
} {
  return {
    mode: activeAdapter.mode,
    statusMessage: activeAdapter.statusMessage,
  };
}

/**
 * Passes the in-memory `RawObservation` to the connected privacy engine.
 * Never logs or persists the raw observation on success, block, or error.
 */
export async function sanitizePageObservation(
  rawObservation: RawObservation,
): Promise<PrivacyResult> {
  try {
    return await activeAdapter.sanitizeObservation(rawObservation);
  } catch {
    return {
      status: 'blocked',
      reason:
        'Privacy engine failed while sanitising the observation. Request blocked fail-closed.',
      blockedCategories: ['engine_error'],
      detections: [],
    };
  }
}

/**
 * Sends a user task to the approved AI integration ONLY after the privacy engine
 * returned `status: 'sanitized'` and `gatewayVerified: true`.
 */
export async function sendSanitizedTask(
  task: string,
  privacyResult: PrivacyResult,
): Promise<AgentResponse> {
  const trimmedTask = task.trim();
  if (!trimmedTask) {
    throw new Error('Enter a task before submitting.');
  }

  if (activeAdapter.mode !== 'connected') {
    throw new PrivacyIntegrationError(
      'INTEGRATION_PENDING',
      'AI chat is unavailable until the privacy engine (lib/privacy/**) is connected.',
    );
  }

  if (privacyResult.status === 'integration_pending') {
    throw new PrivacyIntegrationError(
      'INTEGRATION_PENDING',
      privacyResult.reason,
    );
  }

  if (privacyResult.status === 'blocked') {
    throw new PrivacyIntegrationError(
      'PRIVACY_BLOCKED',
      `Request blocked by privacy gateway: ${privacyResult.reason}`,
    );
  }

  if (!privacyResult.gatewayVerified || !privacyResult.observation) {
    throw new PrivacyIntegrationError(
      'UNVERIFIED_OBSERVATION',
      'Observation has not passed outbound privacy gateway verification.',
    );
  }

  return await activeAdapter.sendSanitizedToAgent(
    trimmedTask,
    privacyResult.observation,
  );
}

/**
 * Placeholder boundary for CH-23 visual perception.
 * Strictly blocks raw screenshot capture/transmission until local redaction exists.
 */
export async function captureScreenshotForPrivacyPipeline(): Promise<{
  ok: false;
  status: VisualPerceptionBoundaryStatus;
}> {
  return {
    ok: false,
    status: VISUAL_PERCEPTION_BOUNDARY,
  };
}
