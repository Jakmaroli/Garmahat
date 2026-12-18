// @vitest-environment node
// Parity checks for the in-browser demo API against what backend/src/app.py promises.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDemo, simCandidates, simulateOnce } from './runtime.js';
import { clock } from './util.js';

let demo;
const realNow = clock.now;

async function call(method, path, { body, key, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (key) h['x-home-key'] = key;
  const res = await demo.api.fetch(path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  expect(res).toBeInstanceOf(Response);
  return { status: res.status, data: res.status === 204 ? null : await res.json() };
}
const hk = (rid) => `demo-key-${rid}`;
const nowS = () => Math.floor(clock.now() / 1000);
const slot = () => ({ slotStart: nowS() + 3600, slotEnd: nowS() + 7200 });
const donor = { donorName: 'Asha K', donorPhone: '+91 98450 12345', condition: 'gently_used', handover: 'dropoff' };

async function needOf(rid, category, group, size) {
  const { data } = await call('GET', `/api/receivers/${rid}`);
  return data.needs.find((n) => n.category === category && n.group === group && n.size === size);
}

function invariantHolds() {
  return demo.store.listNeeds().every((n) => n.needed === n.remaining + n.pledged + n.received);
}

beforeEach(() => {
  clock.now = realNow;
  demo = createDemo({ storage: null });
});
afterEach(() => {
  clock.now = realNow;
});

describe('seed', () => {
  it('has the same 16 homes and the demo hooks', async () => {
    const { data: homes } = await call('GET', '/api/receivers');
    expect(homes).toHaveLength(16);
    expect(homes.every((h) => !('phone' in h) && !('keyHash' in h))).toBe(true);
    const jackets = await needOf('home_chamundi', 'jacket', 'men', 'L');
    expect(jackets).toMatchObject({ needed: 12, remaining: 3, pledged: 5, received: 4 });
    const { data: pledges } = await call('GET', '/api/receivers/home_chamundi/pledges?status=pledged', { key: hk('home_chamundi') });
    expect(pledges.some((p) => p.donorName === 'Rahul M')).toBe(true);
    expect(pledges.every((p) => !('code' in p))).toBe(true);
    expect(invariantHolds()).toBe(true);
  });

  it('reports stats with a per-city breakdown', async () => {
    const { data } = await call('GET', '/api/stats');
    expect(data).toMatchObject({ homes: 16, piecesStillNeeded: data.stillNeeded, piecesPledged: data.pledged, piecesReceived: data.received });
    expect(Object.keys(data.cities)).toEqual(['Bengaluru', 'Mysuru']);
    expect(data.deliveredPledges).toBe(4);
  });
});

describe('match', () => {
  it("finds Chamundi first for 3 men's L jackets from Saraswathipuram", async () => {
    const { status, data } = await call('POST', '/api/match', {
      body: { items: [{ category: 'jacket', group: 'men', size: 'L', qty: 3 }], origin: { city: 'Mysuru', locality: 'Saraswathipuram' } },
    });
    expect(status).toBe(200);
    expect(data.radiusKm).toBe(15);
    const top = data.results[0].matches[0];
    expect(top.receiver.name).toBe('Chamundi Night Shelter');
    expect(top).toMatchObject({ fit: 'exact', suggestedQty: 3 });
    expect(top.need.remaining).toBe(3);
    expect(top.receiver).not.toHaveProperty('phone');
  });

  it('copies the validation messages', async () => {
    const bad = (body) => call('POST', '/api/match', { body });
    expect((await bad({ items: [] })).data.error).toBe("'items' must be a list of 1 to 20 things you have");
    expect((await bad({ items: [{ category: 'jacket', group: 'men', qty: 1 }], origin: { city: 'Mysuru', locality: 'Gokulam' } })).data.error)
      .toBe('Pick a size for jackets.');
    expect((await bad({ items: [{ category: 'shawl', group: 'any', qty: 1 }] })).data.error).toBe('Tell us where you are: pick a city and locality.');
    expect((await bad({ items: [{ category: 'shawl', group: 'any', qty: 1 }], origin: { lat: 12.3, lng: 76.6 }, radiusKm: 'far' })).data.error)
      .toBe("'radiusKm' must be a number of kilometres");
  });
});

describe('pledges', () => {
  it('lets exactly one of two donors take the last 3 jackets', async () => {
    const need = await needOf('home_chamundi', 'jacket', 'men', 'L');
    const body = { receiverId: 'home_chamundi', needId: need.needId, qty: 3, ...donor, ...slot() };
    const [a, b] = await Promise.all([call('POST', '/api/pledges', { body }), call('POST', '/api/pledges', { body })]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([201, 409]);
    const lost = a.status === 409 ? a : b;
    expect(lost.data).toEqual({ error: 'Someone pledged first. Fewer pieces are still needed.', remaining: 0 });
    const won = a.status === 201 ? a : b;
    expect(won.data.pledge.code).toMatch(/^WM-\d{4}$/);
    expect(won.data.pledge).not.toHaveProperty('donorPhone');
    expect(won.data.pledge.hasPhoto).toBe(false);
    expect(won.data.need.remaining).toBe(0);
  });

  it('20 concurrent pledges for 9 pieces: exactly 9 succeed', async () => {
    const { data: need } = await call('POST', '/api/receivers/home_neralu/needs', {
      key: hk('home_neralu'), body: { category: 'jacket', group: 'women', size: 'M', qty: 9, urgency: 'high' },
    });
    expect(need).toMatchObject({ needed: 9, remaining: 9, status: 'open' });
    const body = { receiverId: 'home_neralu', needId: need.needId, qty: 1, ...donor, ...slot() };
    const results = await Promise.all(Array.from({ length: 20 }, () => call('POST', '/api/pledges', { body })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(9);
    const lost = results.filter((r) => r.status === 409);
    expect(lost).toHaveLength(11);
    expect(lost.every((r) => r.data.remaining === 0)).toBe(true);
    expect(await needOf('home_neralu', 'jacket', 'women', 'M')).toMatchObject({ remaining: 0, pledged: 9 });
    expect(invariantHolds()).toBe(true);
  });

  it('20 concurrent pledges of 2 for 9 pieces: 4 succeed, 1 left', async () => {
    const { data: need } = await call('POST', '/api/receivers/home_neralu/needs', {
      key: hk('home_neralu'), body: { category: 'thermal', group: 'women', size: 'S', qty: 9 },
    });
    const body = { receiverId: 'home_neralu', needId: need.needId, qty: 2, ...donor, ...slot() };
    const results = await Promise.all(Array.from({ length: 20 }, () => call('POST', '/api/pledges', { body })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(4);
    expect(results.filter((r) => r.status === 409).every((r) => r.data.remaining === 1)).toBe(true);
    expect(invariantHolds()).toBe(true);
  });

  it('copies the pledge validation messages and order', async () => {
    const need = await needOf('home_hiriyara', 'shawl', 'any', 'Free');
    const base = { receiverId: 'home_hiriyara', needId: need.needId, qty: 2, ...donor, ...slot() };
    const err = async (extra) => (await call('POST', '/api/pledges', { body: { ...base, ...extra } })).data.error;
    expect(await err({ donorPhone: '12345' })).toBe('Enter a 10 digit phone number so the home can reach you.');
    expect(await err({ qty: 0 })).toBe("'qty' must be between 1 and 200");
    expect(await err({ qty: 'two' })).toBe("'qty' must be a whole number");
    expect(await err({ donorName: ' ' })).toBe("'donorName' is required");
    expect(await err({ handover: 'pickup' })).toBe("'pickupAddress' is required");
    expect(await err({ condition: 'old' })).toBe("'condition' must be one of: new, gently_used");
    expect(await err({ slotStart: nowS() + 9 * 86400, slotEnd: nowS() + 9 * 86400 + 60 })).toBe('Pick a time slot within the next 7 days.');
    const missing = await call('POST', '/api/pledges', { body: { ...base, needId: 'need_nope' } });
    expect(missing).toEqual({ status: 404, data: { error: 'need not found' } });
    expect(await err({ qty: 99 })).toBe('Someone pledged first. Fewer pieces are still needed.');
  });

  it('lets a donor see and cancel a pledge with its code only', async () => {
    const need = await needOf('home_mallige', 'blanket', 'any', 'Free');
    const { data } = await call('POST', '/api/pledges', { body: { receiverId: 'home_mallige', needId: need.needId, qty: 5, ...donor, ...slot() } });
    const { pledgeId, code } = data.pledge;
    expect((await call('GET', `/api/pledges/home_mallige/${pledgeId}?code=WM-0000`)).status).toBe(403);
    const seen = await call('GET', `/api/pledges/home_mallige/${pledgeId}?code=${code.slice(3)}`);
    expect(seen.status).toBe(200);
    expect(seen.data).not.toHaveProperty('receipt');
    const cancel = await call('POST', `/api/pledges/home_mallige/${pledgeId}/cancel`, { body: { code } });
    expect(cancel.data.pledge.status).toBe('released');
    expect(cancel.data.need.remaining).toBe(need.remaining);
    expect((await call('POST', `/api/pledges/home_mallige/${pledgeId}/cancel`, { body: { code } })).data)
      .toEqual({ error: 'This pledge is already released.' });
  });
});

describe('handover', () => {
  it('receive-by-code WM-2412 produces a receipt the donor can see', async () => {
    const noKey = await call('POST', '/api/receivers/home_chamundi/receive-by-code', { body: { code: 'WM-2412' } });
    expect(noKey).toEqual({ status: 401, data: { error: "This home's key is missing or wrong." } });
    const before = await needOf('home_chamundi', 'jacket', 'men', 'L');
    const { status, data } = await call('POST', '/api/receivers/home_chamundi/receive-by-code', { key: hk('home_chamundi'), body: { code: ' 2412' } });
    expect(status).toBe(200);
    expect(data.pledge).toMatchObject({ status: 'received', donorName: 'Rahul M', confirmedBy: 'code' });
    expect(data.pledge).not.toHaveProperty('code');
    expect(data.pledge.donorPhone).toBeTruthy();
    expect(data.need).toMatchObject({ received: before.received + 3, pledged: before.pledged - 3, remaining: before.remaining });
    const view = await call('GET', `/api/pledges/home_chamundi/${data.pledge.pledgeId}?code=WM-2412`);
    expect(view.data.receipt).toMatchObject({
      code: 'WM-2412', homeName: 'Chamundi Night Shelter', homeVerified: true, qty: 3,
      category: 'jacket', group: 'men', size: 'L', city: 'Mysuru', locality: 'Nazarbad',
    });
    expect(typeof view.data.receipt.receivedAt).toBe('number');
    const again = await call('POST', '/api/receivers/home_chamundi/receive-by-code', { key: hk('home_chamundi'), body: { code: 'WM-2412' } });
    expect(again).toEqual({ status: 404, data: { error: 'No open pledge with code WM-2412 at this home.' } });
  });

  it('takes a handover photo and shows it on the receipt', async () => {
    const byCode = await call('POST', '/api/receivers/home_chamundi/code-photo-url', { key: hk('home_chamundi'), body: { code: '2412', contentType: 'image/png' } });
    expect(byCode.status).toBe(200);
    const pl = { pledgeId: byCode.data.pledgeId };
    const bad = await call('POST', `/api/receivers/home_chamundi/pledges/${pl.pledgeId}/photo-url`, { key: hk('home_chamundi'), body: { contentType: 'image/gif' } });
    expect(bad).toEqual({ status: 400, data: { error: 'Photo must be JPEG, PNG or WebP.' } });
    const { data: up } = await call('POST', `/api/receivers/home_chamundi/pledges/${pl.pledgeId}/photo-url`, { key: hk('home_chamundi'), body: { contentType: 'image/png' } });
    expect(up).toMatchObject({ method: 'PUT', headers: { 'content-type': 'image/png' }, expiresIn: 300 });
    expect(up.uploadUrl).toBe(`/api/local-photos/${up.photoKey}`);
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5]);
    const wrong = await demo.api.fetch(up.uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: new Blob([bytes]) });
    expect(wrong.status).toBe(400);
    const put = await demo.api.fetch(up.uploadUrl, { method: 'PUT', headers: { 'content-type': 'image/png' }, body: new Blob([bytes], { type: 'image/png' }) });
    expect(await put.json()).toEqual({ ok: true, photoKey: up.photoKey });
    const got = await demo.api.fetch(up.uploadUrl);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);
    const { data } = await call('POST', '/api/receivers/home_chamundi/receive-by-code', { key: hk('home_chamundi'), body: { code: 'WM-2412', photoKey: up.photoKey } });
    expect(data.pledge.photoUrl).toMatch(/^(blob|data):/);
    const view = await call('GET', `/api/pledges/home_chamundi/${pl.pledgeId}?code=WM-2412`);
    expect(view.data.pledge.hasPhoto).toBe(true);
    expect(view.data.pledge).not.toHaveProperty('photoKey');
    expect(view.data.receipt.photoUrl).toBe(data.pledge.photoUrl);
  });

  it('lookup returns {items: [{pledge, receiver, receipt?}]} and skips bad entries', async () => {
    const rec = await call('POST', '/api/receivers/home_chamundi/receive-by-code', { key: hk('home_chamundi'), body: { code: 'WM-2412' } });
    const pid = rec.data.pledge.pledgeId;
    const { status, data } = await call('POST', '/api/pledges/lookup', { body: { items: [
      { receiverId: 'home_chamundi', pledgeId: pid, code: 'WM-9999' },
      { receiverId: 'home_chamundi', pledgeId: pid, code: 'WM-2412' },
      { receiverId: 'home_chamundi', pledgeId: pid, code: 'WM-2412' },
      { receiverId: '../etc', pledgeId: 'x', code: 'WM-1' }, 7,
    ] } });
    expect(status).toBe(200);
    expect(data.items).toHaveLength(1);
    expect(Object.keys(data.items[0]).sort()).toEqual(['pledge', 'receipt', 'receiver']);
    expect(data.items[0].pledge).not.toHaveProperty('donorPhone');
    expect(data.items[0].receiver).not.toHaveProperty('phone');
    expect((await call('POST', '/api/pledges/lookup', { body: { items: 'x' } })).data.error)
      .toBe("'items' must be a list of {receiverId, pledgeId, code}");
  });
});

describe('homes, admin and expiry', () => {
  it('registers a home and signs it in with the key shown once', async () => {
    const body = { name: 'Test Home', type: 'ngo', city: 'Mysuru', locality: 'Hinkal', address: '1st Cross', phone: '9876543210', darpanId: 'ka / 2020 - 1234567' };
    expect((await call('POST', '/api/receivers', { body: { ...body, phone: '12' } })).data.error).toBe('Enter a 10 digit phone number.');
    expect((await call('POST', '/api/receivers', { body: { ...body, darpanId: 'KA12' } })).data.error).toBe('Enter the NGO Darpan ID like KA/2019/0123456.');
    const { status, data } = await call('POST', '/api/receivers', { body });
    expect(status).toBe(201);
    expect(data.receiver).toMatchObject({ darpanId: 'KA/2020/1234567', verified: false, dropoffHours: { days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], from: '10:00', to: '18:00' } });
    expect(data.homeKey).toMatch(/^[\w-]{24}$/);
    const login = await call('POST', '/api/auth/home', { body: { receiverId: data.receiver.receiverId, homeKey: data.homeKey } });
    expect(login.data.ok).toBe(true);
    expect((await call('POST', '/api/auth/home', { body: { receiverId: 'home_nope', homeKey: 'x' } })).data.error).toBe("That home ID or key doesn't match.");
  });

  it('verifies a home with the demo admin key', async () => {
    expect((await call('POST', '/api/admin/receivers/home_bechcha/verify', { body: {}, headers: { 'x-admin-key': 'wrong' } })).status).toBe(401);
    const { data } = await call('POST', '/api/admin/receivers/home_bechcha/verify', { body: { verified: true }, headers: { 'x-admin-key': 'demo-admin' } });
    expect(data.receiver.verified).toBe(true);
  });

  it('expires a pledge 24 h after its slot and puts the pieces back', async () => {
    const need = await needOf('home_spandana', 'blanket', 'any', 'Free');
    const { data } = await call('POST', '/api/pledges', { body: { receiverId: 'home_spandana', needId: need.needId, qty: 7, ...donor, ...slot() } });
    expect(data.need.remaining).toBe(need.remaining - 7);
    const start = clock.now();
    clock.now = () => start + 27 * 3600 * 1000;
    const after = await needOf('home_spandana', 'blanket', 'any', 'Free');
    expect(after.remaining).toBe(need.remaining);
    const view = await call('GET', `/api/pledges/home_spandana/${data.pledge.pledgeId}?code=${data.pledge.code}`);
    expect(view.data.pledge.status).toBe('expired');
    expect(invariantHolds()).toBe(true);
  });

  it('answers OPTIONS, unknown routes and bad bodies like the Python handler', async () => {
    expect((await call('OPTIONS', '/api/meta')).status).toBe(204);
    expect(await call('GET', '/api/nope')).toEqual({ status: 404, data: { error: 'No route for GET /api/nope' } });
    const res = await demo.api.fetch('/api/match', { method: 'POST', body: '{nope' });
    expect(await res.json()).toEqual({ error: 'Body must be JSON' });
  });
});

describe('persistence and simulated donors', () => {
  it('saves to storage, survives a reload, and resets', async () => {
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
    demo = createDemo({ storage });
    const need = await needOf('home_tangali', 'blanket', 'any', 'Free');
    await call('POST', '/api/pledges', { body: { receiverId: 'home_tangali', needId: need.needId, qty: 4, ...donor, ...slot() } });
    await Promise.resolve();
    expect(JSON.parse(mem.get('garmahat.demo.v1')).v).toBe(1);
    demo = createDemo({ storage });
    expect(demo.fresh).toBe(false);
    expect((await needOf('home_tangali', 'blanket', 'any', 'Free')).remaining).toBe(need.remaining - 4);
    demo.reset();
    expect((await needOf('home_tangali', 'blanket', 'any', 'Free')).remaining).toBe(need.remaining);
  });

  it('keeps working when storage throws', async () => {
    const storage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    demo = createDemo({ storage });
    const { status } = await call('GET', '/api/stats');
    expect(status).toBe(200);
  });

  it("other donors never take Chamundi's last 3 jackets and keep the counts whole", async () => {
    expect(simCandidates(demo.store).some((n) => n.receiverId === 'home_chamundi' && n.category === 'jacket' && n.size === 'L' && n.group === 'men')).toBe(false);
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 30; i++) {
      const out = await simulateOnce(demo, rand);
      expect(out.pledge.qty).toBeGreaterThanOrEqual(1);
      expect(out.pledge.qty).toBeLessThanOrEqual(2);
    }
    expect((await needOf('home_chamundi', 'jacket', 'men', 'L')).remaining).toBe(3);
    expect(invariantHolds()).toBe(true);
  });
});

describe("the home's phone", () => {
  // The sample donor's open pledge, which the README gives the code WM-2412.
  const openPledge = async () => demo.store.listPledges({ receiverId: 'home_chamundi' }).find((p) => p.code === 'WM-2412');

  it('reaches a donor with the right code on an open pledge, and nowhere else', async () => {
    const p = await openPledge();
    const home = demo.store.getReceiver('home_chamundi');
    expect(home.phone).toBeTruthy();

    const ok = await call('GET', `/api/pledges/home_chamundi/${p.pledgeId}?code=WM-2412`);
    expect(ok.status).toBe(200);
    expect(ok.data.receiver.phone).toBe(home.phone);

    const wrong = await call('GET', `/api/pledges/home_chamundi/${p.pledgeId}?code=WM-0000`);
    expect(wrong.status).toBe(403);
    expect(JSON.stringify(wrong.data)).not.toContain(home.phone);

    for (const path of ['/api/receivers', '/api/receivers/home_chamundi', '/api/needs']) {
      expect(JSON.stringify((await call('GET', path)).data)).not.toContain(home.phone);
    }
    const mine = await call('GET', '/api/receivers/home_chamundi/pledges', { key: hk('home_chamundi') });
    expect(JSON.stringify(mine.data)).not.toContain(home.phone);
  });

  it('is not given once the pledge is delivered', async () => {
    const p = await openPledge();
    await call('POST', '/api/receivers/home_chamundi/receive-by-code', { key: hk('home_chamundi'), body: { code: 'WM-2412' } });
    const after = await call('GET', `/api/pledges/home_chamundi/${p.pledgeId}?code=WM-2412`);
    expect(after.status).toBe(200);
    expect(after.data.receiver).not.toHaveProperty('phone');
  });
});
