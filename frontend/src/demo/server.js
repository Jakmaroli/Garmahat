// In-browser stand-in for the Garmahat API: a port of backend/src/app.py (routes, validation
// messages, status codes and JSON shapes), with photos.py's local store and expire.py.
//
//   const api = createDemoApi({ store });
//   const res = await api.fetch('/api/meta');   // a real Response
//
// Differences from the Python server, all because there is no server here:
// - Handover photos are kept as Blobs in memory; photoUrl is a blob: URL (or a data: URL if
//   blob URLs are unavailable). GET /api/local-photos/<key> still returns the bytes.
// - Admin routes use the key "demo-admin" (ADMIN_KEY on the real server).
// - Expired pledges are released on every request (the real app runs expire.py every 15 min).
import * as catalog from './catalog.js';
import { LOCALITIES, geocode, localityPoint } from './catalog.js';
import { match } from './matching.js';
import { Conflict, MemoryStore, NotFound } from './store.js';
import { parseDonation, parseNeeds } from './parse.js';
import { createForecast } from './weather.js';
import {
  PyValueError, W, compareDigest, hashKey, isPlainObject, newId, nowTs, pledgeCode, pyFloat, pyInt, pyLen,
  tokenUrlsafe, truthy, uuidHex,
} from './util.js';

export const DEMO_ADMIN_KEY = 'demo-admin';
export const GRACE_SECONDS = 24 * 3600;

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type,x-home-key,x-admin-key',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,OPTIONS',
};

const has = (o, k) => isPlainObject(o) && Object.prototype.hasOwnProperty.call(o, k);
const get = (o, k, d = undefined) => (has(o, k) ? o[k] : d);

// ------------------------------------------------------------------ validation helpers (app.py)

function vStr(body, key, required = true, maxLen = 200) {
  let v = get(body, key, null);
  if (v === null || (typeof v === 'string' && !v.trim())) {
    if (required) throw new HttpError(400, `'${key}' is required`);
    return null;
  }
  if (typeof v !== 'string') throw new HttpError(400, `'${key}' must be text`);
  v = v.trim();
  if (pyLen(v) > maxLen) throw new HttpError(400, `'${key}' is too long`);
  return v;
}

function vInt(body, key, lo, hi) {
  let v;
  try {
    v = pyInt(get(body, key, null));
  } catch (e) {
    if (e instanceof PyValueError) throw new HttpError(400, `'${key}' must be a whole number`);
    throw e;
  }
  if (!(lo <= v && v <= hi)) throw new HttpError(400, `'${key}' must be between ${lo} and ${hi}`);
  return v;
}

function vChoice(body, key, options, dflt = null) {
  const v = get(body, key, dflt);
  if (!options.includes(v)) throw new HttpError(400, `'${key}' must be one of: ${options.join(', ')}`);
  return v;
}

const SIZED_PLURAL = { jacket: 'jackets', sweater: 'sweaters', hoodie: 'hoodies', thermal: 'thermals' };

function validateItem(body, maxQty = 500, label = 'item') {
  if (!isPlainObject(body)) {
    throw new HttpError(400, `Each ${label} must be an object like {"category": "jacket", "group": "men", "size": "L", "qty": 2}`);
  }
  const category = vChoice(body, 'category', catalog.CATEGORIES);
  const group = vChoice(body, 'group', catalog.GROUPS);
  let size;
  if (catalog.FREE_SIZE_CATEGORIES.has(category)) {
    size = catalog.FREE;
  } else {
    // "Free" is not a size for jackets, sweaters, hoodies or thermals: it would match every size.
    if ([null, '', catalog.FREE].includes(get(body, 'size', null))) {
      throw new HttpError(400, `Pick a size for ${SIZED_PLURAL[category] || category}.`);
    }
    size = vChoice(body, 'size', catalog.GROUP_SIZES[group]);
  }
  const qty = vInt(body, 'qty', 1, maxQty);
  return { category, group, size, qty };
}

const PHONE_RE = /^\+?[0-9 ]{10,15}$/;
const DARPAN_RE = /^[A-Z]{2}\/\d{4}\/\d{7}$/;
const ID_RE = new RegExp(`^[${W}-]{1,64}$`, 'u');
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function cleanDarpan(v) {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return null;
  const msg = 'Enter the NGO Darpan ID like KA/2019/0123456.';
  if (typeof v !== 'string' || pyLen(v) > 40) throw new HttpError(400, msg);
  let norm = v.trim().toUpperCase().replace(/\s*[/\\-]\s*/g, '/');
  norm = norm.replace(/\s+/g, '');
  if (!DARPAN_RE.test(norm)) throw new HttpError(400, msg);
  return norm;
}

// ------------------------------------------------------------------ views

