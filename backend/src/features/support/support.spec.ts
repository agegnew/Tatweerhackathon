import { CARD_REDACTION, caseText, luhnValid, plainText, redactCardNumbers, triagePreview } from './support-text';
import { CASE_STATUSES, canTransition } from './support.service';

describe('support case text', () => {
  it('keeps plain text: strips control characters, normalizes newlines, trims', () => {
    expect(plainText('  a\u0000b\r\nc\rd\te\u007f  ')).toBe('ab\nc\nd\te');
  });

  it('validates Luhn checksums', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('5500000000000004')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('')).toBe(false);
  });

  it('removes card numbers with or without separators, leaving other numbers', () => {
    expect(redactCardNumbers('card 4111 1111 1111 1111.')).toBe(`card ${CARD_REDACTION}.`);
    expect(redactCardNumbers('card 4111-1111-1111-1111')).toBe(`card ${CARD_REDACTION}`);
    expect(redactCardNumbers('pan:378282246310005')).toBe(`pan:${CARD_REDACTION}`);
    expect(redactCardNumbers('ref 12345678901234 / 4111111111111112 / 1234')).toBe('ref 12345678901234 / 4111111111111112 / 1234');
    // A longer digit run is not a card number and is not partially redacted.
    expect(redactCardNumbers('41111111111111110000000')).toBe('41111111111111110000000');
  });

  it('bounds stored text after sanitizing', () => {
    expect(caseText(` ${'x'.repeat(50)} `, 10)).toBe('x'.repeat(10));
  });

  it('masks contacts and clips the triage preview', () => {
    expect(triagePreview('mail a.b@example.co.uk or +971 50 123 4567 / 0501234567; order total 4500 on 2026-12-06')).toBe(
      'mail [email] or [number] / [number]; order total 4500 on 2026-12-06',
    );
    const clipped = triagePreview('y'.repeat(600));
    expect(clipped).toHaveLength(500);
    expect(clipped.endsWith('…')).toBe(true);
  });
});

describe('support case transitions', () => {
  it('CLOSED is terminal and RESOLVED can only be closed or reopened', () => {
    for (const to of CASE_STATUSES) expect(canTransition('CLOSED', to)).toBe(false);
    expect(CASE_STATUSES.filter((to) => canTransition('RESOLVED', to))).toEqual(['IN_PROGRESS', 'CLOSED']);
    for (const from of ['OPEN', 'IN_PROGRESS', 'WAITING'] as const) {
      expect(CASE_STATUSES.every((to) => canTransition(from, to))).toBe(true);
    }
  });
});
