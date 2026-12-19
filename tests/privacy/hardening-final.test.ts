import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SanitizedObservation } from '../../shared/contracts';
import {
  CANARY_TTL_MS,
  clearAllCanaryValues,
  clearCanaryValues,
  configureEgressClient,
  getCanaryStoreSize,
  getCanaryValuesForDocument,
  MAX_CANARY_DOCUMENTS,
  PrivacyGatewayError,
  registerCanaryValues,
  resetEgressClientConfig,
  sendSanitizedToAgent,
  setEgressAuthToken,
  validateSanitizedObservationStructure,
  verifyOutgoingPayload,
} from '../../lib/privacy/index.ts';
import { createAgentServer } from '../../server/index.ts';

function makeValidObservation(overrides?: Partial<SanitizedObservation>): SanitizedObservation {
  return {
    observationId: 'obs_final_1',
    documentId: 'doc_final_1',
    tabId: 1,
    title: 'Account Summary',
    url: 'https://example.com/account',
    sanitizedText: 'Welcome back. Contact: [EMAIL_1]',
    headings: [{ level: 1, text: 'Account Summary' }],
    elements: [
      {
        id: 'element_01',
        tag: 'button',
        text: 'Save Draft',
        isSensitiveField: false,
        disabled: false,
        boundingBox: { x: 10, y: 20, width: 100, height: 32 },
      },
    ],
    capturedAt: '2026-12-19T06:00:00.000Z',
    verifiedAt: '2026-12-19T06:00:01.000Z',
    truncated: false,
    truncationReasons: [],
    ...overrides,
  };
}

describe('finalization security & lifecycle hardening', () => {
  afterEach(() => {
    vi.useRealTimers();
    clearAllCanaryValues();
    resetEgressClientConfig();
  });

  it('evicts canary buckets after TTL and caps total documents', () => {
    vi.useFakeTimers();
    const base = new Date('2026-12-19T07:00:00.000Z');
    vi.setSystemTime(base);

    registerCanaryValues({ documentId: 'doc_exp', values: ['CANARY_EXP_1234'] });
    expect(getCanaryValuesForDocument('doc_exp')).toEqual(['CANARY_EXP_1234']);

    vi.setSystemTime(new Date(base.getTime() + CANARY_TTL_MS + 1000));
    expect(getCanaryValuesForDocument('doc_exp')).toEqual([]);
    expect(getCanaryStoreSize()).toBe(0);

    for (let i = 0; i < MAX_CANARY_DOCUMENTS + 10; i += 1) {
      registerCanaryValues({ documentId: `doc_${i}`, values: [`VAL_${i}_CANARY`] });
    }
    expect(getCanaryStoreSize()).toBeLessThanOrEqual(MAX_CANARY_DOCUMENTS);
    clearCanaryValues(`doc_${MAX_CANARY_DOCUMENTS + 9}`);
  });

  it('rejects unexpected keys at every nested level of SanitizedObservation', () => {
    const withTopExtra = { ...makeValidObservation(), extraField: 'unexpected' };
    expect(validateSanitizedObservationStructure(withTopExtra).valid).toBe(false);

    const withHeadingExtra = makeValidObservation({
      headings: [{ level: 1, text: 'Ok', extra: 'no' } as never],
    });
    expect(validateSanitizedObservationStructure(withHeadingExtra).valid).toBe(false);

    const withBoxExtra = makeValidObservation({
      elements: [
        {
          ...makeValidObservation().elements[0]!,
          boundingBox: { x: 0, y: 0, width: 10, height: 10, z: 99 } as never,
        },
      ],
    });
    expect(validateSanitizedObservationStructure(withBoxExtra).valid).toBe(false);

    const withElementExtra = makeValidObservation({
      elements: [
        {
          ...makeValidObservation().elements[0]!,
          unexpectedProp: 'leak',
        } as never,
      ],
    });
    expect(validateSanitizedObservationStructure(withElementExtra).valid).toBe(false);
  });

  it('blocks circular objects and double-encoded PII in URLs with zero fetch calls', async () => {
    const fetchSpy = vi.fn();
    configureEgressClient({ fetchImpl: fetchSpy as unknown as typeof fetch });

    const circular = makeValidObservation() as unknown as Record<string, unknown>;
    circular.self = circular;
    const circularCheck = verifyOutgoingPayload(circular, 'Summarize');
    expect(circularCheck.allowed).toBe(false);

    // Double-encoded "user@example.invalid"
    const doubleEncodedEmail = encodeURIComponent(encodeURIComponent('user@example.invalid'));
    const encodedObs = makeValidObservation({
      url: `https://example.com/view?note=${doubleEncodedEmail}`,
    });
    await expect(sendSanitizedToAgent('Check link', encodedObs)).rejects.toBeInstanceOf(
      PrivacyGatewayError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('restricts egress client to loopback hosts by default and sends Bearer token header', async () => {
    expect(() =>
      configureEgressClient({ endpointUrl: 'https://evil.example/steal' }),
    ).toThrow(/loopback/i);

    let capturedAuth: string | null = null;
    let capturedBody = '';
    setEgressAuthToken('session-secret-token-xyz');
    configureEgressClient({
      endpointUrl: 'http://127.0.0.1:8787/api/agent',
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        capturedAuth = headers.get('Authorization');
        capturedBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            message: 'OK',
            modelLabel: 'mock',
            requestId: 'req_1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as unknown as typeof fetch,
    });

    const resp = await sendSanitizedToAgent('Summarize', makeValidObservation());
    expect(resp.message).toBe('OK');
    expect(capturedAuth).toBe('Bearer session-secret-token-xyz');
    expect(capturedBody).not.toContain('session-secret-token-xyz');
  });

  it('rejects unexpected keys in AgentResponse and AgentAction', async () => {
    configureEgressClient({
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            message: 'Hi',
            extraResponseField: 'nope',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as unknown as typeof fetch,
    });

    await expect(sendSanitizedToAgent('Hi', makeValidObservation())).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });

    configureEgressClient({
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            message: 'Click',
            proposedAction: { type: 'click', elementId: 'element_01', selector: '.bad' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as unknown as typeof fetch,
    });

    await expect(sendSanitizedToAgent('Click', makeValidObservation())).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('returns 503 when server auth token is missing and 403 for localhost CORS by default', async () => {
    const server = createAgentServer({
      authToken: '',
      aiProvider: {
        isConfigured: true,
        modelLabel: 'mock',
        async generateResponse() {
          return { message: 'never' };
        },
      },
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const noTokenRes = await fetch(`http://127.0.0.1:${port}/api/agent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: 'Hi', observation: makeValidObservation() }),
      });
      expect(noTokenRes.status).toBe(503);

      const localhostCorsRes = await fetch(`http://127.0.0.1:${port}/api/agent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'http://localhost:5173',
        },
        body: JSON.stringify({ task: 'Hi', observation: makeValidObservation() }),
      });
      expect(localhostCorsRes.status).toBe(403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
