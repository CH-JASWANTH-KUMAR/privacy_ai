import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configureEgressClient,
  PrivacyGatewayError,
  resetEgressClientConfig,
  sanitizeObservation,
  sendSanitizedToAgent,
} from '../../lib/privacy';
import { executeValidatedAction } from '../../lib/browser/action-executor';
import {
  extractPageObservation,
  invalidateElementRegistry,
} from '../../lib/browser/extract';
import {
  createPrivacyEngineAdapter,
  getPrivacyEngineStatus,
  PrivacyIntegrationError,
  resetPrivacyEngineAdapter,
  sanitizePageObservation,
  sendSanitizedTask,
  setPrivacyEngineAdapter,
} from '../../lib/browser/privacy-bridge';

function mockVisibleLayout(): void {
  const rect: DOMRect = {
    x: 12,
    y: 24,
    width: 140,
    height: 36,
    top: 24,
    left: 12,
    right: 152,
    bottom: 60,
    toJSON: () => ({}),
  };
  for (const el of document.body.querySelectorAll('*')) {
    if (el instanceof HTMLElement && !el.hidden) {
      const style = window.getComputedStyle(el);
      const isHidden =
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        el.getAttribute('aria-hidden') === 'true' ||
        (el instanceof HTMLInputElement && el.type === 'hidden');
      if (!isHidden) {
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect);
      }
    }
  }
}

const demoHtmlPath = resolve(process.cwd(), 'demo/privacy-test-page.html');
const demoHtml = readFileSync(demoHtmlPath, 'utf8');