/** Honest counts straight from the store: nothing estimated or padded. */
function impact(homes, needs, pledges) {
  const sum = (arr, f) => arr.reduce((a, n) => a + f(n), 0);
  return {
    homes: homes.length,
    openNeeds: needs.filter((n) => n.status === 'open' && n.remaining > 0).length,
    piecesNeeded: sum(needs.filter((n) => n.status !== 'closed'), (n) => n.needed),
    stillNeeded: sum(needs.filter((n) => n.status === 'open'), (n) => n.remaining),
    pledged: sum(needs, (n) => n.pledged),
    received: sum(needs, (n) => n.received),
    deliveredPledges: pledges.filter((p) => p.status === 'received').length,
  };
}

export function publicReceiver(r) {
  const out = {};
  for (const [k, v] of Object.entries(r)) if (k !== 'keyHash' && k !== 'phone') out[k] = v;
  out.verified = Boolean(r.verified);
  out.darpanId = r.darpanId || null;
  return out;
}

function publicPledge(p) {
  const out = {};
  for (const [k, v] of Object.entries(p)) if (!['donorPhone', 'pickupAddress', 'photoKey'].includes(k)) out[k] = v;
  out.hasPhoto = Boolean(p.photoKey);
  return out;
}

function needView(need, receiversById) {
  const r = receiversById[need.receiverId];
  const out = { ...need };
  if (r) {
    out.receiver = {};
    for (const k of ['receiverId', 'name', 'type', 'city', 'locality', 'lat', 'lng', 'verified']) if (k in r) out.receiver[k] = r[k];
  }
  return out;
}

const CODE_MISMATCH = "That code doesn't match this pledge. Ask the donor for the code on their pledge.";

function normCode(code) {
  code = typeof code === 'string' ? code.trim().toUpperCase().replaceAll(' ', '') : '';
  if (code && !code.startsWith('WM-')) code = `WM-${code}`;
  return code;
}

// ------------------------------------------------------------------ photos (photos.py, local mode)

const CONTENT_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const UPLOAD_EXPIRY = 5 * 60;
export const MAX_BYTES = 3 * 1024 * 1024;
const LOCAL_MAX_PHOTOS = 200;
const KEY_RE = new RegExp(`^photos/([${W}-]+)/([${W}-]+)/([0-9a-f]{32})\\.(jpg|png|webp)$`, 'u');
const PHOTO_PATH = new RegExp(`^/api/local-photos/(photos/[${W}-]+/[${W}-]+/[0-9a-f]{32}\\.(?:jpg|png|webp))$`, 'u');

