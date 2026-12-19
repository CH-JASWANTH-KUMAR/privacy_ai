import { describe, expect, it } from 'vitest';
import {
  assessSensitiveFieldMetadata,
  detectPiiInText,
  passesLuhnCheck,
} from '../../lib/privacy/detect-pii';

describe('detect-pii (synthetic data only)', () => {
  it('detects email addresses without swallowing trailing punctuation', () => {
    const matches = detectPiiInText('Reach us at john.doe+test@example.com, thanks.');
    expect(matches).toHaveLength(1);
    expect(matches[0]?.type).toBe('email');
    expect(matches[0]?.category).toBe('email');
    expect(matches[0]?.value).toBe('john.doe+test@example.com');

    const sentenceEnd = detectPiiInText('Welcome john@example.com. Alternate: alice@example.org.');
    expect(sentenceEnd.map((m) => m.value)).toEqual(['john@example.com', 'alice@example.org']);
  });

  it('detects Indian mobile phone numbers in common formats', () => {
    const cases = [
      '9876543210',
      '+91 98765 43210',
      '+91-9876543210',
      '91 8123456789',
      '09876543210',
    ];
    for (const phone of cases) {
      const matches = detectPiiInText(`Contact: ${phone}`);
      expect(matches.length, `expected phone match for "${phone}"`).toBe(1);
      expect(matches[0]?.type).toBe('phone');
      expect(matches[0]?.category).toBe('phone');
    }
  });

  it('avoids false positives on ordinary numbers and short IDs', () => {
    const text = 'Order #12345 placed in 2026 for Rs. 1,499 with quantity 3 and code ORD9876543210.';
    expect(detectPiiInText(text)).toHaveLength(0);
  });

  it('detects PAN patterns (uppercase directly, lowercase with context)', () => {
    const upper = detectPiiInText('PAN is ABCDE1234F on file.');
    expect(upper).toHaveLength(1);
    expect(upper[0]?.type).toBe('pan');
    expect(upper[0]?.value).toBe('ABCDE1234F');

    const lowerWithContext = detectPiiInText('pan number: abcde1234f');
    expect(lowerWithContext).toHaveLength(1);
    expect(lowerWithContext[0]?.type).toBe('pan');

    const lowerNoContext = detectPiiInText('token abcde1234f generated');
    expect(lowerNoContext).toHaveLength(0);
  });

  it('detects Aadhaar-shaped 12-digit identifiers without matching 0/1-prefixed numbers', () => {
    const grouped = detectPiiInText('ID: 2345 6789 0123');
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.type).toBe('aadhaar');

    const dashed = detectPiiInText('Aadhaar: 3456-7890-1234');
    expect(dashed).toHaveLength(1);
    expect(dashed[0]?.type).toBe('aadhaar');

    const ungrouped = detectPiiInText('UID 456789012345');
    expect(ungrouped).toHaveLength(1);
    expect(ungrouped[0]?.type).toBe('aadhaar');

    // Leading 0 or 1 is not Aadhaar-shaped.
    expect(detectPiiInText('Ref 0123 4567 8901')).toHaveLength(0);
    expect(detectPiiInText('Ref 1234 5678 9012')).toHaveLength(0);
  });

  it('validates credit/debit card numbers with Luhn check', () => {
    // Standard synthetic Visa test card (passes Luhn)
    expect(passesLuhnCheck('4532 0151 1283 0366')).toBe(true);
    // Flip last digit -> fails Luhn
    expect(passesLuhnCheck('4532 0151 1283 0367')).toBe(false);
    // All zeros rejected
    expect(passesLuhnCheck('0000 0000 0000 0000')).toBe(false);

    const cardMatches = detectPiiInText('Card: 4532 0151 1283 0366');
    expect(cardMatches).toHaveLength(1);
    expect(cardMatches[0]?.type).toBe('credit_card');
    expect(cardMatches[0]?.category).toBe('financial');

    // Luhn-invalid 16-digit number should NOT be flagged as a credit card.
    const invalidCard = detectPiiInText('Ref: 4532 0151 1283 0367');
    expect(invalidCard.some((m) => m.type === 'credit_card')).toBe(false);
  });

  it('detects UPI handles while distinguishing them from email addresses', () => {
    const matches = detectPiiInText('Pay to merchant.demo@okaxis or user@ybl or email me@example.com');
    const types = matches.map((m) => `${m.type}:${m.value}`);
    expect(types).toEqual([
      'upi:merchant.demo@okaxis',
      'upi:user@ybl',
      'email:me@example.com',
    ]);
  });

  it('detects IFSC identifiers', () => {
    const matches = detectPiiInText('Bank IFSC: SBIN0001234');
    expect(matches).toHaveLength(1);
    expect(matches[0]?.type).toBe('ifsc');
    expect(matches[0]?.value).toBe('SBIN0001234');
  });

  it('skips already-redacted placeholder tokens', () => {
    const text = 'Email [EMAIL_1], Phone [PHONE_1], PAN [PAN_1], Card [CARD_1]';
    expect(detectPiiInText(text)).toHaveLength(0);
  });

  it('assesses password and sensitive form-field metadata without inspecting values', () => {
    const passwordField = assessSensitiveFieldMetadata({
      tag: 'input',
      type: 'password',
      label: 'Password',
      isSensitiveField: true,
      valueExcluded: true,
    });
    expect(passwordField.isPasswordField).toBe(true);
    expect(passwordField.isSensitive).toBe(true);
    expect(passwordField.excludeValue).toBe(true);

    const otpField = assessSensitiveFieldMetadata({
      tag: 'input',
      type: 'text',
      autocomplete: 'one-time-code',
      label: 'Verification Code',
      isSensitiveField: false,
      valueExcluded: false,
    });
    expect(otpField.isSensitive).toBe(true);
    expect(otpField.excludeValue).toBe(true);

    const panLabelField = assessSensitiveFieldMetadata({
      tag: 'input',
      type: 'text',
      label: 'PAN Number',
      isSensitiveField: false,
      valueExcluded: false,
    });
    expect(panLabelField.isSensitive).toBe(true);
    expect(panLabelField.excludeValue).toBe(true);

    const safeSearchField = assessSensitiveFieldMetadata({
      tag: 'input',
      type: 'search',
      label: 'Search articles',
      isSensitiveField: false,
      valueExcluded: false,
    });
    expect(safeSearchField.isSensitive).toBe(false);
    expect(safeSearchField.excludeValue).toBe(false);
  });
});
