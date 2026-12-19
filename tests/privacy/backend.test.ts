import { describe, expect, it } from 'vitest';
import type { SanitizedObservation } from '../../shared/contracts';
import { createAgentServer } from '../../server/index';
import { handleAgentRequest } from '../../server/routes/agent';
import {
  createEnvAiProvider,
  type AiProvider,
} from '../../server/services/ai-provider';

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

  it('accepts a valid sanitised request over HTTP and validates CORS', async () => {
    const provider = makeFakeProvider(async (_task, obs, requestId) => ({
      message: `Summary for ${obs.title}: ready.`,
      proposedAction: { type: 'click', elementId: 'element_01' },
      actionExplanation: 'Continue reviewing settings.',
      modelLabel: 'test-model',
      requestId,
    }));

    const server = createAgentServer({
      aiProvider: provider,
      allowedOrigins: ['chrome-extension://abcdefghijklmnop'],
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const healthRes = await fetch(`http://127.0.0.1:${port}/health`);
      expect(healthRes.status).toBe(200);
      const healthBody = (await healthRes.json()) as { status: string; aiConfigured: boolean };
      expect(healthBody.status).toBe('ok');
      expect(healthBody.aiConfigured).toBe(true);

      const agentRes = await fetch(`http://127.0.0.1:${port}/api/agent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'chrome-extension://abcdefghijklmnop',
        },
        body: JSON.stringify({
          task: 'Summarize and suggest next action',
          observation: validObservation,
        }),
      });
      expect(agentRes.status).toBe(200);
      expect(agentRes.headers.get('access-control-allow-origin')).toBe(
        'chrome-extension://abcdefghijklmnop',
      );
      const body = (await agentRes.json()) as { message: string; proposedAction?: { type: string } };
      expect(body.message).toContain('Dashboard');
      expect(body.proposedAction?.type).toBe('click');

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