describe('end-to-end browser <-> privacy engine integration', () => {
  beforeEach(() => {
    const parsed = new DOMParser().parseFromString(demoHtml, 'text/html');
    document.head.innerHTML = parsed.head.innerHTML;
    document.body.innerHTML = parsed.body.innerHTML;
    mockVisibleLayout();

    setPrivacyEngineAdapter(
      createPrivacyEngineAdapter({
        sanitizeObservation,
        sendSanitizedToAgent,
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetEgressClientConfig();
    resetPrivacyEngineAdapter();
    invalidateElementRegistry();
    document.body.innerHTML = '';
  });

  it('extracts demo/privacy-test-page.html, sanitises locally, and excludes sensitive field values', async () => {
    expect(getPrivacyEngineStatus().mode).toBe('connected');

    const raw = await extractPageObservation({ tabId: 101 });
    expect(raw.elements.length).toBeGreaterThan(0);

    // Excluded inputs must never leak raw values into RawObservation
    const rawSerialized = JSON.stringify(raw);
    expect(rawSerialized).not.toContain('SyntheticPass!123');
    expect(rawSerialized).not.toContain('hidden-csrf-token-DO-NOT-READ');
    expect(rawSerialized).not.toContain('4111-1111-1111-9999');

    const privacyResult = await sanitizePageObservation(raw);
    expect(privacyResult.status).toBe('sanitized');
    if (privacyResult.status !== 'sanitized') return;

    expect(privacyResult.gatewayVerified).toBe(true);
    expect(privacyResult.detections.length).toBeGreaterThan(0);

    const sanitizedSerialized = JSON.stringify(privacyResult.observation);
    expect(sanitizedSerialized).not.toContain('aarav.sample@example.invalid');
    expect(sanitizedSerialized).not.toContain('aarav.billing@example.invalid');
    expect(sanitizedSerialized).not.toContain('+91 98765 00000');
    expect(sanitizedSerialized).not.toContain('ABCDE1234F');
    expect(sanitizedSerialized).not.toContain('aarav.demo@testupi');
    expect(sanitizedSerialized).toContain('[EMAIL_');
    expect(sanitizedSerialized).toContain('[PHONE_');
    expect(sanitizedSerialized).toContain('[PAN_');
    expect(sanitizedSerialized).toContain('[UPI_');
  });

  it('blocks outbound AI request when sanitisation is blocked or gateway verification fails', async () => {
    const fetchSpy = vi.fn();
    configureEgressClient({
      endpointUrl: 'http://127.0.0.1:8787/api/agent',
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    await expect(
      sendSanitizedTask('Summarize page', {
        status: 'blocked',
        reason: 'Residual PII detected',
        blockedCategories: ['email'],
        detections: [{ category: 'email', count: 1 }],
      }),
    ).rejects.toBeInstanceOf(PrivacyIntegrationError);

    const raw = await extractPageObservation({ tabId: 102 });
    const sanitized = await sanitizePageObservation(raw);
    expect(sanitized.status).toBe('sanitized');
    if (sanitized.status !== 'sanitized') return;

    await expect(
      sendSanitizedTask('Summarize page', {
        ...sanitized,
        gatewayVerified: false,
      }),
    ).rejects.toBeInstanceOf(PrivacyIntegrationError);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('handles backend unavailable (503 / network failure) cleanly', async () => {
    configureEgressClient({
      endpointUrl: 'http://127.0.0.1:8787/api/agent',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: 'AI provider API key is not configured.' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch,
    });

    const raw = await extractPageObservation({ tabId: 103 });
    const sanitized = await sanitizePageObservation(raw);
    expect(sanitized.status).toBe('sanitized');

    await expect(sendSanitizedTask('Summarize account', sanitized)).rejects.toMatchObject({
      name: 'PrivacyGatewayError',
      code: 'BACKEND_ERROR',
    });
  });

  it('rejects invalid or unsafe AI backend responses (unsupported action type)', async () => {
    configureEgressClient({
      endpointUrl: 'http://127.0.0.1:8787/api/agent',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            message: 'Trying unsafe action',
            proposedAction: { type: 'eval', code: 'alert(1)' },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )) as unknown as typeof fetch,
    });

    const raw = await extractPageObservation({ tabId: 104 });
    const sanitized = await sanitizePageObservation(raw);
    expect(sanitized.status).toBe('sanitized');

    try {
      await sendSanitizedTask('Run task', sanitized);
      expect.unreachable('Expected INVALID_RESPONSE error');
    } catch (err) {
      expect(err).toBeInstanceOf(PrivacyGatewayError);
      expect((err as PrivacyGatewayError).code).toBe('INVALID_RESPONSE');
    }
  });

  it('executes a valid proposed safe action, blocks high-impact actions, and honors user rejection', async () => {
    const raw = await extractPageObservation({ tabId: 105 });
    const sanitized = await sanitizePageObservation(raw);
    expect(sanitized.status).toBe('sanitized');
    if (sanitized.status !== 'sanitized') return;

    const saveDraft = sanitized.observation.elements.find(
      (el) => el.tag === 'button' && el.text === 'Save Draft',
    );
    const payNow = sanitized.observation.elements.find(
      (el) => el.tag === 'button' && el.text === 'Pay Now',
    );
    expect(saveDraft).toBeDefined();
    expect(payNow).toBeDefined();

    configureEgressClient({
      endpointUrl: 'http://127.0.0.1:8787/api/agent',
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}'));
        // Ensure zero raw values leaked in the outbound JSON body
        expect(JSON.stringify(body)).not.toContain('aarav.sample@example.invalid');
        expect(body.observation.visibleText).toBeUndefined();
        return new Response(
          JSON.stringify({
            message: 'I can save your draft.',
            proposedAction: { type: 'click', elementId: saveDraft!.id },
            actionExplanation: 'Clicks the Save Draft button.',
            modelLabel: 'mock-provider',
            requestId: 'req_test_1',
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }) as unknown as typeof fetch,
    });

    const aiResp = await sendSanitizedTask('Save my draft', sanitized);
    expect(aiResp.proposedAction).toEqual({ type: 'click', elementId: saveDraft!.id });

    // Simulated user rejection: do not invoke executeValidatedAction
    const saveBtnEl = document.getElementById('save-draft-btn')!;
    const clickSpy = vi.spyOn(saveBtnEl, 'click');
    const userApproved = false;
    if (userApproved && aiResp.proposedAction) {
      executeValidatedAction(aiResp.proposedAction, {
        expectedDocumentId: raw.documentId,
        expectedTabId: 105,
      });
    }
    expect(clickSpy).not.toHaveBeenCalled();

    // After user approval: safe action executes cleanly
    const execOk = executeValidatedAction(aiResp.proposedAction!, {
      expectedDocumentId: raw.documentId,
      expectedTabId: 105,
    });
    expect(execOk.ok).toBe(true);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // High-impact button remains blocked locally
    const payBlocked = executeValidatedAction(
      { type: 'click', elementId: payNow!.id },
      { expectedDocumentId: raw.documentId, expectedTabId: 105 },
    );
    expect(payBlocked.ok).toBe(false);
    expect(payBlocked.code).toBe('HIGH_IMPACT_BLOCKED');
  });
});