class PhotoError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((x, i) => b[i] === x)) return 'image/png';
  const str = (from, to) => String.fromCharCode(...b.slice(from, to));
  if (str(0, 4) === 'RIFF' && str(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export class PhotoStore {
  constructor() {
    this.issued = new Map(); // key -> [contentType, expiresAt]
    this.local = new Map(); // key -> {type, blob, url}
    this.onChange = null;
  }

  makeUpload(rid, pid, contentType) {
    const ext = CONTENT_TYPES[(typeof contentType === 'string' ? contentType : '').toLowerCase()];
    if (!ext) throw new PhotoError('Photo must be JPEG, PNG or WebP.');
    contentType = contentType.toLowerCase();
    const key = `photos/${rid}/${pid}/${uuidHex()}.${ext}`;
    const now = Date.now() / 1000;
    for (const [k, [, exp]] of this.issued) if (exp < now) this.issued.delete(k);
    this.issued.set(key, [contentType, now + UPLOAD_EXPIRY]);
    return {
      uploadUrl: `/api/local-photos/${key}`, method: 'PUT', headers: { 'content-type': contentType },
      photoKey: key, expiresIn: UPLOAD_EXPIRY, maxBytes: MAX_BYTES,
    };
  }

  async put(key, blob, contentType) {
    const issued = this.issued.get(key);
    if (!issued || issued[1] < Date.now() / 1000) throw new PhotoError('This upload link has expired. Ask for a new one.', 403);
    const want = issued[0];
    if (contentType && contentType.split(';')[0].trim().toLowerCase() !== want) throw new PhotoError(`Upload the photo as ${want}.`);
    if (!blob.size) throw new PhotoError('The photo is empty.');
    if (blob.size > MAX_BYTES) throw new PhotoError('Photo is too large. Keep it under 3 MB.', 413);
    const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (sniff(head) !== want) throw new PhotoError("That file doesn't look like a JPEG, PNG or WebP photo.");
    this.issued.delete(key);
    const typed = blob.type === want ? blob : new Blob([blob], { type: want });
    this.set(key, typed);
    if (this.onChange) this.onChange(key);
  }

  set(key, blob) {
    this.local.set(key, { type: blob.type, blob, url: null });
    while (this.local.size > LOCAL_MAX_PHOTOS) {
      const [oldest] = this.local.keys();
      this.drop(oldest);
    }
  }

  drop(key) {
    const hit = this.local.get(key);
    if (hit?.url?.startsWith('blob:')) {
      try { URL.revokeObjectURL(hit.url); } catch { /* ignore */ }
    }
    this.local.delete(key);
  }

  get(key) {
    return this.local.get(key) || null;
  }

  exists(key) {
    return this.local.has(key);
  }

  /** URL an <img> can load inside the page, or null when the photo isn't in this browser. */
  readUrl(key) {
    const hit = key ? this.local.get(key) : null;
    if (!hit) return null;
    if (!hit.url) {
      try {
        hit.url = URL.createObjectURL(hit.blob);
      } catch {
        hit.url = hit.dataUrl || null;
      }
    }
    return hit.url;
  }
}

export function keyMatches(key, rid, pid) {
  if (typeof key !== 'string') return false;
  const m = KEY_RE.exec(key);
  return Boolean(m) && m[1] === rid && m[2] === pid;
}

// ------------------------------------------------------------------ expire.py

export function runExpiry(store, now = nowTs()) {
  const expired = [];
  for (const p of store.listPledges({ status: 'pledged' })) {
    if (p.slotEnd + GRACE_SECONDS < now) {
      try {
        store.settlePledge(p.receiverId, p.pledgeId, 'expired');
        expired.push(p.pledgeId);
      } catch {
        // settled meanwhile
      }
    }
  }
  return expired;
}

// ------------------------------------------------------------------ the API

export function createDemoApi({ store = new MemoryStore(), photos = new PhotoStore(), adminKey = DEMO_ADMIN_KEY,
  forecast = createForecast() } = {}) {
  const homePledge = (p) => {
    const out = { ...p };
    delete out.code; // only the donor holds the code, so a code at handover proves the donor was there
    if (p.photoKey) out.photoUrl = photos.readUrl(p.photoKey);
    return out;
  };

  const receiptFor = (p, home) => {
    if (p.status !== 'received') return null;
    const out = {
      pledgeId: p.pledgeId, code: p.code, donorName: p.donorName ?? null,
      receivedAt: p.receivedAt || p.settledAt || null,
      homeName: home.name || p.homeName || null, homeVerified: Boolean(home.verified),
      city: home.city ?? null, locality: home.locality ?? null,
      qty: p.qty, category: p.category, group: p.group, size: p.size, condition: p.condition ?? null, confirmedBy: p.confirmedBy ?? 'code',
    };
    if (home.darpanId) out.darpanId = home.darpanId;
    if (p.photoKey) {
      const url = photos.readUrl(p.photoKey);
      if (url) out.photoUrl = url;
    }
    return out;
  };

  const checkHomeKey = (event, rid) => {
    const key = event.headers['x-home-key'] || '';
    const home = store.getReceiver(rid);
    if (!key || !compareDigest(hashKey(key), home.keyHash || '')) throw new HttpError(401, "This home's key is missing or wrong.");
    return home;
  };

  const donorPledge = (params, code) => {
    const p = store.getPledge(params.rid, params.pid);
    code = normCode(code);
    if (!code || !compareDigest(code, p.code)) throw new HttpError(403, "That pledge code doesn't match.");
    return p;
  };

  const donorView = (p, home) => {
    const out = { pledge: publicPledge(p), receiver: publicReceiver(home) };
    const receipt = receiptFor(p, home);
    if (receipt) out.receipt = receipt;
    return out;
  };

  const settle = (rid, pid, status, extra) => {
    try {
      const [p, need] = store.settlePledge(rid, pid, status, extra);
      return [200, { pledge: homePledge(p), need }];
    } catch (e) {
      if (e instanceof Conflict) throw new HttpError(409, e.message);
      throw e;
    }
  };

  const photoExtra = (body, rid, pid) => {
    const key = get(body, 'photoKey', null);
    if (key === null || key === '') return null;
    if (!keyMatches(key, rid, pid)) throw new HttpError(400, "That photo doesn't belong to this pledge. Upload it again.");
    if (!photos.exists(key)) throw new HttpError(400, "The photo upload didn't finish. Upload it again, or confirm without a photo.");
    return { photoKey: key };
  };

  const q = (event) => event.queryStringParameters || {};

  const openPledgeByCode = (rid, code) => {
    for (const p of store.listPledges({ receiverId: rid, status: 'pledged' })) {
      if (compareDigest(String(p.code), code)) return p;
    }
    throw new HttpError(404, `No open pledge with code ${code} at this home.`);
  };

  // ---------------------------------------------------------------- routes

  const r = {
    meta: () => [200, {
      receiverTypes: catalog.RECEIVER_TYPES,
      categories: catalog.CATEGORIES,
      freeSizeCategories: [...catalog.FREE_SIZE_CATEGORIES].sort(),
      groups: catalog.GROUPS,
      groupSizes: catalog.GROUP_SIZES,
      conditions: catalog.CONDITIONS,
      urgency: Object.keys(catalog.URGENCY),
      aiPhotos: false,   // no Bedrock in the browser, and the simple parser can't read photos
      cities: Object.fromEntries(Object.entries(LOCALITIES).map(([c, locs]) => [c, Object.keys(locs).sort()])),
      locationProvider: 'built-in',
    }],

    stats: (event) => {
      // Overall counts (for ?city=, that city's) plus a per-city breakdown; old key names kept as aliases.
      const city = q(event).city;
      const needs = store.listNeeds({ city });
      const homes = store.listReceivers(city);
      const homeCity = Object.fromEntries(homes.map((h) => [h.receiverId, h.city]));
      const pledges = store.listPledges({ status: 'received' }).filter((p) => p.receiverId in homeCity);
      const out = impact(homes, needs, pledges);
      out.cities = {};
      for (const c of [...new Set(homes.map((h) => h.city).filter(Boolean))].sort()) {
        out.cities[c] = impact(homes.filter((h) => h.city === c), needs.filter((n) => n.city === c),
          pledges.filter((p) => homeCity[p.receiverId] === c));
      }
      Object.assign(out, { piecesStillNeeded: out.stillNeeded, piecesPledged: out.pledged, piecesReceived: out.received });
      out.tonight = forecast.view();
      return [200, out];
    },

    geocode: (event) => {
      const hit = geocode(q(event).q || '', q(event).city);
      if (!hit) throw new HttpError(404, "We couldn't find that place. Try a nearby locality name.");
      return [200, hit];
    },

    listReceivers: (event) => [200, store.listReceivers(q(event).city).map(publicReceiver)],

    createReceiver: (event, body) => {
      const name = vStr(body, 'name', true, 80);
      const rtype = vChoice(body, 'type', catalog.RECEIVER_TYPES);
      const city = vChoice(body, 'city', Object.keys(LOCALITIES));
      const locality = vStr(body, 'locality', true, 60);
      const address = vStr(body, 'address', true, 200);
      const phone = vStr(body, 'phone', true, 20);
      if (!PHONE_RE.test(phone)) throw new HttpError(400, 'Enter a 10 digit phone number.');
      const about = vStr(body, 'about', false, 300) || '';
      const darpanId = cleanDarpan(get(body, 'darpanId', null));
      const hoursRaw = get(body, 'dropoffHours', null);
      if (truthy(hoursRaw) && !isPlainObject(hoursRaw)) {
        throw new HttpError(400, 'dropoffHours must be an object like {"days": ["Mon"], "from": "10:00", "to": "18:00"}');
      }
      const hours = isPlainObject(hoursRaw) ? hoursRaw : {};
      const daysRaw = get(hours, 'days', null);
      const days = truthy(daysRaw) ? daysRaw : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      if (!Array.isArray(days) || !days.every((d) => DAYS.includes(d))) throw new HttpError(400, 'dropoffHours.days must be day names like Mon, Tue');
      const start = get(hours, 'from', '10:00');
      const end = get(hours, 'to', '18:00');
      if (!(TIME_RE.test(String(start)) && TIME_RE.test(String(end)) && start < end)) throw new HttpError(400, 'Drop-off hours must look like 10:00 to 18:00');
      let point = null;
      if (get(body, 'lat', null) !== null && get(body, 'lng', null) !== null) {
        try {
          point = [pyFloat(body.lat), pyFloat(body.lng)];
        } catch {
          throw new HttpError(400, 'lat and lng must be numbers');
        }
      }
      if (!point) point = localityPoint(city, locality);
      if (!point) {
        const hit = geocode(`${address}, ${locality}`, city);
        if (hit) point = [hit.lat, hit.lng];
      }
      if (!point) throw new HttpError(400, "We couldn't place this address on the map. Pick a locality from the list.");
      const key = tokenUrlsafe(18);
      const rec = {
        receiverId: newId('home'), name, type: rtype, city, locality,
        address, phone, about, lat: point[0], lng: point[1],
        dropoffHours: { days, from: start, to: end },
        darpanId, verified: false, createdAt: nowTs(), keyHash: hashKey(key),
      };
      store.putReceiver(rec);
      return [201, { receiver: publicReceiver(rec), homeKey: key }];
    },

    getReceiver: (event, body, params) => {
      const rec = store.getReceiver(params.rid);
      const needs = store.listNeeds({ receiverId: rec.receiverId });
      return [200, { ...publicReceiver(rec), needs }];
    },

    homeLogin: (event, body) => {
      const rid = vStr(body, 'receiverId');
      const key = vStr(body, 'homeKey');
      let home;
      try {
        home = store.getReceiver(rid);
      } catch (e) {
        if (e instanceof NotFound) throw new HttpError(401, "That home ID or key doesn't match.");
        throw e;
      }
      if (!compareDigest(hashKey(key), home.keyHash || '')) throw new HttpError(401, "That home ID or key doesn't match.");
      return [200, { ok: true, receiver: publicReceiver(home) }];
    },

    listNeeds: (event) => {
      const qs = q(event);
      const receivers = Object.fromEntries(store.listReceivers().map((x) => [x.receiverId, x]));
      const out = [];
      for (const n of store.listNeeds({ city: qs.city })) {
        if ((qs.status ?? 'open') !== 'all' && (n.status !== 'open' || n.remaining <= 0)) continue;
        if (qs.category && n.category !== qs.category) continue;
        if (qs.group && n.group !== qs.group) continue;
        const rec = receivers[n.receiverId];
        if (qs.type && (!rec || rec.type !== qs.type)) continue;
        out.push(needView(n, receivers));
      }
      const rank = { high: 0, medium: 1, low: 2 };
      out.sort((a, b) => (rank[a.urgency] ?? 3) - (rank[b.urgency] ?? 3) || b.createdAt - a.createdAt);
      return [200, out];
    },

    createNeed: (event, body, params) => {
      const home = checkHomeKey(event, params.rid);
      const item = validateItem(body);
      const urgency = vChoice(isPlainObject(body) ? body : {}, 'urgency', Object.keys(catalog.URGENCY), 'medium');
      const note = vStr(isPlainObject(body) ? body : {}, 'note', false, 200) || '';
      const t = nowTs();
      const need = {
        needId: newId('need'), receiverId: home.receiverId, city: home.city,
        category: item.category, group: item.group, size: item.size,
        needed: item.qty, remaining: item.qty, pledged: 0, received: 0,
        urgency, note, status: 'open', createdAt: t, updatedAt: t,
      };
      store.putNeed(need);
      return [201, need];
    },

    createNeedsBulk: (event, body, params) => {
      checkHomeKey(event, params.rid);
      const items = get(body, 'items', null);
      if (!Array.isArray(items) || !(items.length >= 1 && items.length <= 20)) throw new HttpError(400, "'items' must be a list of 1 to 20 needs");
      if (!items.every(isPlainObject)) throw new HttpError(400, "Each need in 'items' must be an object with category, group, size and qty");
      const created = [];
      for (const it of items) created.push(r.createNeed(event, it, params)[1]);
      return [201, created];
    },

    updateNeed: (event, body, params) => {
      checkHomeKey(event, params.rid);
      const status = vChoice(body, 'status', ['open', 'closed']);
      try {
        return [200, store.setNeedStatus(params.rid, params.nid, status)];
      } catch (e) {
        if (e instanceof Conflict) throw new HttpError(409, e.message);
        throw e;
      }
    },

    match: (event, body) => {
      const items = get(body, 'items', null);
      if (!Array.isArray(items) || !(items.length >= 1 && items.length <= 20)) throw new HttpError(400, "'items' must be a list of 1 to 20 things you have");
      const clean = items.map((i) => validateItem(i, 200, "thing in 'items'"));
      const originRaw = get(body, 'origin', null);
      if (truthy(originRaw) && !isPlainObject(originRaw)) throw new HttpError(400, "'origin' must be an object: {city, locality} or {lat, lng}");
      const origin = isPlainObject(originRaw) ? originRaw : {};
      let point;
      if ('lat' in origin && 'lng' in origin) {
        try {
          point = [pyFloat(origin.lat), pyFloat(origin.lng)];
        } catch {
          throw new HttpError(400, 'origin lat/lng must be numbers');
        }
      } else {
        point = localityPoint(origin.city, origin.locality);
        if (!point) throw new HttpError(400, 'Tell us where you are: pick a city and locality.');
      }
      const rawRadius = get(body, 'radiusKm', null);
      let radius;
      if (rawRadius === null || rawRadius === '') {
        radius = 15.0;
      } else {
        try {
          if (typeof rawRadius === 'boolean') throw new PyValueError('bool');
          radius = pyFloat(rawRadius);
        } catch {
          throw new HttpError(400, "'radiusKm' must be a number of kilometres");
        }
        if (!Number.isFinite(radius)) throw new HttpError(400, "'radiusKm' must be a number of kilometres");
      }
      radius = Math.max(1.0, Math.min(radius, 50.0));
      const results = match(store.listNeeds(), store.listReceivers(), clean, point, radius);
      for (const group of results) for (const m of group.matches) m.receiver = publicReceiver(m.receiver);
      return [200, { origin: { lat: point[0], lng: point[1] }, radiusKm: radius, results }];
    },

    createPledge: (event, body) => {
      const rid = vStr(body, 'receiverId');
      const nid = vStr(body, 'needId');
      const need = store.getNeed(rid, nid);
      const home = store.getReceiver(rid);
      if (need.status !== 'open') throw new HttpError(409, 'This home has closed this need. 0 left.', { remaining: 0 });
      const qty = vInt(body, 'qty', 1, 200);
      const condition = vChoice(body, 'condition', catalog.CONDITIONS, 'gently_used');
      const donorName = vStr(body, 'donorName', true, 60);
      const donorPhone = vStr(body, 'donorPhone', true, 20);
      if (!PHONE_RE.test(donorPhone)) throw new HttpError(400, 'Enter a 10 digit phone number so the home can reach you.');
      const handover = vChoice(body, 'handover', ['dropoff', 'pickup'], 'dropoff');
      let pickupAddress = null;
      if (handover === 'pickup') pickupAddress = vStr(body, 'pickupAddress', true, 200);
      const slotStart = vInt(body, 'slotStart', 0, 2 ** 40);
      const slotEnd = vInt(body, 'slotEnd', 0, 2 ** 40);
      const t = nowTs();
      if (!(t - 3600 <= slotStart && slotStart < slotEnd && slotEnd <= t + 8 * 86400)) throw new HttpError(400, 'Pick a time slot within the next 7 days.');
      // Python draws a random code; here we also avoid a code that is already open at this home.
      const open = new Set(store.listPledges({ receiverId: rid, status: 'pledged' }).map((x) => x.code));
      let code = pledgeCode();
      for (let i = 0; i < 20 && open.has(code); i++) code = pledgeCode();
      const p = {
        pledgeId: newId('pl'), code, receiverId: rid, needId: nid,
        homeName: home.name, category: need.category, group: need.group, size: need.size,
        qty, condition, donorName, donorPhone,
        handover, pickupAddress, slotStart, slotEnd,
        status: 'pledged', createdAt: t,
      };
      try {
        const [pledge, n] = store.createPledge(p);
        return [201, { pledge: publicPledge(pledge), need: n }];
      } catch (e) {
        if (e instanceof Conflict) throw new HttpError(409, e.message, { remaining: e.remaining });
        throw e;
      }
    },

    getPledge: (event, body, params) => {
      const p = donorPledge(params, q(event).code ?? '');
      const home = store.getReceiver(params.rid);
      const view = donorView(p, home);
      // Same rule as the Python API: the home's number goes only here, behind the donor's code, and
      // only while the pledge is open. publicReceiver() strips it everywhere else.
      if (p.status === 'pledged' && home.phone) view.receiver.phone = home.phone;
      return [200, view];
    },

    lookupPledges: (event, body) => {
      const items = get(body, 'items', null);
      if (!Array.isArray(items)) throw new HttpError(400, "'items' must be a list of {receiverId, pledgeId, code}");
      if (items.length > 50) throw new HttpError(400, 'Send at most 50 pledges at a time.');
      const homes = {};
      const seen = new Set();
      const out = [];
      for (const it of items) {
        if (!isPlainObject(it)) continue;
        const { receiverId: rid, pledgeId: pid } = it;
        if (!(typeof rid === 'string' && typeof pid === 'string' && ID_RE.test(rid) && ID_RE.test(pid))) continue;
        const k = `${rid}\u0000${pid}`;
        if (seen.has(k)) continue;
        let p;
        try {
          p = donorPledge({ rid, pid }, it.code);
          if (!homes[rid]) homes[rid] = store.getReceiver(rid);
        } catch (e) {
          if (e instanceof HttpError || e instanceof NotFound) continue;
          throw e;
        }
        seen.add(k); // only after a match, so a stale wrong code can't hide a good one
        out.push(donorView(p, homes[rid]));
      }
      return [200, { items: out }];
    },

    donorCancel: (event, body, params) => {
      donorPledge(params, get(body, 'code', ''));
      try {
        const [p, need] = store.settlePledge(params.rid, params.pid, 'released');
        return [200, { pledge: publicPledge(p), need }];
      } catch (e) {
        if (e instanceof Conflict) throw new HttpError(409, e.message);
        throw e;
      }
    },

    homePledges: (event, body, params) => {
      checkHomeKey(event, params.rid);
      return [200, store.listPledges({ receiverId: params.rid, status: q(event).status }).map(homePledge)];
    },

    photoUrl: (event, body, params) => {
      checkHomeKey(event, params.rid);
      const p = store.getPledge(params.rid, params.pid);
      if (p.status !== 'pledged') throw new HttpError(409, `This pledge is already ${p.status}.`);
      try {
        return [200, photos.makeUpload(params.rid, params.pid, get(body, 'contentType', null))];
      } catch (e) {
        if (e instanceof PhotoError) throw new HttpError(e.status, e.message);
        throw e;
      }
    },

    receive: (event, body, params) => {
      checkHomeKey(event, params.rid);
      const code = normCode(vStr(body, 'code', true, 12));
      const p = store.getPledge(params.rid, params.pid);
      if (!compareDigest(String(p.code), code)) throw new HttpError(403, CODE_MISMATCH);
      const extra = { ...(photoExtra(body, params.rid, params.pid) || {}), confirmedBy: 'code' };
      return settle(params.rid, params.pid, 'received', extra);
    },

    codePhotoUrl: (event, body, params) => {
      checkHomeKey(event, params.rid);
      const p = openPledgeByCode(params.rid, normCode(vStr(body, 'code', true, 12)));
      try {
        return [200, { ...photos.makeUpload(params.rid, p.pledgeId, get(body, 'contentType', null)), pledgeId: p.pledgeId }];
      } catch (e) {
        if (e instanceof PhotoError) throw new HttpError(e.status, e.message);
        throw e;
      }
    },

    release: (event, body, params) => {
      checkHomeKey(event, params.rid);
      return settle(params.rid, params.pid, 'released');
    },

    receiveByCode: (event, body, params) => {
      checkHomeKey(event, params.rid);
      const p = openPledgeByCode(params.rid, normCode(vStr(body, 'code', true, 12)));
      const extra = { ...(photoExtra(body, params.rid, p.pledgeId) || {}), confirmedBy: 'code' };
      return settle(params.rid, p.pledgeId, 'received', extra);
    },

    adminVerify: (event, body, params) => {
      if (!adminKey) throw new HttpError(404, `No route for POST ${event.rawPath}`);
      const given = event.headers['x-admin-key'] || '';
      if (!given || !compareDigest(hashKey(given), hashKey(adminKey))) throw new HttpError(401, 'Admin key is missing or wrong.');
      const verified = get(body, 'verified', true);
      if (typeof verified !== 'boolean') throw new HttpError(400, "'verified' must be true or false");
      store.getReceiver(params.rid);
      const fields = { verified, verifiedAt: verified ? nowTs() : null };
      return [200, { receiver: publicReceiver(store.updateReceiver(params.rid, fields)) }];
    },

    aiParseNeeds: (event, body) => {
      const text = vStr(body, 'text', true, 2000);
      return [200, parseNeeds(text)];
    },

    aiParseDonation: (event, body) => {
      const text = vStr(body, 'text', false, 2000);
      const image = get(body, 'imageBase64', null);
      const media = get(body, 'mediaType', 'image/jpeg');
      if (!text && !truthy(image)) throw new HttpError(400, 'Send a description or a photo.');
      if (truthy(image) && (typeof image !== 'string' || image.length > 5_000_000)) throw new HttpError(400, 'Photo is too large. Keep it under about 3 MB.');
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(media)) throw new HttpError(400, 'Photo must be JPEG, PNG or WebP.');
      return [200, parseDonation({ text, imageBase64: truthy(image) ? image : null })];
    },
  };

  const ID = `[${W}-]+`;
  const ROUTES = [
    ['GET', '/api/meta', r.meta],
    ['GET', '/api/stats', r.stats],
    ['GET', '/api/geocode', r.geocode],
    ['GET', '/api/receivers', r.listReceivers],
    ['POST', '/api/receivers', r.createReceiver],
    ['POST', '/api/auth/home', r.homeLogin],
    ['GET', `/api/receivers/(?<rid>${ID})`, r.getReceiver],
    ['POST', `/api/receivers/(?<rid>${ID})/needs`, r.createNeed],
    ['POST', `/api/receivers/(?<rid>${ID})/needs/bulk`, r.createNeedsBulk],
    ['PATCH', `/api/receivers/(?<rid>${ID})/needs/(?<nid>${ID})`, r.updateNeed],
    ['GET', `/api/receivers/(?<rid>${ID})/pledges`, r.homePledges],
    ['POST', `/api/receivers/(?<rid>${ID})/pledges/(?<pid>${ID})/photo-url`, r.photoUrl],
    ['POST', `/api/receivers/(?<rid>${ID})/pledges/(?<pid>${ID})/receive`, r.receive],
    ['POST', `/api/receivers/(?<rid>${ID})/pledges/(?<pid>${ID})/release`, r.release],
    ['POST', `/api/receivers/(?<rid>${ID})/receive-by-code`, r.receiveByCode],
    ['POST', `/api/receivers/(?<rid>${ID})/code-photo-url`, r.codePhotoUrl],
    ['GET', '/api/needs', r.listNeeds],
    ['POST', '/api/match', r.match],
    ['POST', '/api/pledges', r.createPledge],
    ['POST', '/api/pledges/lookup', r.lookupPledges],
    ['GET', `/api/pledges/(?<rid>${ID})/(?<pid>${ID})`, r.getPledge],
    ['POST', `/api/pledges/(?<rid>${ID})/(?<pid>${ID})/cancel`, r.donorCancel],
    ['POST', '/api/ai/parse-needs', r.aiParseNeeds],
    ['POST', '/api/ai/parse-donation', r.aiParseDonation],
    ['POST', `/api/admin/receivers/(?<rid>${ID})/verify`, r.adminVerify],
  ].map(([m, p, fn]) => [m, new RegExp(`^${p}/?$`, 'u'), fn]);

  // ---------------------------------------------------------------- handler

  const json = (status, body) => new Response(status === 204 ? null : JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json', ...CORS },
  });

  async function photoHandler(method, path, headers, rawBody) {
    const hit = PHOTO_PATH.exec(path);
    if (!hit || !['GET', 'PUT'].includes(method)) return json(404, { error: `No route for ${method} ${path}` });
    const key = hit[1];
    if (method === 'GET') {
      const got = photos.get(key);
      if (!got) return json(404, { error: 'Photo not found' });
      return new Response(got.blob, { status: 200, headers: { 'content-type': got.type, 'cache-control': 'private, max-age=3600', ...CORS } });
    }
    const blob = await toBlob(rawBody);
    if (blob.size > MAX_BYTES) return json(413, { error: 'Photo is too large. Keep it under 3 MB.' });
    try {
      await photos.put(key, blob, headers['content-type']);
    } catch (e) {
      if (e instanceof PhotoError) return json(e.status, { error: e.message });
      throw e;
    }
    return json(200, { ok: true, photoKey: key });
  }

  /** Answer one request: (url, init) like fetch, returns a Response. */
  async function handle(input, init = {}) {
    let url = input;
    let method = init.method;
    let rawHeaders = init.headers;
    let rawBody = init.body;
    if (typeof Request !== 'undefined' && input instanceof Request) {
      url = input.url;
      method = method || input.method;
      rawHeaders = rawHeaders || input.headers;
      if (rawBody === undefined && !['GET', 'HEAD'].includes(input.method)) rawBody = await input.blob();
    }
    method = (method || 'GET').toUpperCase();
    const u = new URL(String(url), 'http://garmahat.demo');
    const path = u.pathname;
    const headers = {};
    new Headers(rawHeaders || {}).forEach((v, k) => { headers[k.toLowerCase()] = v; });
    const query = {};
    for (const [k, v] of u.searchParams) if (v !== '') query[k] = v; // parse_qsl drops blanks; last wins
    const event = {
      rawPath: path, headers, requestContext: { http: { method } },
      queryStringParameters: Object.keys(query).length ? query : null,
    };

    runExpiry(store);
    if (method === 'OPTIONS') return json(204, {});
    if (path.startsWith('/api/local-photos/')) return photoHandler(method, path, headers, rawBody);

    let body = {};
    const text = await toText(rawBody);
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        return json(400, { error: 'Body must be JSON' });
      }
      if (!isPlainObject(body)) return json(400, { error: 'Body must be a JSON object' });
    }
    for (const [m, rx, fn] of ROUTES) {
      const hit = rx.exec(path);
      if (hit && m === method) {
        try {
          const [status, out] = fn(event, body, hit.groups || {});
          return json(status, out);
        } catch (e) {
          if (e instanceof HttpError) return json(e.status, { error: e.message, ...e.extra });
          if (e instanceof NotFound) return json(404, { error: e.message });
          // Bad input that slipped past validation: 400, as app.py does for TypeError/ValueError.
          // eslint-disable-next-line no-console
          console.error('[garmahat demo api]', e);
          return json(400, { error: "Some of the details sent aren't in the right form. Check them and try again." });
        }
      }
    }
    return json(404, { error: `No route for ${method} ${path}` });
  }

  return { fetch: handle, store, photos };
}

async function toText(body) {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') return body;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.text();
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return new TextDecoder().decode(body);
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return body.toString();
  return String(body);
}

async function toBlob(body) {
  if (body === undefined || body === null) return new Blob([]);
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body;
  if (typeof body === 'string') {
    // A text body carries bytes as latin-1 (same as the Python server).
    const bytes = new Uint8Array([...body].map((c) => c.charCodeAt(0) & 0xff));
    return new Blob([bytes]);
  }
  return new Blob([body]);
}
