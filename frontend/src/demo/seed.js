// Port of backend/src/seed.py: the same sample homes, needs and pledges, with times relative to now.
// Every name, address, phone number and NGO Darpan ID is made up.
// Home keys are "demo-key-<receiverId>". Demo hooks:
// - home_chamundi has exactly 3 men's L jackets still needed (the "race for the last 3").
// - home_chamundi has an open pledge with code WM-2412 the shelter can enter at handover.
// Need and pledge ids are derived from the seed rows (Python makes random ones), so links stay stable.
import { localityPoint } from './catalog.js';
import { hashKey, sha256Bytes, sha256Hex, nowTs } from './util.js';
import { HOMES, NEEDS, PLEDGES } from './seed-data.js';

export { HOMES, NEEDS, PLEDGES };
export const DEMO_CODE = 'WM-2412';
export const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const IST = 19800; // +05:30 in seconds

/** Move a home up to ~400 m from its locality centre, the same way every run. */
export function offsetPoint(rid, lat, lng) {
  const h = sha256Bytes(rid);
  const bearing = (h[0] / 255) * 2 * Math.PI;
  const distM = 120 + (h[1] / 255) * 280;
  const dlat = (distM * Math.cos(bearing)) / 111320;
  const dlng = (distM * Math.sin(bearing)) / (111320 * Math.cos((lat * Math.PI) / 180));
  return [Number((lat + dlat).toFixed(6)), Number((lng + dlng).toFixed(6))];
}

/** IST calendar parts of an epoch second. */
function istParts(ts) {
  const d = new Date((ts + IST) * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
}

/**
 * A one-hour drop-off slot inside the home's hours, in Asia/Kolkata.
 * "next": on or after today + dayOffset, starting more than 15 min from now.
 * "past": on or before today - dayOffset, ending before now.
 */
export function slotFor(hours, when, dayOffset, hour, now) {
  const start = parseInt(hours.from.slice(0, 2), 10);
  const end = parseInt(hours.to.slice(0, 2), 10);
  const h = Math.min(Math.max(hour, start), end - 1);
  const today = istParts(now);
  const step = when === 'next' ? 1 : -1;
  let day = today.d + dayOffset * step;
  for (let i = 0; i < 14; i++) {
    const s = Date.UTC(today.y, today.m, day, h) / 1000 - IST;
    const ok = when === 'next' ? s > now + 15 * 60 : s + 3600 < now;
    const weekday = (new Date(Date.UTC(today.y, today.m, day)).getUTCDay() + 6) % 7; // Mon = 0
    if (hours.days.includes(ALL_DAYS[weekday]) && ok) return [s, s + 3600];
    day += step;
  }
  throw new Error('no slot found');
}

const stableId = (prefix, ...parts) => `${prefix}_${sha256Hex(`garmahat-demo:${parts.join(':')}`).slice(0, 10)}`;

export function load(store, t = nowTs()) {
  const homes = {};
  HOMES.forEach(([rid, name, rtype, city, loc, addr, about, [days, start, end], verified, darpan], i) => {
    const [lat, lng] = offsetPoint(rid, ...localityPoint(city, loc));
    const r = {
      receiverId: rid, name, type: rtype, city, locality: loc, address: addr,
      phone: `+91 90000 000${String(i + 1).padStart(2, '0')}`, about, lat, lng,
      dropoffHours: { days: [...days], from: start, to: end },
      verified, createdAt: t - 86400 * (!verified ? 3 : 12 + ((i * 7) % 40)),
      keyHash: hashKey(`demo-key-${rid}`),
    };
    if (darpan) r.darpanId = darpan;
    store.putReceiver(r);
    homes[rid] = r;
    (NEEDS[rid] || []).forEach(([cat, grp, size, qty, urg, note], j) => {
      store.putNeed({
        needId: stableId('need', rid, j), receiverId: rid, city, category: cat, group: grp,
        size, needed: qty, remaining: qty, pledged: 0, received: 0, urgency: urg,
        note, status: 'open', createdAt: t - 3600 * (i * 5 + j + 2), updatedAt: t,
      });
    });
  });

  const used = new Set([DEMO_CODE]);
  PLEDGES.forEach(([rid, cat, grp, size, qty, cond, donor, ph, when, day, hour, code], k) => {
    const home = homes[rid];
    const need = store.listNeeds({ receiverId: rid })
      .find((n) => n.category === cat && n.group === grp && n.size === size);
    if (!code) {
      let salt = 0;
      do {
        const h = sha256Bytes(`garmahat-demo-code:${k}:${salt++}`);
        code = `WM-${String(((h[0] << 8) | h[1]) % 10000).padStart(4, '0')}`;
      } while (used.has(code));
      used.add(code);
    }
    const [slotStart, slotEnd] = slotFor(home.dropoffHours, when, day, hour, t);
    const created = Math.min(slotStart - 3600 * 20, t - 3600 * (k + 1));
    const p = {
      pledgeId: stableId('pl', rid, k), code, receiverId: rid, needId: need.needId,
      homeName: home.name, category: cat, group: grp, size,
      qty, condition: cond, donorName: donor, donorPhone: `+91 98450 000${ph}`,
      handover: 'dropoff', pickupAddress: null, slotStart, slotEnd,
      status: 'pledged', createdAt: created,
    };
    store.createPledge(p);
    if (when === 'past') store.settlePledge(rid, p.pledgeId, 'received');
  });
}
