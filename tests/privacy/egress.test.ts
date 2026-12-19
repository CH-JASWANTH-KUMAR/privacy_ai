import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SanitizedObservation } from '../../shared/contracts';
import {
  clearAllCanaryValues,
  clearCanaryValues,
  getCanaryValuesForDocument,
  isValidNavigationUrl,
  registerCanaryValues,
  verifyOutgoingPayload,
} from '../../lib/privacy/privacy-guard';
import {
  configureEgressClient,
  DEFAULT_AGENT_API_URL,
  PrivacyGatewayError,
  resetEgressClientConfig,
  sendSanitizedToAgent,
} from '../../lib/privacy/egress-client';
import { sanitizeObservation } from '../../lib/privacy/sanitize';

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
    clearAllCanaryValues();
  });

  it('defaults to loopback 127.0.0.1 backend URL', () => {
    expect(DEFAULT_AGENT_API_URL).toBe('http://127.0.0.1:8787/api/agent');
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
      endpointUrl: 'http://127.0.0.1:8787/api/agent',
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

  it('blocks outgoing requests automatically using locally registered document canaries (2-arg signature)', async () => {
    const fetchMock = vi.fn();
    configureEgressClient({ fetchImpl: fetchMock as unknown as typeof fetch });

    registerCanaryValues({
      documentId: 'doc_safe_01',
      values: ['SYNTH-CANARY-9944'],
    });
    expect(getCanaryValuesForDocument('doc_safe_01')).toContain('SYNTH-CANARY-9944');

    const leaked = makeSafeObservation({
      sanitizedText: 'Embedded secret SYNTH-CANARY-9944 in text.',
    });

    // Notice: only 2 arguments passed (matches PrivacyEngineFunctions exactly).
    await expect(sendSanitizedToAgent('Summarize page', leaked)).rejects.toBeInstanceOf(
      PrivacyGatewayError,
    );
    expect(fetchMock).not.toHaveBeenCalled();

    // Clearing removes the canary from memory.
    clearCanaryValues('doc_safe_01');
    expect(getCanaryValuesForDocument('doc_safe_01')).toHaveLength(0);
  });

  it('registers canaries during sanitizeObservation and never transmits them in fetch body', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: 'All safe.' }),
    });
    configureEgressClient({ fetchImpl: fetchMock as unknown as typeof fetch });

    const sanitized = await sanitizeObservation({
      documentId: 'doc_bridge_01',
      tabId: 2,
      title: 'Test',
      url: 'https://example.com',
      visibleText: 'Contact hidden.canary@example.com',
      headings: [],
      elements: [],
      capturedAt: '2026-12-19T06:00:00.000Z',
      truncated: false,
      truncationReasons: [],
      stats: {
        headingCount: 0,
        interactiveCount: 0,
        textLength: 33,
        excludedSensitiveFieldCount: 0,
        excludedElementCount: 0,
      },
    });
    expect(sanitized.status).toBe('sanitized');
    if (sanitized.status !== 'sanitized') return;

    expect(getCanaryValuesForDocument('doc_bridge_01')).toContain('hidden.canary@example.com');

    await sendSanitizedToAgent('Summarize', sanitized.observation);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sentBody = String(fetchMock.mock.calls[0]?.[1]?.body ?? '');
    expect(sentBody).not.toContain('hidden.canary@example.com');
  });

  it('validates navigation URLs strictly (scheme, credentials, control chars, length)', () => {
    expect(isValidNavigationUrl('https://example.com/docs')).toBe(true);
    expect(isValidNavigationUrl('http://127.0.0.1:8080/page')).toBe(true);
    expect(isValidNavigationUrl('javascript:alert(1)')).toBe(false);
    expect(isValidNavigationUrl('data:text/html,hi')).toBe(false);
    expect(isValidNavigationUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isValidNavigationUrl('blob:https://example.com/123')).toBe(false);
    expect(isValidNavigationUrl('file:///etc/passwd')).toBe(false);
    expect(isValidNavigationUrl('https://user:pass@example.com')).toBe(false);
    expect(isValidNavigationUrl('https://example.com/a\nb')).toBe(false);
    expect(isValidNavigationUrl(`https://example.com/${'a'.repeat(2100)}`)).toBe(false);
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
