import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateNavigationUrl } from '../../lib/browser/action-validator';
import { extractPageObservation, invalidateElementRegistry } from '../../lib/browser/extract';
import {
  isPermissionError,
  isTabClosedError,
  isValidBackgroundRequest,
  isValidContentRequest,
  MessagingTimeoutError,
  redactSensitiveMetadata,
  toSafeErrorMessage,
  withTimeout,
} from '../../lib/browser/messaging';

describe('reliability and message hardening', () => {
  afterEach(() => {
    vi.useRealTimers();
    invalidateElementRegistry();
    document.body.innerHTML = '';
  });

  it('rejects control characters, oversized URLs, and vbscript/blob schemes', () => {
    expect(validateNavigationUrl('vbscript:msgbox(1)').valid).toBe(false);
    expect(validateNavigationUrl('blob:https://example.com/1234').valid).toBe(false);
    expect(validateNavigationUrl('https://example.com/\npath').valid).toBe(false);
    expect(
      validateNavigationUrl(`https://example.com/${'a'.repeat(2100)}`).valid,
    ).toBe(false);
  });

  it('redacts query strings, credentials, emails, and long numeric tokens from error/log metadata', () => {
    const raw =
      'Failed loading https://user:secret@bank.example/reset?token=ABC123 for test@example.invalid id 987654321012';
    const cleaned = redactSensitiveMetadata(raw);

    expect(cleaned).not.toContain('user:secret');
    expect(cleaned).not.toContain('token=ABC123');
    expect(cleaned).not.toContain('test@example.invalid');
    expect(cleaned).not.toContain('987654321012');
    expect(cleaned).toContain('[credentials-redacted]');
    expect(cleaned).toContain('[params-redacted]');
    expect(cleaned).toContain('[email-redacted]');
    expect(cleaned).toContain('[number-redacted]');

    const safeErr = toSafeErrorMessage(new Error(raw), 'Fallback error');
    expect(safeErr).not.toContain('token=ABC123');
  });

  it('classifies tab-closed and permission errors cleanly', () => {
    expect(isTabClosedError(new Error('No tab with id: 42.'))).toBe(true);
    expect(isTabClosedError(new Error('Could not establish connection. Receiving end does not exist.'))).toBe(true);
    expect(isTabClosedError(new Error('Network offline'))).toBe(false);

    expect(isPermissionError(new Error('Cannot access contents of url'))).toBe(true);
    expect(isPermissionError(new Error('Missing host permission for the tab'))).toBe(true);
    expect(isPermissionError(new Error('Timeout'))).toBe(false);
  });

  it('times out hung extension calls cleanly', async () => {
    vi.useFakeTimers();
    const never = new Promise<string>(() => {});
    const pending = withTimeout(never, 50, 'Timed out waiting for tab.');

    vi.advanceTimersByTime(60);
    await expect(pending).rejects.toBeInstanceOf(MessagingTimeoutError);
  });

  it('validates background and content runtime message payloads strictly', () => {
    expect(isValidBackgroundRequest({ type: 'SCAN_ACTIVE_TAB' })).toBe(true);
    expect(isValidBackgroundRequest({ type: 'SCAN_ACTIVE_TAB', extra: true })).toBe(false);
    expect(
      isValidBackgroundRequest({
        type: 'EXECUTE_ACTION_ON_TAB',
        tabId: 3,
        expectedDocumentId: 'doc_abcd1234',
        action: { type: 'scroll', direction: 'down' },
      }),
    ).toBe(true);
    expect(
      isValidBackgroundRequest({
        type: 'EXECUTE_ACTION_ON_TAB',
        tabId: -1,
        expectedDocumentId: 'invalid',
        action: { type: 'eval', code: 'alert(1)' },
      }),
    ).toBe(false);

    expect(isValidContentRequest({ type: 'PING' })).toBe(true);
    expect(
      isValidContentRequest({
        type: 'VALIDATE_CLICK_TARGET',
        elementId: 'element_01',
        expectedDocumentId: 'doc_abcd1234',
        expectedTabId: 4,
      }),
    ).toBe(true);
    expect(
      isValidContentRequest({
        type: 'VALIDATE_CLICK_TARGET',
        elementId: '#raw-selector',
        expectedDocumentId: 'doc_abcd1234',
        expectedTabId: 4,
      }),
    ).toBe(false);
  });

  it('handles empty pages without throwing', async () => {
    document.body.innerHTML = '';
    const obs = await extractPageObservation({ tabId: 1 });
    expect(obs.visibleText).toBe('');
    expect(obs.elements).toEqual([]);
    expect(obs.headings).toEqual([]);
    expect(obs.truncated).toBe(false);
  });
});
