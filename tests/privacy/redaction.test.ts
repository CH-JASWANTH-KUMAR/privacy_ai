import { describe, expect, it } from 'vitest';
import type { RawObservation } from '../../shared/contracts';
import { sanitizeObservation } from '../../lib/privacy/sanitize';

function makeBaseObservation(overrides: Partial<RawObservation> = {}): RawObservation {
  return {
    documentId: 'doc_synth_01',
    tabId: 7,
    title: 'Profile for john@example.com',
    url: 'https://example.com/profile?email=john@example.com&token=secretXYZ123&page=2',
    visibleText:
      'Welcome john@example.com. Alternate: alice@example.org. Phone: 9876543210. Same phone: +91 98765 43210. PAN: ABCDE1234F.',
    headings: [
      { level: 1, text: 'Account Settings — john@example.com' },
      { level: 2, text: 'Billing & Support' },
    ],
    elements: [
      {
        id: 'element_01',
        tag: 'input',
        type: 'email',
        label: 'Email for john@example.com',
        accessibleName: 'Email address',
        placeholder: 'name@domain.com',
        value: 'john@example.com',
        isSensitiveField: false,
        valueExcluded: false,
        disabled: false,
        boundingBox: { x: 10, y: 20, width: 200, height: 32 },
      },
      {
        id: 'element_02',
        tag: 'input',
        type: 'password',
        label: 'Account Password',
        // Deliberately inject a synthetic value to prove sanitizer never emits it.
        value: 'SuperSecretPass!99',
        isSensitiveField: true,
        valueExcluded: true,
        disabled: false,
        boundingBox: { x: 10, y: 60, width: 200, height: 32 },
      },
      {
        id: 'element_03',
        tag: 'button',
        text: 'Save changes',
        isSensitiveField: false,
        valueExcluded: false,
        disabled: false,
        boundingBox: { x: 10, y: 100, width: 120, height: 36 },
      },
    ],
    capturedAt: '2026-12-19T06:00:00.000Z',
    truncated: false,
    truncationReasons: [],
    stats: {
      headingCount: 2,
      interactiveCount: 3,
      textLength: 100,
      excludedSensitiveFieldCount: 1,
      excludedElementCount: 0,
    },
    ...overrides,
  };
}

