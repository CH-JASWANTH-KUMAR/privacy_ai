import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SanitizedObservation } from '../../shared/contracts';
import {
  configureEgressClient,
  PrivacyGatewayError,
  resetEgressClientConfig,
  sendSanitizedToAgent,
} from '../../lib/privacy/egress-client';
import { verifyOutgoingPayload } from '../../lib/privacy/privacy-guard';

function makeSafeObservation(
  overrides: Partial<SanitizedObservation> = {},
): SanitizedObservation {
  return {
    observationId: 'obs_safe_01',
    documentId: 'doc_safe_01',
    tabId: 1,
    title: 'Account Summary',
    url: 'https://example.com/account',
    sanitizedText: 'Signed in as [EMAIL_1]. Balance overview is ready.',
    headings: [{ level: 1, text: 'Account Summary' }],
    elements: [
      {
        id: 'element_01',
        tag: 'button',
        text: 'View Statements',
        isSensitiveField: false,
        disabled: false,
        boundingBox: { x: 10, y: 10, width: 140, height: 36 },
      },
    ],
    capturedAt: '2026-12-19T06:00:00.000Z',
    verifiedAt: '2026-12-19T06:00:01.000Z',
    truncated: false,
    truncationReasons: [],
    ...overrides,
  };
}

describe('outbound privacy gateway & egress client', () => {
  afterEach(() => {
    resetEgressClientConfig();
  });

  it('allows clean SanitizedObservation payloads and returns validated AgentResponse', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        message: 'This page shows the account summary for [EMAIL_1].',
        proposedAction: { type: 'click', elementId: 'element_01' },
        actionExplanation: 'Open account statements.',
      }),
    });

    configureEgressClient({
      endpointUrl: 'http://localhost:8787/api/agent',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const response = await sendSanitizedToAgent(
      'Summarize this page',
      makeSafeObservation(),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(response.message).toContain('[EMAIL_1]');
    expect(response.proposedAction).toEqual({ type: 'click', elementId: 'element_01' });
  });

  it('blocks outgoing payload containing seeded canary values before fetch', async () => {
    const fetchMock = vi.fn();
    configureEgressClient({ fetchImpl: fetchMock as unknown as typeof fetch });

    const obsWithCanary = makeSafeObservation({
      sanitizedText: 'Internal ref CANARY-SECRET-7788 in page text.',
    });

    const check = verifyOutgoingPayload(obsWithCanary, 'Summarize page', {
      knownRawValues: ['CANARY-SECRET-7788'],
    });
    expect(check.allowed).toBe(false);
    expect(check.blockedCategories).toContain('canary_leak');

    await expect(
      sendSanitizedToAgent('Summarize page', obsWithCanary, ['CANARY-SECRET-7788']),
    ).rejects.toBeInstanceOf(PrivacyGatewayError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks residual PII remaining in observation text or URL', async () => {
    const fetchMock = vi.fn();
    configureEgressClient({ fetchImpl: fetchMock as unknown as typeof fetch });

    const leaked = makeSafeObservation({
      sanitizedText: 'Oops leaked john@example.com in text.',
    });

    await expect(sendSanitizedToAgent('Summarize', leaked)).rejects.toThrow(/verified/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('blocks user task text containing obvious PII or inline secrets', async () => {
    const fetchMock = vi.fn();
    configureEgressClient({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(
      sendSanitizedToAgent('Send this to alice@example.com', makeSafeObservation()),
    ).rejects.toBeInstanceOf(PrivacyGatewayError);

    await expect(
      sendSanitizedToAgent('Use password: mySecretPassword123', makeSafeObservation()),
    ).rejects.toBeInstanceOf(PrivacyGatewayError);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects RawObservation fields and malformed structures', () => {
    const rawLike = {
      ...makeSafeObservation(),
      visibleText: 'Raw visible text must never pass gateway',
    };
    const res = verifyOutgoingPayload(rawLike, 'Summarize');
    expect(res.allowed).toBe(false);
    expect(res.blockedCategories).toContain('malformed_payload');

    const withScreenshot = {
      ...makeSafeObservation(),
      sanitizedScreenshot: 'data:image/png;base64,abc',
    };
    expect(verifyOutgoingPayload(withScreenshot, 'Summarize').allowed).toBe(false);
  });

  it('rejects unsafe/unsupported AI backend actions (no arbitrary JS)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        message: 'Running script',
        proposedAction: { type: 'execute_js', code: 'alert(1)' },
      }),
    });

    configureEgressClient({ fetchImpl: fetchMock as unknown as typeof fetch });

    await expect(
      sendSanitizedToAgent('Summarize this page', makeSafeObservation()),
    ).rejects.toThrow(/proposedAction/i);
  });
});
