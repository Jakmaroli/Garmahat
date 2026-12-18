// In-browser demo: install the JavaScript port of the API as the app's fetch.
//
// Import this before the app (see index.demo.html / vite.demo.config.js). lib/api.js sends every
// request through globalThis.__GARMAHAT_FETCH__ when it is set, so the same React app runs with no
// server: inside a sandboxed claude.ai page, from file://, or from any static host.
//
// What a reader of the demo should know:
// - Sample homes are made up. Data stays in this browser (localStorage key "garmahat.demo.v1",
//   or memory only when the page may not use storage).
// - Every sample home's key is "demo-key-<receiverId>", e.g. home_chamundi / demo-key-home_chamundi.
// - The admin key for POST /api/admin/receivers/<rid>/verify is "demo-admin".
// - Other sample donors pledge 1 or 2 pieces every 25 to 40 s while the page is visible, so counts
//   move. Turn that off with window.__GARMAHAT_SIM__ = false.
// - Screens can tell they are in the demo build with import.meta.env.VITE_DEMO === '1'.
// - resetDemo() (also window.__GARMAHAT_DEMO__.reset()) starts over with the sample data.
import { createDemo, safeStorage, startSim, simulateOnce } from './runtime.js';

/** A Storage-like object kept in memory, for pages where localStorage throws. */
function memoryStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: (k) => { m.delete(String(k)); },
    clear: () => m.clear(),
  };
}

// The app's own code (session.js, MyPledges) also uses localStorage; give it a memory stand-in
// when the sandbox blocks storage, so a blocked write doesn't break a screen.
let storage = safeStorage();
if (!storage && typeof window !== 'undefined') {
  const shim = memoryStorage();
  try {
    Object.defineProperty(window, 'localStorage', { value: shim, configurable: true });
  } catch { /* leave it; the demo itself still runs from memory */ }
}

const demo = createDemo({ storage });

function latency() {
  const v = globalThis.__GARMAHAT_LATENCY__;
  if (typeof v === 'number') return v;
  return 80 + Math.random() * 140; // feels like a network, so loading states show for a moment
}

globalThis.__GARMAHAT_FETCH__ = async (url, init) => {
  const ms = latency();
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
  return demo.api.fetch(url, init);
};

const stopSim = startSim(demo);

export function resetDemo() {
  demo.reset();
}

export const isDemo = true;
export { demo };

globalThis.__GARMAHAT_DEMO__ = {
  reset: resetDemo,
  store: demo.store,
  persistent: demo.persistent,
  simulateOnce: () => simulateOnce(demo),
  stopSim,
};
