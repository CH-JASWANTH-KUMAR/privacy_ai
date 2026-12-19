import type {
  ActionExecutionResult,
  AgentAction,
  ElementValidationSnapshot,
} from './contracts';
import {
  getCurrentDocumentId,
  getRegisteredPageUrl,
  getRegisteredTabId,
  resolveRegisteredElement,
} from './extract';
import {
  validateActionShape,
  validateNavigationUrl,
  validateRegisteredElementForClick,
} from './action-validator';

const SCROLL_STEP_PX = 480;

export function inspectClickTarget(
  elementId: string,
  expectedDocumentId: string,
  expectedTabId?: number,
): ElementValidationSnapshot {
  const entry = resolveRegisteredElement(elementId);
  const { snapshot } = validateRegisteredElementForClick(entry, {
    expectedDocumentId,
    expectedTabId,
    currentPageUrl: window.location.href,
  });
  return snapshot;
}

/**
 * Executes a validated safe browser action inside the active document context.
 * Never evaluates arbitrary JavaScript or raw CSS selectors.
 */
export function executeValidatedAction(
  action: AgentAction,
  options: {
    expectedDocumentId: string;
    expectedTabId?: number;
  },
): ActionExecutionResult {
  if (!validateActionShape(action)) {
    return {
      ok: false,
      action,
      summary: 'Rejected unsupported or malformed action payload.',
      error: 'Only click (by opaque element ID), scroll (up/down), and http/https navigate actions are supported.',
      code: 'EXECUTION_FAILED',
    };
  }

  const activeDocId = getCurrentDocumentId();
  const registeredUrl = getRegisteredPageUrl();
  if (
    !activeDocId ||
    activeDocId !== options.expectedDocumentId ||
    !registeredUrl ||
    registeredUrl !== window.location.href
  ) {
    return {
      ok: false,
      action,
      summary: 'Action rejected because the document scan is stale.',
      error: 'The active document changed or was not scanned. Please scan the page again.',
      code: 'STALE_DOCUMENT',
    };
  }

  const registeredTabId = getRegisteredTabId();
  if (
    options.expectedTabId !== undefined &&
    registeredTabId !== undefined &&
    registeredTabId !== options.expectedTabId
  ) {
    return {
      ok: false,
      action,
      summary: 'Action rejected due to tab mismatch.',
      error: 'The action does not belong to the currently active tab.',
      code: 'WRONG_TAB',
    };
  }

  if (action.type === 'scroll') {
    const deltaY = action.direction === 'down' ? SCROLL_STEP_PX : -SCROLL_STEP_PX;
    window.scrollBy({ top: deltaY, behavior: 'smooth' });
    return {
      ok: true,
      action,
      summary: `Scrolled ${action.direction} by ${SCROLL_STEP_PX}px.`,
    };
  }

  if (action.type === 'navigate') {
    const urlCheck = validateNavigationUrl(action.url);
    if (!urlCheck.valid || !urlCheck.normalizedUrl) {
      return {
        ok: false,
        action,
        summary: 'Navigation blocked by URL validation.',
        error: urlCheck.reason ?? 'Invalid URL.',
        code: 'UNSAFE_URL',
      };
    }

    window.location.assign(urlCheck.normalizedUrl);
    return {
      ok: true,
      action,
      summary: `Navigating to ${urlCheck.origin}.`,
    };
  }

  // Click action — revalidate right before execution.
  const entry = resolveRegisteredElement(action.elementId);
  const validation = validateRegisteredElementForClick(entry, {
    expectedDocumentId: options.expectedDocumentId,
    expectedTabId: options.expectedTabId,
    currentPageUrl: window.location.href,
  });

  if (!validation.snapshot.valid || !entry) {
    return {
      ok: false,
      action,
      summary: 'Click action rejected by local safety validation.',
      error: validation.snapshot.rejectionReason ?? 'Target element failed validation.',
      code: validation.code ?? 'EXECUTION_FAILED',
    };
  }

  const el = entry.element;

  // If clicking an anchor link, verify its destination scheme is safe before clicking.
  if (el instanceof HTMLAnchorElement && el.href) {
    const hrefCheck = validateNavigationUrl(el.href);
    if (!hrefCheck.valid) {
      return {
        ok: false,
        action,
        summary: 'Link click blocked due to unsafe destination URL.',
        error: hrefCheck.reason ?? 'Unsafe link destination.',
        code: 'UNSAFE_URL',
      };
    }
  }

  try {
    if (el instanceof HTMLElement) {
      el.click();
      return {
        ok: true,
        action,
        summary: `Clicked ${validation.snapshot.tag} (${action.elementId}).`,
      };
    }
    return {
      ok: false,
      action,
      summary: 'Target node is not clickable.',
      error: 'Element is not an HTMLElement.',
      code: 'ELEMENT_NOT_ALLOWED',
    };
  } catch {
    return {
      ok: false,
      action,
      summary: 'Click execution failed.',
      error: 'The browser rejected the click event on the target element.',
      code: 'EXECUTION_FAILED',
    };
  }
}
