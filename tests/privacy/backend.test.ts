import { describe, expect, it } from 'vitest';
import type { SanitizedObservation } from '../../shared/contracts';
import { createAgentServer } from '../../server/index';
import { handleAgentRequest } from '../../server/routes/agent';
import {
  AiProviderError,
  createEnvAiProvider,
  type AiProvider,
} from '../../server/services/ai-provider';
import { AgentActionSchema } from '../../server/schemas/agent-schema';

const validObservation: SanitizedObservation = {
  observationId: 'obs_api_01',
  documentId: 'doc_api_01',
  tabId: 1,
  title: 'Dashboard',
  url: 'https://example.com/dashboard',
  sanitizedText: 'Welcome [EMAIL_1]. Click Continue to review settings.',
  headings: [{ level: 1, text: 'Dashboard' }],
  elements: [
    {
      id: 'element_01',
      tag: 'button',
      text: 'Continue',
      isSensitiveField: false,
      disabled: false,
      boundingBox: { x: 0, y: 0, width: 100, height: 32 },
    },
    {
      id: 'element_02',
      tag: 'button',
      text: 'Locked Action',
      isSensitiveField: false,
      disabled: true,
      boundingBox: { x: 0, y: 40, width: 100, height: 32 },
    },
  ],
  capturedAt: '2026-12-19T06:00:00.000Z',
  verifiedAt: '2026-12-19T06:00:01.000Z',
  truncated: false,
  truncationReasons: [],
};

function makeFakeProvider(
  generate: AiProvider['generateResponse'],
): AiProvider {
  return {
    isConfigured: true,
    modelLabel: 'test-model',
    generateResponse: generate,
  };
}