describe('sanitizeObservation (synthetic data only)', () => {
  it('sanitises titles, URLs, headings, text, labels, and form values with stable placeholders', async () => {
    const raw = makeBaseObservation();
    const result = await sanitizeObservation(raw);

    expect(result.status).toBe('sanitized');
    if (result.status !== 'sanitized') return;

    expect(result.gatewayVerified).toBe(true);
    const obs = result.observation;

    // Preserves non-sensitive context & element IDs
    expect(obs.documentId).toBe('doc_synth_01');
    expect(obs.elements.map((e) => e.id)).toEqual(['element_01', 'element_02', 'element_03']);
    expect(obs.elements[2]?.text).toBe('Save changes');
    expect(obs.headings[1]?.text).toBe('Billing & Support');

    // Stable placeholders across title, URL, headings, text, and form values
    expect(obs.title).toBe('Profile for [EMAIL_1]');
    expect(obs.headings[0]?.text).toBe('Account Settings — [EMAIL_1]');
    expect(obs.sanitizedText).toContain('[EMAIL_1]');
    expect(obs.sanitizedText).toContain('[EMAIL_2]');
    expect(obs.sanitizedText).toContain('[PHONE_1]');
    expect(obs.sanitizedText).toContain('[PAN_1]');
    expect(obs.elements[0]?.sanitizedValue).toBe('[EMAIL_1]');
    expect(obs.elements[0]?.label).toBe('Email for [EMAIL_1]');

    // Query parameter redaction preserves non-sensitive params
    expect(obs.url).toContain('page=2');
    expect(obs.url).toContain('email=[EMAIL_1]');
    expect(obs.url).not.toContain('secretXYZ123');

    // Password value completely excluded
    expect(obs.elements[1]?.sanitizedValue).toBeUndefined();
    expect(obs.elements[1]?.redacted).toBe(true);

    // Ensure no raw synthetic canary appears anywhere in the serialized sanitized output
    const serialized = JSON.stringify(obs);
    for (const canary of [
      'john@example.com',
      'alice@example.org',
      '9876543210',
      'ABCDE1234F',
      'SuperSecretPass!99',
      'secretXYZ123',
      'name@domain.com',
    ]) {
      expect(serialized).not.toContain(canary);
    }

    // Raw stats / visibleText / value keys are not present
    expect('visibleText' in obs).toBe(false);
    expect('stats' in obs).toBe(false);
    expect('value' in obs.elements[0]!).toBe(false);
    expect('value' in obs.elements[1]!).toBe(false);

    // Detection metadata never contains raw values
    const detectionsJson = JSON.stringify(result.detections);
    expect(detectionsJson).not.toContain('john@example.com');
    expect(detectionsJson).not.toContain('9876543210');
    expect(detectionsJson).not.toContain('SuperSecretPass!99');
  });

  it('strips userinfo credentials from URLs and redacts element hrefs', async () => {
    const raw = makeBaseObservation({
      url: 'https://user:pass123@example.com/account/9876543210',
      elements: [
        {
          id: 'element_01',
          tag: 'a',
          text: 'Contact',
          href: 'https://example.com/contact?phone=9876543210',
          isSensitiveField: false,
          valueExcluded: false,
          disabled: false,
          boundingBox: { x: 0, y: 0, width: 50, height: 20 },
        },
      ],
    });

    const result = await sanitizeObservation(raw);
    expect(result.status).toBe('sanitized');
    if (result.status !== 'sanitized') return;

    const serialized = JSON.stringify(result.observation);
    expect(serialized).not.toContain('pass123');
    expect(serialized).not.toContain('9876543210');
  });

  it('fails closed when given a malformed observation', async () => {
    const result = await sanitizeObservation(null as unknown as RawObservation);
    expect(result.status).toBe('blocked');
    if (result.status === 'blocked') {
      expect(result.reason).toBe('Sanitisation could not be verified');
      expect(result.blockedCategories.length).toBeGreaterThan(0);
    }
  });

  it('redacts labelled credentials with stable [SECRET_N] placeholders and preserves labels', async () => {
    const raw = makeBaseObservation({
      visibleText:
        'Password for all users: secret_sauce\nRepeat:\nPassword for all users:\nsecret_sauce\nAPI Key: sk_test_123456\nAccess Token = abc123xyz',
    });

    const result = await sanitizeObservation(raw);
    expect(result.status).toBe('sanitized');
    if (result.status !== 'sanitized') return;

    const text = result.observation.sanitizedText;
    expect(text).toContain('Password for all users: [SECRET_1]');
    expect(text).toContain('Password for all users:\n[SECRET_1]');
    expect(text).toContain('API Key: [SECRET_2]');
    expect(text).toContain('Access Token = [SECRET_3]');

    const serialized = JSON.stringify(result.observation);
    expect(serialized).not.toContain('secret_sauce');
    expect(serialized).not.toContain('sk_test_123456');
    expect(serialized).not.toContain('abc123xyz');

    // Detection metadata reports safe count & prefix without leaking raw secret.
    const detectionsJson = JSON.stringify(result.detections);
    expect(detectionsJson).toContain('"placeholderPrefix":"SECRET"');
    expect(detectionsJson).not.toContain('secret_sauce');
    expect(detectionsJson).not.toContain('sk_test_123456');
    expect(detectionsJson).not.toContain('abc123xyz');

    // Password input value stays excluded.
    expect(result.observation.elements[1]?.sanitizedValue).toBeUndefined();
    expect(result.observation.elements[1]?.redacted).toBe(true);
  });
});
