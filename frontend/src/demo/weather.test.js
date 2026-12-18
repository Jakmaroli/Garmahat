/** The in-browser forecast port must behave like backend/src/weather.py, including its silences. */
import { describe, expect, it, vi } from 'vitest';
import { createForecast, lowestTonight, nightWindow, publicView } from './weather.js';
import { createDemoApi } from './server.js';
import { MemoryStore } from './store.js';
import { load } from './seed.js';

const EVENING = new Date('2026-12-18T18:00:00+05:30');
// A time that is always inside "tonight" regardless of when the test runs.
// nightWindow spans from now to 09:00 IST next morning. We pick 03:00 IST tomorrow
// (always ahead, always before 09:00 IST cutoff). Open-Meteo returns IST times.
const tonightHour = () => {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const ist = new Date(tomorrow.getTime() + (5.5 * 60 * 60 * 1000));
  const y = ist.getUTCFullYear(), m = String(ist.getUTCMonth() + 1).padStart(2, '0'), d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}T03:00`; // 03:00 IST tomorrow
};
const payload = (times, temps) => ({ hourly: { time: times, temperature_2m: temps } });
const ok = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

describe('the night window', () => {
  it('runs to 09:00 the next morning', () => {
    const [, end] = nightWindow(EVENING);
    expect(new Date(end).toISOString()).toBe('2026-12-19T03:30:00.000Z'); // 09:00 IST
  });

  it('ends this morning when it is still before 09:00', () => {
    const [, end] = nightWindow(new Date('2026-12-19T03:00:00+05:30'));
    expect(new Date(end).toISOString()).toBe('2026-12-19T03:30:00.000Z');
  });
});

describe('reading the forecast', () => {
  it('takes the lowest hour in the window', () => {
    const got = lowestTonight(payload(['2026-12-18T18:00', '2026-12-18T21:00'], [20, 14.2]), EVENING);
    expect(got.lowC).toBe(14.2);
    expect(got.source).toBe('open-meteo');
  });

  it('ignores hours outside tonight', () => {
    const got = lowestTonight(payload(['2026-12-18T18:00', '2026-12-19T15:00'], [19, 2]), EVENING);
    expect(got.lowC).toBe(19);
  });

  it('skips gaps in the series', () => {
    expect(lowestTonight(payload(['2026-12-18T20:00', '2026-12-18T22:00'], [null, 13.5]), EVENING).lowC).toBe(13.5);
  });

  it('returns null when there is nothing for tonight', () => {
    expect(lowestTonight(payload([], []), EVENING)).toBeNull();
    expect(lowestTonight({}, EVENING)).toBeNull();
    expect(lowestTonight(null, EVENING)).toBeNull();
  });
});

describe('what the app is shown', () => {
  const fresh = Math.floor(Date.now() / 1000);

  it('marks a city at or below the threshold', () => {
    const out = publicView([{ city: 'Mysuru', lowC: 15.4, fetchedAt: fresh },
      { city: 'Bengaluru', lowC: 17.2, fetchedAt: fresh }]);
    expect(out.cities.Mysuru.isCold).toBe(true);
    expect(out.cities.Bengaluru.isCold).toBe(false);
  });

  it('drops stale and incomplete records', () => {
    expect(publicView([{ city: 'Mysuru', lowC: 15.4, fetchedAt: 1 }]).cities).toEqual({});
    expect(publicView([{ city: 'Mysuru', fetchedAt: fresh }]).cities).toEqual({});
    expect(publicView([{ lowC: 12, fetchedAt: fresh }]).cities).toEqual({});
    expect(publicView([]).cities).toEqual({});
    expect(publicView(null).cities).toEqual({});
  });
});

describe('the session lookup', () => {
  it('asks Open-Meteo once per city and reports what came back', async () => {
    const data = payload([tonightHour()], [15.4]);
    // Build a fetchImpl whose full chain we can await.
    let done;
    const settled = new Promise((r) => { done = r; });
    const fetchImpl = vi.fn((url) => {
      const res = { ok: true, json: () => Promise.resolve(data) };
      // After the internal chain pushes the record, signal us.
      Promise.resolve(res).then((r) => r.json()).then(() => setTimeout(done, 0));
      return Promise.resolve(res);
    });
    const forecast = createForecast({ fetchImpl, cities: ['Mysuru'] });
    expect(forecast.view().cities).toEqual({});   // the first call only starts the lookup
    await settled;
    expect(Object.keys(forecast.view().cities)).toEqual(['Mysuru']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('hourly=temperature_2m');
  });

  it('shows nothing when the request is blocked', async () => {
    const forecast = createForecast({ fetchImpl: () => Promise.reject(new Error('blocked')), cities: ['Mysuru'] });
    forecast.view();
    await new Promise((r) => setTimeout(r, 10));
    expect(forecast.view().cities).toEqual({});
  });

  it('shows nothing when Open-Meteo answers with an error status', async () => {
    const forecast = createForecast({ fetchImpl: () => Promise.resolve({ ok: false, status: 503 }), cities: ['Mysuru'] });
    forecast.view();
    await new Promise((r) => setTimeout(r, 10));
    expect(forecast.view().cities).toEqual({});
  });
});

describe('the demo API', () => {
  const api = (forecast) => {
    const store = new MemoryStore();
    load(store);
    return createDemoApi({ store, forecast });
  };

  it('reports tonight on /api/stats', async () => {
    const data = payload([tonightHour()], [15.4]);
    let done;
    const settled = new Promise((r) => { done = r; });
    const fetchImpl = () => {
      const res = { ok: true, json: () => Promise.resolve(data) };
      Promise.resolve(res).then((r) => r.json()).then(() => setTimeout(done, 0));
      return Promise.resolve(res);
    };
    const demo = api(createForecast({ fetchImpl, cities: ['Mysuru'] }));
    await demo.fetch('/api/stats');   // triggers the forecast lookup
    await settled;
    const out = await (await demo.fetch('/api/stats')).json();
    expect(out.tonight.cities.Mysuru.lowC).toBe(15.4);
    expect(out.tonight.cities.Mysuru.isCold).toBe(true);
  });

  it('still answers /api/stats when there is no forecast at all', async () => {
    const demo = api(createForecast({ fetchImpl: () => Promise.reject(new Error('no')), cities: ['Mysuru'] }));
    const out = await (await demo.fetch('/api/stats')).json();
    expect(out.tonight.cities).toEqual({});
    expect(out.stillNeeded).toBeGreaterThan(0);
  });
});
