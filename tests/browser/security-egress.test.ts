import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RawObservation, SanitizedObservation } from '../../lib/browser/contracts';
import { extractPageObservation, invalidateElementRegistry } from '../../lib/browser/extract';
import {
  createPrivacyEngineAdapter,
  PrivacyIntegrationError,
  resetPrivacyEngineAdapter,
  sanitizePageObservation,
  sendSanitizedTask,
  setPrivacyEngineAdapter,
} from '../../lib/browser/privacy-bridge';

const sanitizedSample: SanitizedObservation = {
  observationId: 'obs_sec_1',
  documentId: 'doc_sec1',
  tabId: 12,
  title: 'Synthetic Checkout',
  url: 'https://example.com/checkout',
  sanitizedText: 'Email: [EMAIL_1]',
  headings: [{ level: 1, text: 'Checkout' }],
  elements: [],
  capturedAt: '2026-12-19T06:00:00.000Z',
  verifiedAt: '2026-12-19T06:00:01.000Z',
  truncated: false,
  truncationReasons: [],
};

describe('egress security guarantees', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetPrivacyEngineAdapter();
    invalidateElementRegistry();
    document.body.innerHTML = '';
  });

  it('performs zero outbound fetch calls during extraction and pending privacy check', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Unexpected outbound network request');
    });
    vi.stubGlobal('fetch', fetchSpy);

    document.body.innerHTML = `
      <h1>Synthetic Account</h1>
      <p>Email: synthetic.user@example.invalid</p>
      <input type="password" value="SHOULD_NOT_BE_READ" />
      <input type="hidden" value="HIDDEN_TOKEN_XYZ" />
    `;

    const raw = await extractPageObservation({ tabId: 12 });
    const serialized = JSON.stringify(raw);
    expect(serialized).not.toContain('SHOULD_NOT_BE_READ');
    expect(serialized).not.toContain('HIDDEN_TOKEN_XYZ');

    const privacyResult = await sanitizePageObservation(raw);
    expect(privacyResult.status).toBe('integration_pending');
    expect(fetchSpy).not.toHaveBeenCalled();

    await expect(sendSanitizedTask('Summarize page', privacyResult)).rejects.toBeInstanceOf(
      PrivacyIntegrationError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('blocks outbound AI dispatch for blocked, unverified, or failed privacy results without fallback', async () => {
    const sendSpy = vi.fn().mockResolvedValue({ message: 'unexpected' });
    setPrivacyEngineAdapter(
      createPrivacyEngineAdapter({
        sanitizeObservation: async () => {
          throw new Error('simulated engine crash');
        },
        sendSanitizedToAgent: sendSpy,
      }),
    );

    const raw: RawObservation = {
      documentId: 'doc_sec2',
      tabId: 12,
      title: 'Test',
      url: 'https://example.com',
      visibleText: 'Synthetic body',
      headings: [],
      elements: [],
      capturedAt: '2026-12-19T06:00:00.000Z',
      truncated: false,
      truncationReasons: [],
      stats: {
        headingCount: 0,
        interactiveCount: 0,
        textLength: 14,
        excludedSensitiveFieldCount: 0,
        excludedElementCount: 0,
      },
    };

    const failedSanitization = await sanitizePageObservation(raw);
    expect(failedSanitization.status).toBe('blocked');

    await expect(sendSanitizedTask('Try fallback', failedSanitization)).rejects.toThrow(
      /blocked/i,
    );

    await expect(
      sendSanitizedTask('Try unverified', {
        status: 'sanitized',
        observation: sanitizedSample,
        detections: [],
        gatewayVerified: false,
      }),
    ).rejects.toThrow(/verification/i);

    expect(sendSpy).not.toHaveBeenCalled();
  });

  it('passes only the SanitizedObservation (never RawObservation) to sendSanitizedToAgent', async () => {
    const raw: RawObservation = {
      documentId: 'doc_sec3',
      tabId: 12,
      title: 'Synthetic',
      url: 'https://example.com',
      visibleText: 'RAW_SENSITIVE_MARKER',
      headings: [],
      elements: [],
      capturedAt: '2026-12-19T06:00:00.000Z',
      truncated: false,
      truncationReasons: [],
      stats: {
        headingCount: 0,
        interactiveCount: 0,
        textLength: 20,
        excludedSensitiveFieldCount: 0,
        excludedElementCount: 0,
      },
    };

    const sendSpy = vi.fn().mockResolvedValue({ message: 'Verified summary' });
    setPrivacyEngineAdapter(
      createPrivacyEngineAdapter({
        sanitizeObservation: async () => ({
          status: 'sanitized',
          observation: sanitizedSample,
          detections: [{ category: 'email', count: 1, placeholderPrefix: 'EMAIL' }],
          gatewayVerified: true,
        }),
        sendSanitizedToAgent: sendSpy,
      }),
    );

    const privacyResult = await sanitizePageObservation(raw);
    const response = await sendSanitizedTask('Summarize safely', privacyResult);

    expect(response.message).toBe('Verified summary');
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const dispatchedPayload = JSON.stringify(sendSpy.mock.calls[0]?.[1]);
    expect(dispatchedPayload).not.toContain('RAW_SENSITIVE_MARKER');
    expect(dispatchedPayload).toContain('[EMAIL_1]');
  });
});
