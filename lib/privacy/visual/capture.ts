import { DEFAULT_VISUAL_PRIVACY_CONFIG, type VisualBlockCode } from './types';

/**
 * Local screenshot capture and input validation using `tabs.captureVisibleTab`.
 *
 * Security invariants:
 * - Captures ONLY following explicit user action (`userInitiated: true`).
 * - Respects existing `activeTab` permissions (no `<all_urls>` required).
 * - Captures visible viewport only.
 * - Validates active tab ID, window ID, and URL origin BEFORE and AFTER capture.
 * - Never writes screenshots to disk, localStorage, sessionStorage, or chrome.storage.
 * - Never logs raw screenshot data URLs.
 */

const ALLOWED_IMAGE_MIME_PATTERN = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/;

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
  'file:',
]);

const RESTRICTED_HOSTS = new Set([
  'chrome.google.com',
  'chromewebstore.google.com',
]);

export interface TabSnapshot {
  id: number;
  windowId: number;
  url?: string;
}

export interface CaptureTabsApi {
  queryActive(): Promise<TabSnapshot | null>;
  captureVisibleTab(windowId: number, options: { format: 'png' }): Promise<string>;
}

export interface CaptureViewportOptions {
  /** Must be strictly `true` — enforced to prevent background/silent capture. */
  userInitiated: boolean;
  /** Optional injected tabs API for unit testing without Chrome runtime. */
  tabsApi?: CaptureTabsApi;
  /** Optional max screenshot size in bytes. */
  maxImageBytes?: number;
}

export type CaptureViewportResult =
  | {
      ok: true;
      /** Transient in-memory PNG data URL. Never persist or log. */
      imageDataUrl: string;
      tabId: number;
      windowId: number;
      origin: string;
      capturedAt: string;
    }
  | {
      ok: false;
      code: VisualBlockCode;
      reason: string;
    };

export interface ScreenshotInputValidationResult {
  valid: boolean;
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
  estimatedBytes?: number;
  reason?: string;
}

/**
 * Validates that a screenshot data URL is a well-formed base64 PNG/JPEG/WEBP
 * within the configured byte size cap. Rejects SVG, HTML, and remote URLs.
 */
export function validateScreenshotInput(
  dataUrl: unknown,
  maxImageBytes: number = DEFAULT_VISUAL_PRIVACY_CONFIG.maxImageBytes,
): ScreenshotInputValidationResult {
  if (typeof dataUrl !== 'string' || dataUrl.length === 0) {
    return { valid: false, reason: 'Screenshot input must be a non-empty base64 data URL.' };
  }

  const match = ALLOWED_IMAGE_MIME_PATTERN.exec(dataUrl);
  if (!match) {
    return {
      valid: false,
      reason: 'Screenshot must be a base64-encoded PNG, JPEG, or WEBP data URL.',
    };
  }

  const subtype = match[1];
  const base64Payload = (match[2] ?? '').replace(/\s+/g, '');
  if (base64Payload.length === 0) {
    return { valid: false, reason: 'Screenshot image payload is empty.' };
  }

  const padding = base64Payload.endsWith('==') ? 2 : base64Payload.endsWith('=') ? 1 : 0;
  const estimatedBytes = Math.floor((base64Payload.length * 3) / 4) - padding;

  if (!Number.isFinite(estimatedBytes) || estimatedBytes <= 0) {
    return { valid: false, reason: 'Screenshot image payload size is invalid.' };
  }

  if (estimatedBytes > maxImageBytes) {
    return {
      valid: false,
      reason: `Screenshot exceeds maximum allowed size (${maxImageBytes} bytes).`,
    };
  }

  const mimeType =
    subtype === 'png'
      ? 'image/png'
      : subtype === 'jpeg'
        ? 'image/jpeg'
        : 'image/webp';

  return {
    valid: true,
    mimeType,
    estimatedBytes,
  };
}

function validateCapturableTab(
  tab: TabSnapshot | null,
): { valid: true; origin: string } | { valid: false; reason: string } {
  if (!tab || typeof tab.id !== 'number' || typeof tab.windowId !== 'number') {
    return { valid: false, reason: 'No active tab available for screenshot capture.' };
  }
  if (!tab.url) {
    return {
      valid: false,
      reason: 'Active tab URL is unavailable. Grant activeTab access on this tab first.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(tab.url);
  } catch {
    return { valid: false, reason: 'Active tab URL is malformed.' };
  }

  if (RESTRICTED_PROTOCOLS.has(parsed.protocol)) {
    return {
      valid: false,
      reason: `Restricted browser URL (${parsed.protocol}) cannot be captured.`,
    };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      reason: `Unsupported URL scheme (${parsed.protocol}). Only http:// and https:// pages may be captured.`,
    };
  }
  if (RESTRICTED_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      valid: false,
      reason: 'Chrome Web Store pages cannot be captured.',
    };
  }

  return { valid: true, origin: parsed.origin };
}

