// Compare the in-browser demo API (src/demo) with the Python local server, request by request.
//
//   cd backend && ADMIN_KEY=demo-admin QUIET=1 python3 local_server.py --port 3118 &
//   cd frontend && python3 -I scripts/parse_cases.py > /tmp/parse_cases.json
//   node scripts/parity.mjs --api http://127.0.0.1:3118 [--cases /tmp/parse_cases.json]
//
// Both sides start from the same seed. Ids, codes and timestamps are ignored; coordinates are
// compared to 5 decimals. Prints each difference and exits 1 if there are any.
import { readFileSync } from 'node:fs';
import { createDemo } from '../src/demo/runtime.js';
import { rulesParseDonation, rulesParseNeeds } from '../src/demo/parse.js';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const API = arg('--api', 'http://127.0.0.1:3118');
const CASES = arg('--cases', null);

const demo = createDemo({ storage: null });
const IGNORE = new Set(['needId', 'pledgeId', 'createdAt', 'updatedAt', 'settledAt', 'receivedAt', 'slotStart', 'slotEnd',
  'homeKey', 'verifiedAt', 'photoKey', 'photoUrl', 'uploadUrl', 'keyHash']);

async function call(side, method, path, { body, headers = {}, raw } = {}) {
  const init = { method, headers: { ...headers } };
  if (raw !== undefined) init.body = raw;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] = 'application/json';
  }
  const res = side === 'py' ? await fetch(API + path, init) : await demo.api.fetch(path, init);
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { _bytes: text.length }; }
  return { status: res.status, data };
}

function norm(v, key) {
  if (Array.isArray(v)) return v.map((x) => norm(x));
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (IGNORE.has(k)) continue;
      if (k === 'code' && typeof v[k] === 'string' && v[k] !== 'WM-2412') { out[k] = 'WM-****'; continue; }
      if (k === 'receiverId' && typeof v[k] === 'string' && !/^home_[a-z_]+$/.test(v[k])) { out[k] = 'home_*'; continue; }
      out[k] = norm(v[k], k);
    }
    return out;
  }
  if (typeof v === 'number' && (key === 'lat' || key === 'lng')) return Number(v.toFixed(5));
  if (typeof v === 'string') return v.replace(/WM-\d{4}/g, (c) => (c === 'WM-2412' ? c : 'WM-****'));
  return v;
}

