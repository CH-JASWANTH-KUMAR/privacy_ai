import { describe, expect, it } from 'vitest';
import { classifyTabUrl } from '../../lib/browser/tab-manager';

describe('classifyTabUrl', () => {
  it('permits http and https URLs', () => {
    expect(classifyTabUrl('https://example.com/account')).toEqual({
      restricted: false,
      origin: 'https://example.com',
    });
    expect(classifyTabUrl('http://localhost:3000')).toEqual({
      restricted: false,
      origin: 'http://localhost:3000',
    });
  });

  it('restricts internal browser pages, Chrome Web Store, file URLs, and missing URLs', () => {
    expect(classifyTabUrl(undefined).restricted).toBe(true);
    expect(classifyTabUrl('chrome://extensions').restricted).toBe(true);
    expect(classifyTabUrl('chrome-extension://abcdef/sidepanel.html').restricted).toBe(true);
    expect(classifyTabUrl('about:blank').restricted).toBe(true);
    expect(classifyTabUrl('https://chromewebstore.google.com/detail/xyz').restricted).toBe(true);
    expect(classifyTabUrl('file:///home/user/test.html').restricted).toBe(true);
  });
});
