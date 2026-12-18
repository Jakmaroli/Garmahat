/** The live map only falls back to the schematic when its key or style fails, not on a stray tile error. */
import { describe, expect, it } from 'vitest';
import { LOAD_TIMEOUT_MS, isStyleAuthFailure } from './mapFallback';

const HOST = 'https://maps.geo.ap-southeast-2.amazonaws.com';
const style = (status) => ({ status, url: `${HOST}/v2/styles/Standard/descriptor?key=k&color-scheme=Light` });
const tile = (status) => ({ status, url: `${HOST}/v2/tiles/vector.basemap/11/1460/953?key=k` });

describe('isStyleAuthFailure', () => {
  it('does not trigger the schematic for a non-auth tile error before the map has loaded', () => {
    expect(isStyleAuthFailure(tile(500))).toBe(false);
    expect(isStyleAuthFailure(tile(404))).toBe(false);
    expect(isStyleAuthFailure(tile(429))).toBe(false);
    expect(isStyleAuthFailure(tile(0))).toBe(false);
  });

  it('ignores network errors that carry no status', () => {
    expect(isStyleAuthFailure(new Error('Failed to fetch'))).toBe(false);
    expect(isStyleAuthFailure(undefined)).toBe(false);
    expect(isStyleAuthFailure(null)).toBe(false);
  });

  it('ignores sprite and glyph errors', () => {
    expect(isStyleAuthFailure({ status: 503, url: `${HOST}/v2/styles/4_1_0-beta_1/Standard/Light/Default/sprites/sprites.json` })).toBe(false);
    expect(isStyleAuthFailure({ status: 500, url: `${HOST}/v2/glyphs/Amazon%20Ember%20Regular/0-255.pbf` })).toBe(false);
  });

  it('triggers on a 401 or 403 for the style request', () => {
    expect(isStyleAuthFailure(style(401))).toBe(true);
    expect(isStyleAuthFailure(style(403))).toBe(true);
  });

  it('leaves a non-auth style error to the load timeout', () => {
    expect(isStyleAuthFailure(style(500))).toBe(false);
  });
});

describe('LOAD_TIMEOUT_MS', () => {
  it('waits 25 seconds for the first load', () => {
    expect(LOAD_TIMEOUT_MS).toBe(25000);
  });
});