function diff(a, b, path = '') {
  const out = [];
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${path}: length py ${a.length} vs js ${b.length}`);
    for (let i = 0; i < Math.min(a.length, b.length); i++) out.push(...diff(a[i], b[i], `${path}[${i}]`));
  } else if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a)) out.push(`${path}.${k}: only in js (${JSON.stringify(b[k]).slice(0, 80)})`);
      else if (!(k in b)) out.push(`${path}.${k}: only in py (${JSON.stringify(a[k]).slice(0, 80)})`);
      else out.push(...diff(a[k], b[k], `${path}.${k}`));
    }
  } else if (JSON.stringify(a) !== JSON.stringify(b)) {
    out.push(`${path}: py ${JSON.stringify(a)?.slice(0, 120)} vs js ${JSON.stringify(b)?.slice(0, 120)}`);
  }
  return out;
}

let checks = 0;
const problems = [];
async function same(label, method, path, opts) {
  const pathFor = (side) => (typeof path === 'function' ? path(side) : path);
  const optsFor = (side) => (typeof opts === 'function' ? opts(side) : opts);
  const one = async (side) => call(side, method, await pathFor(side), await optsFor(side));
  const [py, js] = await Promise.all([one('py'), one('js')]);
  checks += 1;
  const d = diff({ status: py.status, body: norm(py.data) }, { status: js.status, body: norm(js.data) });
  if (d.length) problems.push({ label, d });
  return { py: py.data, js: js.data };
}

// ids differ per side (random in Python), so look them up on each side
const ids = { py: {}, js: {} };
async function needId(side, rid, category, group, size) {
  const k = `${rid}|${category}|${group}|${size}`;
  if (!ids[side][k]) {
    const { data } = await call(side, 'GET', `/api/receivers/${rid}`);
    ids[side][k] = data.needs.find((n) => n.category === category && n.group === group && n.size === size).needId;
  }
  return ids[side][k];
}

const HK = (rid) => ({ 'x-home-key': `demo-key-${rid}` });
const now = Math.floor(Date.now() / 1000);
const slot = { slotStart: now + 7200, slotEnd: now + 10800 };
const donor = { donorName: 'Parity Tester', donorPhone: '+91 98450 99999', condition: 'new', handover: 'dropoff' };

// --------------------------------------------------------------------------- requests
await same('meta', 'GET', '/api/meta');
await same('stats', 'GET', '/api/stats');
await same('stats Mysuru', 'GET', '/api/stats?city=Mysuru');
await same('receivers Bengaluru', 'GET', '/api/receivers?city=Bengaluru');
await same('receiver chamundi', 'GET', '/api/receivers/home_chamundi');
await same('receiver missing', 'GET', '/api/receivers/home_nope');
await same('needs Mysuru jackets', 'GET', '/api/needs?city=Mysuru&category=jacket');
await same('needs all orphanage', 'GET', '/api/needs?status=all&type=orphanage');
await same('geocode', 'GET', '/api/geocode?q=gokulam&city=Mysuru');
await same('geocode miss', 'GET', '/api/geocode?q=atlantis');
await same('match 3 L jackets', 'POST', '/api/match', { body: { items: [{ category: 'jacket', group: 'men', size: 'L', qty: 3 }], origin: { city: 'Mysuru', locality: 'Saraswathipuram' } } });
await same('match mixed lat/lng', 'POST', '/api/match', { body: { items: [{ category: 'blanket', group: 'any', qty: 5 }, { category: 'sweater', group: 'girls', size: '8-10y', qty: 2 }, { category: 'socks', group: 'boys', size: 'L', qty: 9 }], origin: { lat: 12.97, lng: 77.6 }, radiusKm: 30 } });
await same('match bad item', 'POST', '/api/match', { body: { items: [{ category: 'saree', group: 'men', qty: 1 }], origin: { city: 'Mysuru', locality: 'Gokulam' } } });
await same('match no origin', 'POST', '/api/match', { body: { items: [{ category: 'shawl', group: 'any', qty: 1 }] } });
await same('match empty', 'POST', '/api/match', { body: { items: [] } });
await same('login ok', 'POST', '/api/auth/home', { body: { receiverId: 'home_chamundi', homeKey: 'demo-key-home_chamundi' } });
await same('login bad', 'POST', '/api/auth/home', { body: { receiverId: 'home_chamundi', homeKey: 'nope' } });
await same('login missing', 'POST', '/api/auth/home', { body: { receiverId: 'home_chamundi' } });

const chamL = async (side) => needId(side, 'home_chamundi', 'jacket', 'men', 'L');
const pledgeBody = async (side, extra) => ({ body: { receiverId: 'home_chamundi', needId: await chamL(side), qty: 3, ...donor, ...slot, ...extra } });
const pre = { py: {}, js: {} };
for (const side of ['py', 'js']) {
  pre[side].badPhone = await pledgeBody(side, { donorPhone: '12' });
  pre[side].badSlot = await pledgeBody(side, { slotStart: now + 9 * 86400, slotEnd: now + 9 * 86400 + 3600 });
  pre[side].qty0 = await pledgeBody(side, { qty: 0 });
  pre[side].qtyStr = await pledgeBody(side, { qty: 'three' });
  pre[side].noName = await pledgeBody(side, { donorName: '  ' });
  pre[side].pickup = await pledgeBody(side, { handover: 'pickup' });
  pre[side].tooMany = await pledgeBody(side, { qty: 4 });
  pre[side].ok = await pledgeBody(side, {});
}
for (const k of ['badPhone', 'badSlot', 'qty0', 'qtyStr', 'noName', 'pickup', 'tooMany']) {
  await same(`pledge ${k}`, 'POST', '/api/pledges', (side) => pre[side][k]);
}
const won = await same('pledge last 3', 'POST', '/api/pledges', (side) => pre[side].ok);
await same('pledge race lost', 'POST', '/api/pledges', (side) => pre[side].ok);
await same('pledge missing need', 'POST', '/api/pledges', { body: { receiverId: 'home_chamundi', needId: 'need_x', qty: 1, ...donor, ...slot } });

const wp = { py: won.py.pledge, js: won.js.pledge };
await same('get pledge', 'GET', (side) => `/api/pledges/home_chamundi/${wp[side].pledgeId}?code=${wp[side].code.slice(3)}`);
await same('get pledge bad code', 'GET', (side) => `/api/pledges/home_chamundi/${wp[side].pledgeId}?code=WM-0000`);
await same('cancel pledge', 'POST', (side) => `/api/pledges/home_chamundi/${wp[side].pledgeId}/cancel`, (side) => ({ body: { code: wp[side].code } }));
await same('cancel again', 'POST', (side) => `/api/pledges/home_chamundi/${wp[side].pledgeId}/cancel`, (side) => ({ body: { code: wp[side].code } }));

await same('receive-by-code no key', 'POST', '/api/receivers/home_chamundi/receive-by-code', { body: { code: 'WM-2412' } });
await same('receive-by-code unknown', 'POST', '/api/receivers/home_chamundi/receive-by-code', { body: { code: '9999' }, headers: HK('home_chamundi') });
const rec = await same('receive-by-code WM-2412', 'POST', '/api/receivers/home_chamundi/receive-by-code', { body: { code: ' 2412 ' }, headers: HK('home_chamundi') });
const rp = { py: rec.py.pledge, js: rec.js.pledge };
await same('receipt', 'GET', (side) => `/api/pledges/home_chamundi/${rp[side].pledgeId}?code=WM-2412`);
await same('lookup', 'POST', '/api/pledges/lookup', (side) => ({ body: { items: [
  { receiverId: 'home_chamundi', pledgeId: rp[side].pledgeId, code: 'WM-2412' },
  { receiverId: 'home_chamundi', pledgeId: rp[side].pledgeId, code: 'WM-2412' },
  { receiverId: 'home_chamundi', pledgeId: wp[side].pledgeId, code: 'WM-0001' },
  { receiverId: '../x', pledgeId: 'y', code: 'WM-1' }, 'junk',
] } }));
await same('lookup bad', 'POST', '/api/pledges/lookup', { body: { items: 'no' } });
await same('home pledges', 'GET', '/api/receivers/home_chamundi/pledges', { headers: HK('home_chamundi') });
await same('home pledges pledged', 'GET', '/api/receivers/home_chamundi/pledges?status=pledged', { headers: HK('home_chamundi') });

// a photo on the 2-jacket pledge (Farah S)
const open = {};
for (const side of ['py', 'js']) {
  const { data } = await call(side, 'GET', '/api/receivers/home_chamundi/pledges?status=pledged', { headers: HK('home_chamundi') });
  open[side] = data.find((p) => p.donorName === 'Farah S');
}
await same('photo-url bad type', 'POST', (side) => `/api/receivers/home_chamundi/pledges/${open[side].pledgeId}/photo-url`, { body: { contentType: 'image/gif' }, headers: HK('home_chamundi') });
const up = await same('photo-url', 'POST', (side) => `/api/receivers/home_chamundi/pledges/${open[side].pledgeId}/photo-url`, { body: { contentType: 'image/png' }, headers: HK('home_chamundi') });
const png = Uint8Array.from(Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5e2b0640000000049454e44ae426082', 'hex'));
await same('photo put wrong bytes', 'PUT', (side) => up[side].uploadUrl, { raw: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), headers: { 'content-type': 'image/png' } });
await same('photo put', 'PUT', (side) => up[side].uploadUrl, { raw: png, headers: { 'content-type': 'image/png' } });
await same('photo get', 'GET', (side) => up[side].uploadUrl);
await same('receive with foreign photo', 'POST', (side) => `/api/receivers/home_chamundi/pledges/${open[side].pledgeId}/receive`, { body: { photoKey: 'photos/x/y/0123456789abcdef0123456789abcdef.png' }, headers: HK('home_chamundi') });
await same('receive with photo', 'POST', (side) => `/api/receivers/home_chamundi/pledges/${open[side].pledgeId}/receive`, (side) => ({ body: { photoKey: up[side].photoKey }, headers: HK('home_chamundi') }));
await same('receive again', 'POST', (side) => `/api/receivers/home_chamundi/pledges/${open[side].pledgeId}/receive`, { body: {}, headers: HK('home_chamundi') });

// homes and needs
const home = { name: 'Parity Home', type: 'ngo', city: 'Mysuru', locality: 'Hinkal', address: '1st Cross', phone: '9876543210', darpanId: 'ka/2020 - 1234567', dropoffHours: { days: ['Sat'], from: '09:00', to: '12:00' } };
await same('register bad phone', 'POST', '/api/receivers', { body: { ...home, phone: '123' } });
await same('register bad darpan', 'POST', '/api/receivers', { body: { ...home, darpanId: 'KA-12' } });
await same('register bad hours', 'POST', '/api/receivers', { body: { ...home, dropoffHours: { from: '18:00', to: '10:00' } } });
await same('register bad city', 'POST', '/api/receivers', { body: { ...home, city: 'Delhi' } });
await same('register unknown locality, address hit', 'POST', '/api/receivers', { body: { ...home, locality: 'Somewhere', address: 'near Gokulam park' } });
await same('register', 'POST', '/api/receivers', { body: home });
await same('need no key', 'POST', '/api/receivers/home_neralu/needs', { body: { category: 'shawl', group: 'any', qty: 3 } });
await same('need bad size', 'POST', '/api/receivers/home_neralu/needs', { body: { category: 'jacket', group: 'boys', size: 'L', qty: 3 }, headers: HK('home_neralu') });
await same('need ok', 'POST', '/api/receivers/home_neralu/needs', { body: { category: 'jacket', group: 'boys', size: '5-7y', qty: 9, urgency: 'high', note: ' warm ' }, headers: HK('home_neralu') });
await same('needs bulk', 'POST', '/api/receivers/home_neralu/needs/bulk', { body: { items: [{ category: 'socks', group: 'any', size: 'XL', qty: 2 }, { category: 'thermal', group: 'women', size: 'M', qty: 501 }] }, headers: HK('home_neralu') });
await same('needs bulk ok', 'POST', '/api/receivers/home_neralu/needs/bulk', { body: { items: [{ category: 'socks', group: 'any', size: 'XL', qty: 2 }] }, headers: HK('home_neralu') });
await same('close need', 'PATCH', async (side) => `/api/receivers/home_neralu/needs/${await needId(side, 'home_neralu', 'shawl', 'any', 'Free')}`, { body: { status: 'closed' }, headers: HK('home_neralu') });
await same('admin no key', 'POST', '/api/admin/receivers/home_bechcha/verify', { body: {} });
await same('admin verify', 'POST', '/api/admin/receivers/home_bechcha/verify', { body: { verified: true }, headers: { 'x-admin-key': 'demo-admin' } });
await same('parse needs', 'POST', '/api/ai/parse-needs', { body: { text: 'urgent: 12 gents jackets 40, 2 dozen kambal, sweaters for kids 6 yrs' } });
await same('parse needs empty', 'POST', '/api/ai/parse-needs', { body: { text: '' } });
await same('parse donation', 'POST', '/api/ai/parse-donation', { body: { text: 'a coat, 3 mufflers and two pairs of socks' } });
await same('parse donation photo only', 'POST', '/api/ai/parse-donation', { body: { imageBase64: 'iVBORw0KGgo=', mediaType: 'image/png' } });
await same('parse donation bad media', 'POST', '/api/ai/parse-donation', { body: { text: 'x', mediaType: 'image/gif' } });
await same('stats after', 'GET', '/api/stats');
await same('bad json', 'POST', '/api/match', { raw: '{oops', headers: { 'content-type': 'application/json' } });
await same('array body', 'POST', '/api/match', { body: [1] });
await same('no route', 'GET', '/api/nothing');
await same('wrong method', 'PATCH', '/api/meta');

// --------------------------------------------------------------------------- parser cases
let parseChecks = 0;
if (CASES) {
  for (const c of JSON.parse(readFileSync(CASES, 'utf8'))) {
    parseChecks += 2;
    const d1 = diff(c.needs, rulesParseNeeds(c.text), 'needs');
    const d2 = diff(c.donation, rulesParseDonation(c.text), 'donation');
    if (d1.length || d2.length) problems.push({ label: `parse ${JSON.stringify(c.text).slice(0, 70)}`, d: [...d1, ...d2] });
  }
}

console.log(`${checks} API requests and ${parseChecks} parser cases compared.`);
if (!problems.length) {
  console.log('No differences.');
} else {
  for (const p of problems) {
    console.log(`\n${p.label}`);
    for (const line of p.d.slice(0, 12)) console.log(`  ${line}`);
  }
  process.exitCode = 1;
}
