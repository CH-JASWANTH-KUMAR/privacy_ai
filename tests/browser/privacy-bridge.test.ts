import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  RawObservation,
  SanitizedObservation,
} from '../../lib/browser/contracts';
import {
  captureScreenshotForPrivacyPipeline,
  createPrivacyEngineAdapter,
  getPrivacyEngineStatus,
  PrivacyIntegrationError,
  resetPrivacyEngineAdapter,
  sanitizePageObservation,
  sendSanitizedTask,
  setPrivacyEngineAdapter,
} from '../../lib/browser/privacy-bridge';

const sampleRawObservation: RawObservation = {
  documentId: 'doc_test1',
  tabId: 10,
  title: 'Synthetic Form',
  url: 'https://example.com/form',
  visibleText: 'Email: person@example.invalid',
  headings: [{ level: 1, text: 'Synthetic Form' }],
  elements: [],
  capturedAt: '2026-12-19T05:00:00.000Z',
  truncated: false,
  truncationReasons: [],
  stats: {
    headingCount: 1,
    interactiveCount: 0,
    textLength: 29,
    excludedSensitiveFieldCount: 0,
    excludedElementCount: 0,
  },
};

const sampleSanitizedObservation: SanitizedObservation = {
  observationId: 'obs_1',
  documentId: 'doc_test1',
  tabId: 10,
  title: 'Synthetic Form',
  url: 'https://example.com/form',
  sanitizedText: 'Email: [EMAIL_1]',
  headings: [{ level: 1, text: 'Synthetic Form' }],
  elements: [],
  capturedAt: '2026-12-19T05:00:00.000Z',
  verifiedAt: '2026-12-19T05:00:01.000Z',
  truncated: false,
  truncationReasons: [],
};

describe('privacy-bridge', () => {
  afterEach(() => {
    resetPrivacyEngineAdapter();
  });

  it('defaults to integration_pending and refuses AI requests', async () => {
    expect(getPrivacyEngineStatus().mode).toBe('pending');

    const result = await sanitizePageObservation(sampleRawObservation);
    expect(result.status).toBe('integration_pending');

    await expect(sendSanitizedTask('Summarize page', result)).rejects.toBeInstanceOf(
      PrivacyIntegrationError,
    );
  });

  it('routes sanitized observations through connected adapter and blocks unverified/blocked results', async () => {
    const sanitizeSpy = vi.fn().mockResolvedValue({
      status: 'sanitized',
      observation: sampleSanitizedObservation,
      detections: [{ category: 'email', count: 1, placeholderPrefix: 'EMAIL' }],
      gatewayVerified: true,
    });
    const sendSpy = vi.fn().mockResolvedValue({
      message: 'Summary ready.',
    });

    setPrivacyEngineAdapter(
      createPrivacyEngineAdapter({
        sanitizeObservation: sanitizeSpy,
        sendSanitizedToAgent: sendSpy,
      }),
    );

    const sanitized = await sanitizePageObservation(sampleRawObservation);
    expect(sanitizeSpy).toHaveBeenCalledWith(sampleRawObservation);
    expect(sanitized.status).toBe('sanitized');

    const aiResponse = await sendSanitizedTask('Summarize page', sanitized);
    expect(sendSpy).toHaveBeenCalledWith('Summarize page', sampleSanitizedObservation);
    expect(aiResponse.message).toBe('Summary ready.');

    await expect(
      sendSanitizedTask('Try bypass', {
        status: 'blocked',
        reason: 'PII leak detected',
        blockedCategories: ['email'],
        detections: [],
      }),
    ).rejects.toThrow(/blocked/i);

    await expect(
      sendSanitizedTask('Try unverified', {
        status: 'sanitized',
        observation: sampleSanitizedObservation,
        detections: [],
        gatewayVerified: false,
      }),
    ).rejects.toThrow(/verification/i);
  });

  it('fails closed when the connected privacy engine throws', async () => {
    setPrivacyEngineAdapter(
      createPrivacyEngineAdapter({
        sanitizeObservation: async () => {
          throw new Error('Engine crash');
        },
        sendSanitizedToAgent: async () => ({ message: 'should not run' }),
      }),
    );

    const result = await sanitizePageObservation(sampleRawObservation);
    expect(result.status).toBe('blocked');
    if (result.status === 'blocked') {
      expect(result.blockedCategories).toContain('engine_error');
    }
  });

  it('keeps screenshot capture disabled until visual redaction exists', async () => {
    const result = await captureScreenshotForPrivacyPipeline();
    expect(result.ok).toBe(false);
    expect(result.status.enabled).toBe(false);
    expect(result.status.mode).toBe('disabled_pending_privacy_engine');
  });
});