describe('AI backend (/api/agent)', () => {
  it('returns 503 configuration error when no API key is set (never fabricates response)', async () => {
    const provider = createEnvAiProvider({});
    expect(provider.isConfigured).toBe(false);

    const res = await handleAgentRequest(
      { task: 'Summarize page', observation: validObservation },
      provider,
    );
    expect(res.status).toBe(503);
    expect(String(res.body.error)).toMatch(/API key/i);
  });

  it('rejects RawObservation fields and screenshots with 400', async () => {
    const provider = makeFakeProvider(async () => ({ message: 'should not run' }));

    const rawRes = await handleAgentRequest(
      {
        task: 'Summarize',
        observation: {
          ...validObservation,
          visibleText: 'raw leak',
        },
      },
      provider,
    );
    expect(rawRes.status).toBe(400);

    const shotRes = await handleAgentRequest(
      {
        task: 'Summarize',
        observation: {
          ...validObservation,
          sanitizedScreenshot: 'data:image/png;base64,AAAA',
        },
      },
      provider,
    );
    expect(shotRes.status).toBe(400);
  });

  it('rejects unsanitised PII payloads server-side with 422', async () => {
    const provider = makeFakeProvider(async () => ({ message: 'should not run' }));

    const res = await handleAgentRequest(
      {
        task: 'Summarize page',
        observation: {
          ...validObservation,
          sanitizedText: 'Unsanitised phone 9876543210 leaked here.',
        },
      },
      provider,
    );
    expect(res.status).toBe(422);
    expect(res.body.blockedCategories).toContain('phone');
    expect(JSON.stringify(res.body)).not.toContain('9876543210');
  });

  it('rejects invalid AI responses and unsafe click targets with 502', async () => {
    const badActionProvider = makeFakeProvider(async () => ({
      message: 'Clicking unknown element',
      proposedAction: { type: 'click', elementId: 'element_999' },
    }));
    const badTargetRes = await handleAgentRequest(
      { task: 'Click next', observation: validObservation },
      badActionProvider,
    );
    expect(badTargetRes.status).toBe(502);

    const disabledProvider = makeFakeProvider(async () => ({
      message: 'Clicking disabled button',
      proposedAction: { type: 'click', elementId: 'element_02' },
    }));
    const disabledRes = await handleAgentRequest(
      { task: 'Click locked', observation: validObservation },
      disabledProvider,
    );
    expect(disabledRes.status).toBe(502);

    const jsActionProvider = makeFakeProvider(async () =>
      ({
        message: 'Executing JS',
        proposedAction: { type: 'eval', script: 'alert(1)' },
      }) as unknown as Awaited<ReturnType<AiProvider['generateResponse']>>,
    );
    const jsRes = await handleAgentRequest(
      { task: 'Do something', observation: validObservation },
      jsActionProvider,
    );
    expect(jsRes.status).toBe(502);
  });

  it('maps provider AbortController timeouts to 504 and never leaks API keys', async () => {
    const secretKey = 'AIzaSyntheticSecretKeyValue999';
    const slowFetch = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });

    const provider = createEnvAiProvider(
      {
        AI_PROVIDER: 'gemini',
        GEMINI_API_KEY: secretKey,
        AI_TIMEOUT_MS: '100',
      },
      slowFetch as unknown as typeof fetch,
    );

    const res = await handleAgentRequest(
      { task: 'Summarize', observation: validObservation },
      provider,
    );
    expect(res.status).toBe(504);
    expect(JSON.stringify(res.body)).not.toContain(secretKey);
    expect(String(res.body.error)).toMatch(/timed out/i);

    await expect(
      provider.generateResponse('Summarize', validObservation, 'req_t'),
    ).rejects.toBeInstanceOf(AiProviderError);
  });

  it('rejects unsafe navigation URLs in backend AgentActionSchema', () => {
    expect(
      AgentActionSchema.safeParse({ type: 'navigate', url: 'https://example.com/ok' }).success,
    ).toBe(true);
    expect(
      AgentActionSchema.safeParse({ type: 'navigate', url: 'javascript:alert(1)' }).success,
    ).toBe(false);
    expect(
      AgentActionSchema.safeParse({ type: 'navigate', url: 'https://user:pass@example.com' })
        .success,
    ).toBe(false);
    expect(
      AgentActionSchema.safeParse({ type: 'navigate', url: 'https://example.com/\r\ninject' })
        .success,
    ).toBe(false);
    expect(
      AgentActionSchema.safeParse({
        type: 'navigate',
        url: `https://example.com/${'x'.repeat(2100)}`,
      }).success,
    ).toBe(false);
  });

  it('accepts a valid sanitised request over HTTP and enforces strict extension-ID CORS', async () => {
    const provider = makeFakeProvider(async (_task, obs, requestId) => ({
      message: `Summary for ${obs.title}: ready.`,
      proposedAction: { type: 'click', elementId: 'element_01' },
      actionExplanation: 'Continue reviewing settings.',
      modelLabel: 'test-model',
      requestId,
    }));

    const allowedExtId = 'abcdefghijklmnopabcdefghijklmnop';
    const testAuthToken = 'synthetic-pairing-token-for-unit-test-only';
    const server = createAgentServer({
      aiProvider: provider,
      allowedExtensionIds: [allowedExtId],
      allowLocalhostOrigins: false,
      authToken: testAuthToken,
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
      expect(healthRes.status).toBe(200);
      const healthText = await healthRes.text();
      expect(healthText).not.toContain(testAuthToken);
      const healthBody = JSON.parse(healthText) as {
        status: string;
        aiConfigured: boolean;
        authConfigured: boolean;
      };
      expect(healthBody.status).toBe('ok');
      expect(healthBody.aiConfigured).toBe(true);
      expect(healthBody.authConfigured).toBe(true);

      const allowedOrigin = `chrome-extension://${allowedExtId}`;

      // Missing Bearer token MUST return 401.
      const unauthRes = await fetch(`http://127.0.0.1:${port}/api/agent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: allowedOrigin,
        },
        body: JSON.stringify({
          task: 'Summarize',
          observation: validObservation,
        }),
      });
      expect(unauthRes.status).toBe(401);

      // Non-POST method MUST return 405.
      const getAgentRes = await fetch(`http://127.0.0.1:${port}/api/agent`, {
        method: 'GET',
        headers: {
          Origin: allowedOrigin,
          Authorization: `Bearer ${testAuthToken}`,
        },
      });
      expect(getAgentRes.status).toBe(405);

      const agentRes = await fetch(`http://127.0.0.1:${port}/api/agent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: allowedOrigin,
          Authorization: `Bearer ${testAuthToken}`,
        },
        body: JSON.stringify({
          task: 'Summarize and suggest next action',
          observation: validObservation,
        }),
      });
      expect(agentRes.status).toBe(200);
      expect(agentRes.headers.get('access-control-allow-origin')).toBe(allowedOrigin);
      const body = (await agentRes.json()) as { message: string; proposedAction?: { type: string } };
      expect(body.message).toContain('Dashboard');
      expect(body.proposedAction?.type).toBe('click');

      // Unlisted chrome-extension:// ID MUST be rejected (no wildcard extension CORS).
      const unlistedExtRes = await fetch(`http://127.0.0.1:${port}/api/agent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'chrome-extension://pppppppppppppppppppppppppppppppp',
          Authorization: `Bearer ${testAuthToken}`,
        },
        body: JSON.stringify({
          task: 'Summarize',
          observation: validObservation,
        }),
      });
      expect(unlistedExtRes.status).toBe(403);

      const blockedOriginRes = await fetch(`http://127.0.0.1:${port}/api/agent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({
          task: 'Summarize',
          observation: validObservation,
        }),
      });
      expect(blockedOriginRes.status).toBe(403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
