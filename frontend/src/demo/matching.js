// Port of backend/src/matching.py.
// Score = 0.5 * size fit + 0.3 * nearness + 0.2 * urgency, all between 0 and 1.
import { ADULT_SIZES, FREE, FREE_SIZE_CATEGORIES, GROUP_SIZES, KID_SIZES, URGENCY, haversineKm } from './catalog.js';
import { pyRound } from './util.js';

const KID_GROUPS = new Set(['boys', 'girls', 'toddler']);

export function groupFits(needGroup, itemGroup) {
  if (needGroup === 'any' || itemGroup === 'any') return true;
  if (needGroup === itemGroup) return true;
  return needGroup === 'toddler' && KID_GROUPS.has(itemGroup);
}

// Group "any" has two separate ladders (adult letters and kids' age bands): XXL and 2-4y are not neighbours.
function scales(group) {
  if (group === 'any') return [ADULT_SIZES, KID_SIZES];
  return [GROUP_SIZES[group] || []];
}

/** 1.0 exact, 0.6 one size away, 0 otherwise. For sized categories "Free" only matches "Free". */
export function sizeFit(need, item) {
  if (FREE_SIZE_CATEGORIES.has(need.category)) return 1.0;
  if (need.size === item.size) return 1.0;
  if (need.size === FREE || item.size === FREE) return 0.0;
  for (const scale of scales(need.group)) {
    if (scale.includes(need.size) && scale.includes(item.size)) {
      if (Math.abs(scale.indexOf(need.size) - scale.indexOf(item.size)) === 1) return 0.6;
    }
  }
  return 0.0;
}

export function match(needs, receivers, items, origin, radiusKm = 15.0, limit = 10) {
  const byId = Object.fromEntries(receivers.map((r) => [r.receiverId, r]));
  return items.map((item, idx) => {
    const hits = [];
    for (const need of needs) {
      if ((need.remaining ?? 0) <= 0 || need.status !== 'open') continue;
      if (need.category !== item.category || !groupFits(need.group, item.group)) continue;
      const fit = sizeFit(need, item);
      if (fit === 0) continue;
      const home = byId[need.receiverId];
      if (!home) continue;
      const dist = haversineKm(origin, [home.lat, home.lng]);
      if (dist > radiusKm) continue;
      const near = Math.max(0.0, 1.0 - dist / radiusKm);
      const urg = Object.prototype.hasOwnProperty.call(URGENCY, need.urgency) ? URGENCY[need.urgency] : 0.3;
      const score = 0.5 * fit + 0.3 * near + 0.2 * urg;
      hits.push({
        need,
        receiver: home,
        distanceKm: pyRound(dist, 1),
        fit: fit === 1.0 ? 'exact' : 'close',
        score: pyRound(score, 3),
        suggestedQty: Math.min(Math.trunc(item.qty), Math.trunc(need.remaining)),
      });
    }
    hits.sort((a, b) => b.score - a.score || a.distanceKm - b.distanceKm);
    return { itemIndex: idx, item, matches: hits.slice(0, limit) };
  });
}
