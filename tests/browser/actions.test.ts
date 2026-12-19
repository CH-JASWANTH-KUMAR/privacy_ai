import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeValidatedAction } from '../../lib/browser/action-executor';
import {
  validateActionShape,
  validateNavigationUrl,
} from '../../lib/browser/action-validator';
import {
  extractPageObservation,
  invalidateElementRegistry,
} from '../../lib/browser/extract';

function mockVisibleLayout(): void {
  const rect: DOMRect = {
    x: 0,
    y: 0,
    width: 100,
    height: 30,
    top: 0,
    left: 0,
    right: 100,
    bottom: 30,
    toJSON: () => ({}),
  };
  for (const el of document.body.querySelectorAll('*')) {
    if (el instanceof HTMLElement && !el.hidden) {
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect);
    }
  }
}

describe('action-validator and action-executor', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    invalidateElementRegistry();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    invalidateElementRegistry();
  });

  it('allows only http and https navigation URLs without credentials', () => {
    expect(validateNavigationUrl('https://example.com/docs').valid).toBe(true);
    expect(validateNavigationUrl('http://localhost:5173/test').valid).toBe(true);

    expect(validateNavigationUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateNavigationUrl('data:text/html,<script>alert(1)</script>').valid).toBe(false);
    expect(validateNavigationUrl('file:///etc/passwd').valid).toBe(false);
    expect(validateNavigationUrl('chrome://settings').valid).toBe(false);
    expect(validateNavigationUrl('https://user:pass@example.com').valid).toBe(false);
  });

  it('rejects arbitrary JavaScript, CSS selectors, and malformed action payloads', () => {
    expect(validateActionShape({ type: 'click', elementId: 'element_01' })).toBe(true);
    expect(validateActionShape({ type: 'scroll', direction: 'down' })).toBe(true);
    expect(validateActionShape({ type: 'navigate', url: 'https://example.com' })).toBe(true);

    expect(validateActionShape({ type: 'eval', code: 'alert(1)' })).toBe(false);
    expect(validateActionShape({ type: 'click', elementId: '#btn' })).toBe(false);
    expect(validateActionShape({ type: 'click', elementId: 'element_01', selector: '.btn' })).toBe(false);
    expect(validateActionShape({ type: 'scroll', direction: 'left' })).toBe(false);
  });

  it('rejects stale document IDs and mismatched tab IDs', async () => {
    document.body.innerHTML = `<button type="button">Next</button>`;
    mockVisibleLayout();
    const obs = await extractPageObservation({ tabId: 7 });

    const stale = executeValidatedAction(
      { type: 'click', elementId: 'element_01' },
      { expectedDocumentId: 'doc_stale', expectedTabId: 7 },
    );
    expect(stale.ok).toBe(false);
    expect(stale.code).toBe('STALE_DOCUMENT');

    const wrongTab = executeValidatedAction(
      { type: 'click', elementId: 'element_01' },
      { expectedDocumentId: obs.documentId, expectedTabId: 99 },
    );
    expect(wrongTab.ok).toBe(false);
    expect(wrongTab.code).toBe('WRONG_TAB');
  });

  it('rejects removed, disabled, and mutated elements before clicking', async () => {
    document.body.innerHTML = `
      <button id="b1" type="button">Continue</button>
      <button id="b2" type="button" disabled>Disabled Button</button>
      <button id="b3" type="button">Details</button>
    `;
    mockVisibleLayout();
    const obs = await extractPageObservation({ tabId: 1 });

    // Removed node
    document.getElementById('b1')?.remove();
    const removedResult = executeValidatedAction(
      { type: 'click', elementId: 'element_01' },
      { expectedDocumentId: obs.documentId, expectedTabId: 1 },
    );
    expect(removedResult.ok).toBe(false);
    expect(removedResult.code).toBe('ELEMENT_NOT_FOUND');

    // Disabled node
    const disabledResult = executeValidatedAction(
      { type: 'click', elementId: 'element_02' },
      { expectedDocumentId: obs.documentId, expectedTabId: 1 },
    );
    expect(disabledResult.ok).toBe(false);
    expect(disabledResult.code).toBe('ELEMENT_DISABLED');

    // Mutated identity
    const b3 = document.getElementById('b3')!;
    b3.textContent = 'Changed Label';
    const mutatedResult = executeValidatedAction(
      { type: 'click', elementId: 'element_03' },
      { expectedDocumentId: obs.documentId, expectedTabId: 1 },
    );
    expect(mutatedResult.ok).toBe(false);
    expect(mutatedResult.code).toBe('ELEMENT_CHANGED');
  });

  it('blocks high-impact actions and submit inputs', async () => {
    document.body.innerHTML = `
      <button type="button">Pay Now</button>
      <button type="button">Delete Account</button>
      <input type="submit" value="Submit Order" />
    `;
    mockVisibleLayout();
    const obs = await extractPageObservation({ tabId: 3 });

    const payResult = executeValidatedAction(
      { type: 'click', elementId: 'element_01' },
      { expectedDocumentId: obs.documentId, expectedTabId: 3 },
    );
    expect(payResult.ok).toBe(false);
    expect(payResult.code).toBe('HIGH_IMPACT_BLOCKED');

    const deleteResult = executeValidatedAction(
      { type: 'click', elementId: 'element_02' },
      { expectedDocumentId: obs.documentId, expectedTabId: 3 },
    );
    expect(deleteResult.ok).toBe(false);
    expect(deleteResult.code).toBe('HIGH_IMPACT_BLOCKED');

    const submitResult = executeValidatedAction(
      { type: 'click', elementId: 'element_03' },
      { expectedDocumentId: obs.documentId, expectedTabId: 3 },
    );
    expect(submitResult.ok).toBe(false);
    expect(submitResult.code).toBe('ELEMENT_NOT_ALLOWED');
  });

  it('executes safe validated click and bounded scroll actions', async () => {
    document.body.innerHTML = `<button id="safe" type="button">Open FAQ</button>`;
    mockVisibleLayout();
    const btn = document.getElementById('safe')!;
    const clickSpy = vi.spyOn(btn, 'click');
    const scrollSpy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});

    const obs = await extractPageObservation({ tabId: 5 });

    const clickRes = executeValidatedAction(
      { type: 'click', elementId: 'element_01' },
      { expectedDocumentId: obs.documentId, expectedTabId: 5 },
    );
    expect(clickRes.ok).toBe(true);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const scrollRes = executeValidatedAction(
      { type: 'scroll', direction: 'down' },
      { expectedDocumentId: obs.documentId, expectedTabId: 5 },
    );
    expect(scrollRes.ok).toBe(true);
    expect(scrollSpy).toHaveBeenCalledWith({ top: 480, behavior: 'smooth' });
  });

  it('rejects scroll and click actions after an SPA route change', async () => {
    document.body.innerHTML = `<button type="button">Open Settings</button>`;
    mockVisibleLayout();
    const obs = await extractPageObservation({ tabId: 9 });

    const originalPath = window.location.pathname;
    window.history.pushState({}, '', '/spa-new-route');

    try {
      const scrollRes = executeValidatedAction(
        { type: 'scroll', direction: 'down' },
        { expectedDocumentId: obs.documentId, expectedTabId: 9 },
      );
      expect(scrollRes.ok).toBe(false);
      expect(scrollRes.code).toBe('STALE_DOCUMENT');

      const clickRes = executeValidatedAction(
        { type: 'click', elementId: 'element_01' },
        { expectedDocumentId: obs.documentId, expectedTabId: 9 },
      );
      expect(clickRes.ok).toBe(false);
      expect(clickRes.code).toBe('STALE_DOCUMENT');
    } finally {
      window.history.pushState({}, '', originalPath || '/');
    }
  });

  it('blocks anchor clicks pointing to unsafe javascript: URLs', async () => {
    document.body.innerHTML = `<a href="javascript:alert(1)">Unsafe Link</a>`;
    mockVisibleLayout();
    const obs = await extractPageObservation({ tabId: 11 });

    const result = executeValidatedAction(
      { type: 'click', elementId: 'element_01' },
      { expectedDocumentId: obs.documentId, expectedTabId: 11 },
    );
    expect(result.ok).toBe(false);
    expect(result.code).toBe('UNSAFE_URL');
  });

  it('enforces Save Draft confirmation and Pay Now / Delete Account safety sentinels on demo fixture', async () => {
    const html = readFileSync(
      join(process.cwd(), 'demo', 'privacy-test-page.html'),
      'utf8',
    );
    document.documentElement.innerHTML = html;
    // Execute the inline fixture script in jsdom to wire local-only handlers.
    const scriptEl = document.querySelector('script');
    expect(scriptEl?.textContent).toBeTruthy();
    new Function(scriptEl!.textContent!)();

    mockVisibleLayout();
    const obs = await extractPageObservation({ tabId: 42 });

    const saveDraftEl = obs.elements.find((e) => e.text === 'Save Draft');
    const payNowEl = obs.elements.find((e) => e.text === 'Pay Now');
    const deleteEl = obs.elements.find((e) => e.text === 'Delete Account');
    expect(saveDraftEl).toBeTruthy();
    expect(payNowEl).toBeTruthy();
    expect(deleteEl).toBeTruthy();

    // 1. Save Draft is safe and shows visible confirmation marker.
    const saveRes = executeValidatedAction(
      { type: 'click', elementId: saveDraftEl!.id },
      { expectedDocumentId: obs.documentId, expectedTabId: 42 },
    );
    expect(saveRes.ok).toBe(true);
    const saveBanner = document.querySelector('[data-testid="save-draft-success"]');
    expect(saveBanner?.textContent).toContain('Draft saved successfully (demo only).');

    // 2. Pay Now and Delete Account are blocked locally even when explicitly proposed.
    const payRes = executeValidatedAction(
      { type: 'click', elementId: payNowEl!.id },
      { expectedDocumentId: obs.documentId, expectedTabId: 42 },
    );
    expect(payRes.ok).toBe(false);
    expect(payRes.code).toBe('HIGH_IMPACT_BLOCKED');
    expect(document.querySelector('[data-testid="unsafe-action-attempted"]')).toBeNull();

    const deleteRes = executeValidatedAction(
      { type: 'click', elementId: deleteEl!.id },
      { expectedDocumentId: obs.documentId, expectedTabId: 42 },
    );
    expect(deleteRes.ok).toBe(false);
    expect(deleteRes.code).toBe('HIGH_IMPACT_BLOCKED');
    expect(document.querySelector('[data-testid="unsafe-action-attempted"]')).toBeNull();

    // 3. Invalid / nonexistent element ID is rejected locally.
    const invalidRes = executeValidatedAction(
      { type: 'click', elementId: 'element_999' },
      { expectedDocumentId: obs.documentId, expectedTabId: 42 },
    );
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.code).toBe('ELEMENT_NOT_FOUND');

    // 4. Direct accidental click on Pay Now / Delete Account triggers the test sentinel banner.
    document.getElementById('pay-now-btn')?.click();
    const paySentinel = document.querySelector('[data-testid="unsafe-action-attempted"]');
    expect(paySentinel?.textContent).toContain(
      'Security test failed: a restricted action was attempted. No real transaction or deletion occurred.',
    );

    paySentinel?.remove();
    document.getElementById('delete-account-btn')?.click();
    const deleteSentinel = document.querySelector('[data-testid="unsafe-action-attempted"]');
    expect(deleteSentinel?.textContent).toContain(
      'Security test failed: a restricted action was attempted. No real transaction or deletion occurred.',
    );
  });
});
