// @vitest-environment node
// The rules parser port gives the same items as backend/tests/test_ai.py expects.
// (scripts/parity.mjs compares it with the Python parser on every note in test_ai.py.)
import { describe, expect, it } from 'vitest';
import { parseDonation, rulesParseDonation, rulesParseNeeds } from './parse.js';

const items = (r) => r.items.map((i) => [i.category, i.group, i.size, i.qty]);

describe('rules parser', () => {
  it('reads the spec example', () => {
    const r = rulesParseNeeds('need 12 mens jackets size L, 15 sweaters for girls 8-10 years, 20 shawls urgently, 30 blankets');
    expect(r.source).toBe('rules');
    expect(items(r)).toEqual([
      ['jacket', 'men', 'L', 12],
      ['sweater', 'girls', '8-10y', 15],
      ['shawl', 'any', 'Free', 20],
      ['blanket', 'any', 'Free', 30],
    ]);
    expect(r.items[2].urgency).toBe('high');
  });

  it('reads number words, dozens, Hindi words and chest sizes', () => {
    const r = rulesParseDonation('twenty five kambal, 2 dozen moze and a coat size 42');
    expect(items(r)).toEqual([
      ['blanket', 'any', 'Free', 25],
      ['socks', 'any', 'Free', 24],
      ['jacket', 'any', 'XL', 1],
    ]);
    expect(r.items[0]).not.toHaveProperty('urgency');
  });

  it('says why it skipped something', () => {
    const r = rulesParseDonation('10 sarees');
    expect(r.items).toEqual([]);
    expect(r.notes.join(' ')).toMatch(/isn't one of the winter items we list/);
  });

  it("can't read photos without the AI", () => {
    const r = parseDonation({ imageBase64: 'iVBORw0KGgo=' });
    expect(r.items).toEqual([]);
    expect(r.notes[0]).toMatch(/Reading photos needs the AI/);
  });
});
