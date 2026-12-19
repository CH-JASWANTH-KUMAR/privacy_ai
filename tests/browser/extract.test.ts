import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EXTRACTION_LIMITS,
  extractPageObservation,
  getCurrentDocumentId,
  getElementRegistrySize,
  invalidateElementRegistry,
  resolveRegisteredElement,
} from '../../lib/browser/extract';

function mockVisibleLayout(root: Element = document.body): void {
  const rect: DOMRect = {
    x: 10,
    y: 20,
    width: 120,
    height: 36,
    top: 20,
    left: 10,
    right: 130,
    bottom: 56,
    toJSON: () => ({}),
  };

  for (const el of root.querySelectorAll('*')) {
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

describe('extractPageObservation', () => {
  beforeEach(() => {
    document.head.innerHTML = '<title>Synthetic Account Portal</title>';
    document.body.innerHTML = '';
    invalidateElementRegistry();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    invalidateElementRegistry();
  });

  it('extracts headings, visible text, and interactive elements with opaque IDs', async () => {
    document.body.innerHTML = `
      <main>
        <h1>Profile Settings</h1>
        <h2>Contact Details</h2>
        <p>Contact us at synthetic.user@example.invalid</p>
        <label for="full-name">Full Name</label>
        <input id="full-name" type="text" placeholder="Enter name" value="Alex Example" />
        <button type="button">Save Draft</button>
        <a href="https://example.com/help">Help Center</a>
      </main>
    `;
    mockVisibleLayout();

    const observation = await extractPageObservation({ tabId: 42 });

    expect(observation.title).toBe('Synthetic Account Portal');
    expect(observation.tabId).toBe(42);
    expect(observation.documentId).toMatch(/^doc_/);
    expect(observation.headings).toEqual([
      { level: 1, text: 'Profile Settings' },
      { level: 2, text: 'Contact Details' },
    ]);
    expect(observation.visibleText).toContain('synthetic.user@example.invalid');
    expect(observation.elements.length).toBe(3);
    expect(observation.elements.map((e) => e.id)).toEqual([
      'element_01',
      'element_02',
      'element_03',
    ]);
    expect(observation.elements[0]).toMatchObject({
      tag: 'input',
      label: 'Full Name',
      placeholder: 'Enter name',
      value: 'Alex Example',
      isSensitiveField: false,
      valueExcluded: false,
    });
    expect(getElementRegistrySize()).toBe(3);
  });

  it('never reads values of password, hidden, file, or sensitive autocomplete fields', async () => {
    document.body.innerHTML = `
      <form>
        <input id="pw" type="password" />
        <input id="hid" type="hidden" />
        <input id="file" type="file" />
        <input id="cc" type="text" autocomplete="cc-number" />
        <input id="note" type="text" value="safe synthetic note" />
      </form>
    `;
    mockVisibleLayout();

    const forbidValueRead = (selector: string) => {
      const el = document.querySelector(selector)!;
      Object.defineProperty(el, 'value', {
        get() {
          throw new Error(`Forbidden .value access on ${selector}`);
        },
        configurable: true,
      });
    };

    forbidValueRead('#pw');
    forbidValueRead('#hid');
    forbidValueRead('#file');
    forbidValueRead('#cc');

    const observation = await extractPageObservation();

    expect(observation.stats.excludedSensitiveFieldCount).toBe(4);
    const noteField = observation.elements.find((e) => e.value === 'safe synthetic note');
    expect(noteField).toBeDefined();
    expect(observation.elements.find((e) => e.type === 'password')).toMatchObject({
      isSensitiveField: true,
      valueExcluded: true,
      value: undefined,
    });
    expect(observation.elements.find((e) => e.type === 'file')).toMatchObject({
      isSensitiveField: true,
      valueExcluded: true,
      value: undefined,
    });
    expect(observation.elements.find((e) => e.autocomplete === 'cc-number')).toMatchObject({
      isSensitiveField: true,
      valueExcluded: true,
      value: undefined,
    });
  });

  it('excludes scripts, styles, hidden elements, aria-hidden subtrees, and iframes', async () => {
    document.body.innerHTML = `
      <script>window.secret = "do-not-extract";</script>
      <style>.hidden { display: none; }</style>
      <div style="display: none;">Hidden text <button>Invisible Button</button></div>
      <div aria-hidden="true">Screen-reader hidden text</div>
      <iframe src="https://thirdparty.example/embed"></iframe>
      <p>Visible content only</p>
    `;
    mockVisibleLayout();

    const observation = await extractPageObservation();

    expect(observation.visibleText).toBe('Visible content only');
    expect(observation.visibleText).not.toContain('do-not-extract');
    expect(observation.visibleText).not.toContain('Hidden text');
    expect(observation.visibleText).not.toContain('Screen-reader hidden');
    expect(observation.elements).toHaveLength(0);
  });

  it('invalidates previous document element mappings on rescan', async () => {
    document.body.innerHTML = `<button>First</button>`;
    mockVisibleLayout();

    const first = await extractPageObservation();
    expect(resolveRegisteredElement('element_01')?.documentId).toBe(first.documentId);

    document.body.innerHTML = `<button>Second</button>`;
    mockVisibleLayout();

    const second = await extractPageObservation();
    expect(second.documentId).not.toBe(first.documentId);
    expect(getCurrentDocumentId()).toBe(second.documentId);
    expect(resolveRegisteredElement('element_01')?.documentId).toBe(second.documentId);
  });

  it('flags truncated observations transparently when text exceeds limits', async () => {
    const oversized = 'A'.repeat(EXTRACTION_LIMITS.MAX_VISIBLE_TEXT_CHARS + 500);
    document.body.innerHTML = `<p>${oversized}</p>`;
    mockVisibleLayout();

    const observation = await extractPageObservation();

    expect(observation.truncated).toBe(true);
    expect(observation.truncationReasons.length).toBeGreaterThan(0);
    expect(observation.visibleText.length).toBeLessThanOrEqual(
      EXTRACTION_LIMITS.MAX_VISIBLE_TEXT_CHARS,
    );
  });

  it('does not log raw observations or write to browser storage', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    document.body.innerHTML = `<p>Synthetic sensitive token SYN-1234</p>`;
    mockVisibleLayout();

    await extractPageObservation();

    expect(logSpy).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('caps interactive elements on large pages and surfaces truncation reasons', async () => {
    const count = EXTRACTION_LIMITS.MAX_INTERACTIVE_ELEMENTS + 15;
    document.body.innerHTML = Array.from(
      { length: count },
      (_, idx) => `<button type="button">Item ${idx + 1}</button>`,
    ).join('');
    mockVisibleLayout();

    const observation = await extractPageObservation();

    expect(observation.elements).toHaveLength(EXTRACTION_LIMITS.MAX_INTERACTIVE_ELEMENTS);
    expect(observation.truncated).toBe(true);
    expect(
      observation.truncationReasons.some((r) => /interactive elements capped/i.test(r)),
    ).toBe(true);
  });

  it('picks up dynamically inserted DOM content on rescan with a fresh documentId', async () => {
    document.body.innerHTML = `<div id="live">Initial</div>`;
    mockVisibleLayout();
    const first = await extractPageObservation();
    expect(first.elements).toHaveLength(0);

    const dynamicBtn = document.createElement('button');
    dynamicBtn.type = 'button';
    dynamicBtn.textContent = 'Dynamic Action';
    document.getElementById('live')!.appendChild(dynamicBtn);
    mockVisibleLayout();

    const second = await extractPageObservation();
    expect(second.documentId).not.toBe(first.documentId);
    expect(second.elements).toHaveLength(1);
    expect(second.elements[0]?.text).toBe('Dynamic Action');
  });
});
