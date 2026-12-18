/**
 * When the live map should give up and show the schematic instead.
 *
 * A map makes hundreds of requests (style, sprites, glyphs, tiles). On a slow or flaky network a
 * few of them fail and MapLibre retries on its own, so one failed tile is not a reason to throw the
 * real map away. Only two things are: the key or style being refused, or the map never loading.
 */

/** How long the map gets to finish its first load before the schematic takes over. */
export const LOAD_TIMEOUT_MS = 25000;

/** True for a 401 or 403 on the style request itself: the key is wrong, expired or not allowed. */
export function isStyleAuthFailure(error) {
  const status = error?.status;
  if (status !== 401 && status !== 403) return false;
  return typeof error?.url === 'string' && error.url.includes('/descriptor');
}
