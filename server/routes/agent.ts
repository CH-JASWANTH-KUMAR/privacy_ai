import { randomUUID } from 'node:crypto';
import { verifyOutgoingPayload } from '../../lib/privacy/privacy-guard.ts';
import { AgentRequestSchema, AgentResponseSchema } from '../schemas/agent-schema.ts';
import {
  AiConfigurationError,
  AiProviderError,
  type AiProvider,
} from '../services/ai-provider.ts';

export interface RouteResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Handles `POST /api/agent` requests.
 *
 * Defense-in-depth validation pipeline:
 * 1. Strict Zod schema check (`AgentRequestSchema`) — rejects RawObservation fields
 *    and unredacted screenshots.
 * 2. Server-side privacy guard (`verifyOutgoingPayload`) — rejects residual PII
 *    in the observation or user task.
 * 3. Configured AI provider call — fails with 503 if no API key is configured.
 * 4. Strict Zod response validation (`AgentResponseSchema`) — rejects invalid or
 *    unsupported actions (only click | scroll | navigate allowed).
 * 5. Action target safety check — for `click`, ensures target `elementId` exists
 *    in the sanitised observation and is not disabled.
 */
export async function handleAgentRequest(
  rawBody: unknown,
  aiProvider: AiProvider,
): Promise<RouteResult> {
  const requestId = `req_${randomUUID()}`;

  // 1. Validate request schema strictly.
  const parsed = AgentRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid request payload. Only task and SanitizedObservation are accepted.',
        requestId,
      },
    };
  }

  const { task, observation } = parsed.data;

  // 2. Server-side privacy verification (defense in depth).
  const privacyCheck = verifyOutgoingPayload(observation, task);
  if (!privacyCheck.allowed) {
    return {
      status: 422,
      body: {
        error: 'Request rejected by server-side privacy validation.',
        blockedCategories: privacyCheck.blockedCategories,
        requestId,
      },
    };
  }

  // 3. Generate AI response via configured provider.
  try {
    const response = await aiProvider.generateResponse(task, observation, requestId);

    // 4. Re-validate structured response against AgentResponseSchema.
    const validatedResponse = AgentResponseSchema.safeParse(response);
    if (!validatedResponse.success) {
      return {
        status: 502,
        body: {
          error: 'AI provider returned a response that failed schema validation.',
          requestId,
        },
      };
    }

    const finalPayload = validatedResponse.data;

    // 5. Ensure click actions reference an existing, enabled element in the observation.
    if (finalPayload.proposedAction?.type === 'click') {
      const targetId = finalPayload.proposedAction.elementId;
      const match = observation.elements.find((el) => el.id === targetId);
      if (!match || match.disabled) {
        return {
          status: 502,
          body: {
            error: 'AI provider proposed a click action targeting an invalid or disabled element.',
            requestId,
          },
        };
      }
    }

    return {
      status: 200,
      body: {
        ...finalPayload,
        requestId,
      },
    };
  } catch (err) {
    if (err instanceof AiConfigurationError) {
      return {
        status: 503,
        body: {
          error: err.message,
          requestId,
        },
      };
    }

    if (err instanceof AiProviderError) {
      const status = err.code === 'PROVIDER_TIMEOUT' ? 504 : 502;
      return {
        status,
        body: {
          error: err.message,
          requestId,
        },
      };
    }

    return {
      status: 500,
      body: {
        error: 'Unexpected error while processing agent request.',
        requestId,
      },
    };
  }
}