function createBrowserTabsApi(): CaptureTabsApi | null {
  const g = globalThis as unknown as {
    chrome?: {
      tabs?: {
        query: (info: { active: boolean; currentWindow: boolean }) => Promise<Array<{ id?: number; windowId?: number; url?: string }>>;
        captureVisibleTab: (windowId: number, options: { format: 'png' }) => Promise<string>;
      };
    };
    browser?: {
      tabs?: {
        query: (info: { active: boolean; currentWindow: boolean }) => Promise<Array<{ id?: number; windowId?: number; url?: string }>>;
        captureVisibleTab: (windowId: number, options: { format: 'png' }) => Promise<string>;
      };
    };
  };

  const tabs = g.browser?.tabs ?? g.chrome?.tabs;
  if (!tabs || typeof tabs.query !== 'function' || typeof tabs.captureVisibleTab !== 'function') {
    return null;
  }

  return {
    async queryActive() {
      const results = await tabs.query({ active: true, currentWindow: true });
      const active = results[0];
      if (!active || typeof active.id !== 'number' || typeof active.windowId !== 'number') {
        return null;
      }
      return {
        id: active.id,
        windowId: active.windowId,
        url: active.url,
      };
    },
    async captureVisibleTab(windowId, options) {
      return await tabs.captureVisibleTab(windowId, options);
    },
  };
}

/**
 * Captures the visible viewport of the active tab ONLY after explicit user action.
 * Re-validates the active tab ID, window ID, and origin immediately after capture
 * to prevent cross-tab screenshot race conditions.
 */
export async function captureVisibleViewport(
  options: CaptureViewportOptions,
): Promise<CaptureViewportResult> {
  if (options.userInitiated !== true) {
    return {
      ok: false,
      code: 'USER_ACTION_REQUIRED',
      reason: 'Screenshot capture requires explicit user initiation.',
    };
  }

  const tabsApi = options.tabsApi ?? createBrowserTabsApi();
  if (!tabsApi) {
    return {
      ok: false,
      code: 'CAPTURE_FAILED',
      reason: 'Browser tabs.captureVisibleTab API is unavailable in this environment.',
    };
  }

  let beforeTab: TabSnapshot | null;
  try {
    beforeTab = await tabsApi.queryActive();
  } catch {
    return {
      ok: false,
      code: 'TAB_VALIDATION_FAILED',
      reason: 'Failed to query the active tab prior to capture.',
    };
  }

  const beforeCheck = validateCapturableTab(beforeTab);
  if (!beforeCheck.valid || !beforeTab) {
    return {
      ok: false,
      code: 'TAB_VALIDATION_FAILED',
      reason: beforeCheck.valid ? 'Invalid active tab.' : beforeCheck.reason,
    };
  }

  let imageDataUrl: string;
  try {
    imageDataUrl = await tabsApi.captureVisibleTab(beforeTab.windowId, { format: 'png' });
  } catch {
    return {
      ok: false,
      code: 'CAPTURE_FAILED',
      reason: 'Screenshot capture failed or activeTab permission was not granted.',
    };
  }

  // Re-validate active tab AFTER capture to ensure user did not switch tabs/navigate mid-capture.
  let afterTab: TabSnapshot | null;
  try {
    afterTab = await tabsApi.queryActive();
  } catch {
    return {
      ok: false,
      code: 'TAB_VALIDATION_FAILED',
      reason: 'Failed to re-validate active tab after capture.',
    };
  }

  const afterCheck = validateCapturableTab(afterTab);
  if (
    !afterCheck.valid ||
    !afterTab ||
    afterTab.id !== beforeTab.id ||
    afterTab.windowId !== beforeTab.windowId ||
    afterCheck.origin !== beforeCheck.origin
  ) {
    return {
      ok: false,
      code: 'TAB_VALIDATION_FAILED',
      reason: 'Active tab changed during capture; raw screenshot was discarded fail-closed.',
    };
  }

  const inputCheck = validateScreenshotInput(
    imageDataUrl,
    options.maxImageBytes ?? DEFAULT_VISUAL_PRIVACY_CONFIG.maxImageBytes,
  );
  if (!inputCheck.valid) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      reason: inputCheck.reason ?? 'Captured screenshot failed validation.',
    };
  }

  return {
    ok: true,
    imageDataUrl,
    tabId: afterTab.id,
    windowId: afterTab.windowId,
    origin: afterCheck.origin,
    capturedAt: new Date().toISOString(),
  };
}
