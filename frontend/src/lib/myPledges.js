// The donor's own pledges, kept on this phone only (no accounts). localStorage when the browser allows it,
// an in-memory list otherwise (private mode, a sandboxed page), so nothing ever throws.
const KEY = 'garmahat.myPledges.v1';
let memory = [];

function readRaw() {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw == null) return memory;
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : memory;
  } catch {
    return memory;
  }
}

function writeRaw(list) {
  memory = list;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked: the in-memory copy still works for this visit */
  }
}

function valid(p) {
  return p && typeof p.receiverId === 'string' && typeof p.pledgeId === 'string' && typeof p.code === 'string';
}

/** All saved pledges, newest first: [{receiverId, pledgeId, code, homeName, createdAt}] */
export function listMyPledges() {
  return readRaw().filter(valid).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/** Save (or update) one pledge. Returns the saved entry. */
export function saveMyPledge({ receiverId, pledgeId, code, homeName, createdAt }) {
  const entry = { receiverId, pledgeId, code, homeName: homeName || '', createdAt: createdAt || Math.floor(Date.now() / 1000) };
  if (!valid(entry)) return null;
  const rest = readRaw().filter((p) => valid(p) && p.pledgeId !== pledgeId);
  writeRaw([entry, ...rest].slice(0, 50));
  return entry;
}

export function findMyPledge(pledgeId) {
  return listMyPledges().find((p) => p.pledgeId === pledgeId) || null;
}

export function removeMyPledge(pledgeId) {
  writeRaw(readRaw().filter((p) => valid(p) && p.pledgeId !== pledgeId));
}

/** Pull {receiverId, pledgeId, code} out of a pasted pledge link (or a bare "#/pledge/..." hash). */
export function parsePledgeLink(text) {
  if (typeof text !== 'string') return null;
  const m = text.trim().match(/pledge\/([\w-]{1,64})\/([\w-]{1,64})\?(?:[^#\s]*&)?code=([A-Za-z0-9-]{3,20})/);
  if (!m) return null;
  return { receiverId: m[1], pledgeId: m[2], code: decodeURIComponent(m[3]).toUpperCase() };
}

/** "#/pledge/rid/pid?code=WM-1234" */
export function pledgeHref({ receiverId, pledgeId, code }) {
  return `#/pledge/${receiverId}/${pledgeId}?code=${encodeURIComponent(code)}`;
}

const ONE = { gloves: 'pair of gloves', socks: 'pair of socks', thermal: 'thermal set' };
const MANY = {
  jacket: 'jackets', sweater: 'sweaters', hoodie: 'hoodies', thermal: 'thermal sets', blanket: 'blankets',
  shawl: 'shawls', monkey_cap: 'monkey caps', gloves: 'pairs of gloves', socks: 'pairs of socks', muffler: 'mufflers',
};
const WHO = { men: "men's", women: "women's", boys: "boys'", girls: "girls'", toddler: "toddlers'" };

/** "3 men's jackets, size L" / "1 blanket" / "2 girls' sweaters, age 8 to 10" (for use mid-sentence). */
export function piecesLabel({ qty, category, group, size }) {
  const noun = qty === 1 ? ONE[category] || (category || '').replace('_', ' ') : MANY[category] || category;
  const who = WHO[group] ? `${WHO[group]} ` : '';
  let tail = '';
  if (size && size !== 'Free') tail = size.endsWith('y') ? `, age ${size.slice(0, -1).replace('-', ' to ')}` : `, size ${size}`;
  return `${qty} ${who}${noun}${tail}`;
}

// Homes keep Indian time, so pledge times are always shown in IST, whatever the phone's own time zone.
const TZ = 'Asia/Kolkata';
function fmt(s, opts) {
  try { return new Date(s * 1000).toLocaleString('en-IN', { ...opts, timeZone: TZ }); } catch { return new Date(s * 1000).toLocaleString('en-IN', opts); }
}
/** "Sat, 20 Dec, 4:00 pm to 5:00 pm" */
export function slotText(start, end) {
  return `${fmt(start, { weekday: 'short', day: 'numeric', month: 'short' })}, ${fmt(start, { hour: 'numeric', minute: '2-digit' })} to ${fmt(end, { hour: 'numeric', minute: '2-digit' })}`;
}
/** "18 December 2026" (long) or "18 Dec 2026" */
export function dateText(s, { short = false } = {}) {
  return fmt(s, { day: 'numeric', month: short ? 'short' : 'long', year: 'numeric' });
}
/** "Fri, 18 Dec, 4:49 pm" */
export function timeText(s) {
  return fmt(s, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
