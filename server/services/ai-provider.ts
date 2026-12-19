import type { AgentResponse, SanitizedObservation } from '../../shared/contracts';
import { AgentResponseSchema } from '../schemas/agent-schema';

/**
 * Configurable server-side AI provider for PrivyAgent.
 *
 * Security invariants:
 * - API keys live strictly in server environment variables.
 * - If no API key is configured, throws `AiConfigurationError` (HTTP 503).
 *   Never fabricates a fake AI response.
 * - Only receives `SanitizedObservation` and validated `task`.
 * - Forces structured JSON responses and validates strictly with `AgentResponseSchema`.
 */

export class AiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiConfigurationError';
  }
}

export class AiProviderError extends Error {
  readonly code: 'PROVIDER_ERROR' | 'INVALID_MODEL_OUTPUT';

  constructor(code: 'PROVIDER_ERROR' | 'INVALID_MODEL_OUTPUT', message: string) {
    super(message);
    this.name = 'AiProviderError';
    this.code = code;
  }
}

export interface AiProvider {
  readonly isConfigured: boolean;
  readonly modelLabel: string;
  generateResponse(
    task: string,
    observation: SanitizedObservation,
    requestId: string,
  ): Promise<AgentResponse>;
}

export interface AiProviderEnv {
  AI_PROVIDER?: string;
  GEMINI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  AI_MODEL?: string;
  AI_BASE_URL?: string;
}

const SYSTEM_PROMPT = [
  'You are PrivyAgent, a privacy-preserving browser assistant.',
  'You receive ONLY a locally sanitised webpage observation.',
  'Tokens like [EMAIL_1], [PHONE_1], [PAN_1], [AADHAAR_1], [CARD_1], [UPI_1], [IFSC_1], and [REDACTED_1] are intentional privacy placeholders. Never attempt to guess or reconstruct original values.',
  'Your job is to summarise the page, answer questions about visible sanitised context, or suggest ONE safe next browser action.',
  'Respond with ONLY a valid JSON object matching this exact structure (no markdown fences, no extra keys):',
  '{',
  '  "message": "Clear, concise answer or summary",',
  '  "proposedAction": { "type": "click", "elementId": "element_01" } | { "type": "scroll", "direction": "up" | "down" } | { "type": "navigate", "url": "https://..." } (optional),',
  '  "actionExplanation": "Brief reason for the suggested action" (optional)',
  '}',
  'Rules:',
  '- Supported action types ONLY: "click", "scroll", "navigate".',
  '- Never return JavaScript, HTML, or executable code.',
  '- For "click", only use an elementId present in the provided observation elements where disabled is false.',
  '- For "navigate", only use an http:// or https:// URL.',
  '- If no browser action is needed, omit "proposedAction".',
].join('\n');

function buildUserPrompt(task: string, observation: SanitizedObservation): string {
  const compactElements = observation.elements.slice(0, 120).map((el) => ({
    id: el.id,
    tag: el.tag,
    ...(el.type ? { type: el.type } : {}),
    ...(el.role ? { role: el.role } : {}),
    ...(el.label ? { label: el.label } : {}),
    ...(el.accessibleName ? { accessibleName: el.accessibleName } : {}),
    ...(el.text ? { text: el.text } : {}),
    ...(el.sanitizedValue ? { sanitizedValue: el.sanitizedValue } : {}),
    ...(el.href ? { href: el.href } : {}),
    isSensitiveField: el.isSensitiveField,
    disabled: el.disabled,
  }));

  const payload = {
    title: observation.title,
    url: observation.url,
    sanitizedText: observation.sanitizedText,
    headings: observation.headings,
    elements: compactElements,
    truncated: observation.truncated,
  };

  return `USER TASK:\n${task}\n\nSANITISED PAGE OBSERVATION (JSON):\n${JSON.stringify(payload)}`;
}

function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const jsonCandidate = fencedMatch?.[1]?.trim() ?? trimmed;

  try {
    return JSON.parse(jsonCandidate);
  } catch {
    throw new AiProviderError(
      'INVALID_MODEL_OUTPUT',
      'Model did not return valid JSON matching the AgentResponse schema.',
    );
  }
}

function validateModelJson(
  parsed: unknown,
  modelLabel: string,
  requestId: string,
): AgentResponse {
  const result = AgentResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new AiProviderError(
      'INVALID_MODEL_OUTPUT',
      'Model output failed AgentResponse schema validation.',
    );
  }

  return {
    ...result.data,
    modelLabel: result.data.modelLabel ?? modelLabel,
    requestId,
  };
}

export function createEnvAiProvider(
  env: AiProviderEnv = process.env,
  fetchImpl: typeof fetch = globalThis.fetch,
): AiProvider {
  const explicitProvider = env.AI_PROVIDER?.trim().toLowerCase();
  const geminiKey = env.GEMINI_API_KEY?.trim();
  const openaiKey = env.OPENAI_API_KEY?.trim();

  const providerName =
    explicitProvider || (geminiKey ? 'gemini' : openaiKey ? 'openai' : 'unconfigured');

  if (providerName === 'gemini' && geminiKey) {
    const model = env.AI_MODEL?.trim() || 'gemini-2.0-flash';
    return {
      isConfigured: true,
      modelLabel: model,
      async generateResponse(task, observation, requestId) {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: SYSTEM_PROMPT }],
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: buildUserPrompt(task, observation) }],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature: 0.2,
            },
          }),
        });

        if (!response.ok) {
          throw new AiProviderError(
            'PROVIDER_ERROR',
            `Gemini API request failed with HTTP ${response.status}.`,
          );
        }

        const data = (await response.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };
        const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (typeof rawText !== 'string' || rawText.trim().length === 0) {
          throw new AiProviderError(
            'INVALID_MODEL_OUTPUT',
            'Gemini API returned an empty response.',
          );
        }

        const parsed = extractJsonObject(rawText);
        return validateModelJson(parsed, model, requestId);
      },
    };
  }

  if (providerName === 'openai' && openaiKey) {
    const model = env.AI_MODEL?.trim() || 'gpt-4o-mini';
    const baseUrl = (env.AI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    return {
      isConfigured: true,
      modelLabel: model,
      async generateResponse(task, observation, requestId) {
        const endpoint = `${baseUrl}/chat/completions`;
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openaiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: buildUserPrompt(task, observation) },
            ],
          }),
        });

        if (!response.ok) {
          throw new AiProviderError(
            'PROVIDER_ERROR',
            `AI provider request failed with HTTP ${response.status}.`,
          );
        }

        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawText = data.choices?.[0]?.message?.content;
        if (typeof rawText !== 'string' || rawText.trim().length === 0) {
          throw new AiProviderError(
            'INVALID_MODEL_OUTPUT',
            'AI provider returned an empty response.',
          );
        }

        const parsed = extractJsonObject(rawText);
        return validateModelJson(parsed, model, requestId);
      },
    };
  }

  return {
    isConfigured: false,
    modelLabel: 'unconfigured',
    async generateResponse() {
      throw new AiConfigurationError(
        'AI provider API key is not configured on the server. Set GEMINI_API_KEY or OPENAI_API_KEY.',
      );
    },
  };
}
