// The demo's runtime: one store, saved to localStorage when it can be, plus simulated "other donors".
import { createDemoApi, PhotoStore } from './server.js';
import { MemoryStore } from './store.js';
import { load as loadSeed, PLEDGES, slotFor } from './seed.js';
import { mulberry32 } from './util.js';

export const STORAGE_KEY = 'garmahat.demo.v1';
export const PHOTOS_KEY = 'garmahat.demo.v1.photos';
const MAX_AGE_MS = 3 * 86400 * 1000; // a saved demo older than this starts fresh
const PHOTO_PERSIST_MAX = 900 * 1024; // larger photos stay in memory only

/** localStorage, or null when the page may not use it (sandboxed frames throw on access). */
export function safeStorage() {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = '__garmahat_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

function readJson(storage, key) {
  if (!storage) return null;
  try {
    return JSON.parse(storage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function writeJson(storage, key, value) {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function blobToDataUrl(blob) {
  return blob.arrayBuffer().then((buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${blob.type};base64,${btoa(bin)}`;
  });
}

function dataUrlToBlob(url) {
  const m = /^data:([^;,]+);base64,(.*)$/.exec(url || '');
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

/**
 * Build the demo: store (restored or freshly seeded), photo store, API and persistence.
 * Options: storage (default: localStorage when usable), now (ms, for tests).
 */
export function createDemo({ storage = safeStorage(), now = Date.now() } = {}) {
  const saved = readJson(storage, STORAGE_KEY);
  const fresh = !saved || saved.v !== 1 || !saved.state || !(now - (saved.savedAt || 0) < MAX_AGE_MS);
  const store = new MemoryStore(fresh ? null : saved.state);
  if (fresh) loadSeed(store, Math.floor(now / 1000));

  const photos = new PhotoStore();
  const savedPhotos = (!fresh && readJson(storage, PHOTOS_KEY)) || {};
  for (const [key, dataUrl] of Object.entries(savedPhotos)) {
    try {
      const blob = dataUrlToBlob(dataUrl);
      if (blob) {
        photos.set(key, blob);
        photos.get(key).dataUrl = dataUrl;
      }
    } catch { /* skip a broken photo */ }
  }

  let pending = false;
  const save = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      writeJson(storage, STORAGE_KEY, { v: 1, savedAt: Date.now(), state: store.toJSON() });
    });
  };
  store.onChange = save;
  photos.onChange = async (key) => {
    const hit = photos.get(key);
    if (!hit || !storage || hit.blob.size > PHOTO_PERSIST_MAX) return;
    try {
      hit.dataUrl = await blobToDataUrl(hit.blob);
      const all = readJson(storage, PHOTOS_KEY) || {};
      all[key] = hit.dataUrl;
      // Keep the newest few that fit; drop the oldest if the browser runs out of room.
      const keys = Object.keys(all);
      while (keys.length && !writeJson(storage, PHOTOS_KEY, all)) delete all[keys.shift()];
    } catch { /* memory only */ }
  };
  if (fresh) {
    try { storage?.removeItem(PHOTOS_KEY); } catch { /* ignore */ }
    save();
  }

  const api = createDemoApi({ store, photos });

  /** Start over with the sample homes (clears pledges made in this browser). */
  function reset() {
    store.receivers = {};
    store.needs = {};
    store.pledges = {};
    for (const key of [...photos.local.keys()]) photos.drop(key);
    photos.issued.clear();
    const onChange = store.onChange;
    store.onChange = null;
    loadSeed(store);
    store.onChange = onChange;
    try { storage?.removeItem(PHOTOS_KEY); } catch { /* ignore */ }
    writeJson(storage, STORAGE_KEY, { v: 1, savedAt: Date.now(), state: store.toJSON() });
  }

  return { api, store, photos, reset, persistent: Boolean(storage), fresh };
}

// ------------------------------------------------------------------ simulated other donors

const SIM_DONORS = [...new Set(PLEDGES.map((p) => p[6]))];

/** Needs another donor may pledge on: open, at least 3 left, never Chamundi's last men's L jackets. */
export function simCandidates(store) {
  return store.listNeeds().filter((n) => n.status === 'open' && n.remaining >= 3
    && !(n.receiverId === 'home_chamundi' && n.category === 'jacket' && n.group === 'men' && n.size === 'L'));
}

/** One pledge by a sample donor, through the same route the app uses. Returns the response JSON or null. */
export async function simulateOnce(demo, rand = Math.random) {
  const needs = simCandidates(demo.store);
  if (!needs.length) return null;
  const need = needs[Math.floor(rand() * needs.length)];
  const home = demo.store.getReceiver(need.receiverId);
  const qty = Math.min(1 + Math.floor(rand() * 2), need.remaining);
  const donorIdx = Math.floor(rand() * SIM_DONORS.length);
  const startHour = parseInt(home.dropoffHours.from.slice(0, 2), 10);
  const [slotStart, slotEnd] = slotFor(home.dropoffHours, 'next', 1, startHour + 1, Math.floor(Date.now() / 1000));
  const res = await demo.api.fetch('/api/pledges', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      receiverId: need.receiverId, needId: need.needId, qty, condition: rand() < 0.3 ? 'new' : 'gently_used',
      donorName: SIM_DONORS[donorIdx], donorPhone: `+91 98450 001${String(donorIdx).padStart(2, '0')}`,
      handover: 'dropoff', slotStart, slotEnd,
    }),
  });
  return res.ok ? res.json() : null;
}

/**
 * Every 25 to 40 s, while the page is visible, one sample donor pledges 1 or 2 pieces.
 * Turn off with window.__GARMAHAT_SIM__ = false. Returns a stop function.
 */
export function startSim(demo, { seed = Math.floor(Date.now() / 86400000), minMs = 25000, maxMs = 40000 } = {}) {
  const rand = mulberry32(seed);
  let timer = null;
  let stopped = false;
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(tick, minMs + rand() * (maxMs - minMs));
  };
  const tick = async () => {
    try {
      const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
      if (globalThis.__GARMAHAT_SIM__ !== false && visible) await simulateOnce(demo, rand);
    } catch { /* never break the page */ }
    schedule();
  };
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
