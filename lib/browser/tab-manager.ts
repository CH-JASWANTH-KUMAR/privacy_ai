import type { ActiveTabInfo } from './contracts';
import {
  isPermissionError,
  isTabClosedError,
  MESSAGING_TIMEOUTS,
  MessagingTimeoutError,
  sendContentMessage,
  toSafeErrorMessage,
  withTimeout,
} from './messaging';

const RESTRICTED_PROTOCOLS = new Set([
  'chrome:',
  'chrome-extension:',
  'edge:',
  'about:',
  'devtools:',
  'view-source:',
  'brave:',
  'opera:',
  'chrome-search:',
]);

const RESTRICTED_HOSTS = new Set([
  'chrome.google.com',
  'chromewebstore.google.com',
]);

export function classifyTabUrl(url: string | undefined): {
  restricted: boolean;
  origin?: string;
  reason?: string;
} {
  if (!url) {
    return {
      restricted: false,
      reason:
        'Click the AgentKavach toolbar icon on this tab to grant temporary activeTab access before scanning.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return {
      restricted: true,
      reason: 'The active tab URL cannot be scanned.',
    };
  }

  if (RESTRICTED_PROTOCOLS.has(parsed.protocol)) {
    return {
      restricted: true,
      reason: `Browser internal pages (${parsed.protocol}) cannot be accessed by extensions.`,
    };
  }

  if (parsed.protocol === 'file:') {
    return {
      restricted: true,
      reason:
        'Local file:// pages require explicit "Allow access to file URLs" in Chrome extension settings.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      restricted: true,
      reason: `Unsupported URL scheme (${parsed.protocol}). Only http:// and https:// pages can be scanned.`,
    };
  }

  if (RESTRICTED_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      restricted: true,
      reason: 'Chrome Web Store pages are restricted by the browser.',
    };
  }

  return {
    restricted: false,
    origin: parsed.origin,
  };
}

export async function getActiveTabInfo(): Promise<ActiveTabInfo | null> {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (!tab || typeof tab.id !== 'number') {
    return null;
  }

  const classification = classifyTabUrl(tab.url);

  return {
    tabId: tab.id,
    title: tab.title || 'Untitled page',
    url: tab.url,
    origin: classification.origin,
    restricted: classification.restricted,
    restrictionReason: classification.reason,
  };
}

/**
 * Ensures the AgentKavach content script is loaded into the active tab using
 * least-privilege `activeTab` + `scripting` runtime injection (no <all_urls>).
 */
export async function ensureContentScriptInjected(tabId: number): Promise<{
  ok: boolean;
  error?: string;
  code?: 'PERMISSION_REQUIRED' | 'TAB_CLOSED' | 'TIMEOUT' | 'INJECTION_FAILED';
}> {
  try {
    const ping = await sendContentMessage(
      tabId,
      { type: 'PING' },
      MESSAGING_TIMEOUTS.PING_MS,
    );
    if (ping?.ok && ping.kind === 'PING') {
      return { ok: true };
    }
  } catch (err) {
    if (err instanceof MessagingTimeoutError) {
      // Tab may be unresponsive; still attempt a single clean script injection below.
    }
    // Content script not injected in this tab yet — proceed with runtime injection.
  }

  try {
    await withTimeout(
      browser.scripting.executeScript({
        target: { tabId },
        files: ['/content-scripts/content.js'],
      }),
      MESSAGING_TIMEOUTS.SCAN_MS,
      'Timed out while attaching the local page observer to the active tab.',
    );
    return { ok: true };
  } catch (err) {
    if (err instanceof MessagingTimeoutError) {
      return {
        ok: false,
        code: 'TIMEOUT',
        error: err.message,
      };
    }
    if (isTabClosedError(err)) {
      return {
        ok: false,
        code: 'TAB_CLOSED',
        error: 'The active tab was closed or navigated away during scanning.',
      };
    }
    if (isPermissionError(err)) {
      return {
        ok: false,
        code: 'PERMISSION_REQUIRED',
        error:
          'Active-tab permission is required for this page. Click the AgentKavach toolbar icon while viewing the tab and try again.',
      };
    }
    return {
      ok: false,
      code: 'INJECTION_FAILED',
      error: toSafeErrorMessage(
        err,
        'Unable to attach the local page observer to the active tab.',
      ),
    };
  }
}
