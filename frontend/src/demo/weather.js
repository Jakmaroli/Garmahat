// In-browser port of backend/src/weather.py, for the serverless preview build.
//
// On AWS a nightly Lambda calls Open-Meteo and stores one record per city. There is no
// server here, so the page asks Open-Meteo itself, once, and caches the answer for the
// session. The rule is the same as on the server: show a real forecast or show nothing.
// If the request is blocked or fails, `tonight` stays empty and the line never appears.
import { LOCALITIES } from './catalog.js';

export const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
export const COLD_AT_OR_BELOW_C = 16;
export const MAX_AGE_SECONDS = 30 * 60 * 60;

const IST_OFFSET_MINUTES = 5 * 60 + 30;

/** The same wall clock the server uses: IST, whatever the reader's own time zone is. */
function istParts(date) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MINUTES * 60_000);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth(), d: shifted.getUTCDate(), h: shifted.getUTCHours() };
}

function istTimestamp(y, m, d, h, min = 0) {
  return Date.UTC(y, m, d, h, min) - IST_OFFSET_MINUTES * 60_000;
}

/** Tonight: from now until 09:00 next morning IST. Before 09:00, the rest of this night. */
export function nightWindow(now = new Date()) {
  const { y, m, d, h } = istParts(now);
  const morning = istTimestamp(y, m, d + (h >= 9 ? 1 : 0), 9);
  return [now.getTime(), morning];
}

/** The centre of a city, as the mean of its localities: the same point the server geocodes from. */
export function cityCentre(city) {
  const points = Object.values(LOCALITIES[city] || {});
  if (!points.length) return null;
  return [points.reduce((s, p) => s + p[0], 0) / points.length,
    points.reduce((s, p) => s + p[1], 0) / points.length];
}

/** Lowest hourly temperature between now and 09:00 tomorrow, or null when there is none. */
export function lowestTonight(payload, now = new Date()) {
  const [start, end] = nightWindow(now);
  const times = payload?.hourly?.time || [];
  const temps = payload?.hourly?.temperature_2m || [];
  let best = null;
  for (let i = 0; i < Math.min(times.length, temps.length); i += 1) {
    const temp = temps[i];
    if (temp === null || temp === undefined) continue;
    const [date, clock] = String(times[i]).split('T');
    if (!date || !clock) continue;
    const [yy, mm, dd] = date.split('-').map(Number);
    const [hh, mi] = clock.split(':').map(Number);
    const at = istTimestamp(yy, mm - 1, dd, hh, mi || 0);
    if (at >= start && at <= end && (best === null || temp < best.temp)) best = { at, temp };
  }
  if (!best) return null;
  return { lowC: Math.round(best.temp * 10) / 10, atIso: new Date(best.at).toISOString(), source: 'open-meteo' };
}

async function askOpenMeteo(lat, lng, fetchImpl) {
  const query = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lng.toFixed(4),
    hourly: 'temperature_2m', timezone: 'Asia/Kolkata', forecast_days: '2',
  });
  const res = await fetchImpl(`${ENDPOINT}?${query}`);
  if (!res.ok) throw new Error(`open-meteo answered ${res.status}`);
  return res.json();
}

/** Turn records into what the app shows, dropping anything stale or incomplete. */
export function publicView(records, nowMs = Date.now()) {
  const cities = {};
  for (const rec of records || []) {
    if (!rec?.city || typeof rec.lowC !== 'number' || !rec.fetchedAt) continue;
    if (nowMs / 1000 - rec.fetchedAt > MAX_AGE_SECONDS) continue;
    cities[rec.city] = { ...rec, isCold: rec.lowC <= COLD_AT_OR_BELOW_C };
    delete cities[rec.city].city;
  }
  return { coldAtOrBelowC: COLD_AT_OR_BELOW_C, cities };
}

/**
 * One lookup per session, shared by every caller. Never throws and never blocks a request:
 * the first /api/stats starts it and returns no forecast; later ones return it once it lands.
 */
export function createForecast({ fetchImpl, cities } = {}) {
  const records = [];
  let started = false;

  function start() {
    if (started) return;
    started = true;
    const doFetch = fetchImpl || (typeof fetch === 'function' ? (...a) => fetch(...a) : null);
    if (!doFetch) return;
    const names = cities || Object.keys(LOCALITIES);
    for (const city of names) {
      const point = cityCentre(city);
      if (!point) continue;
      Promise.resolve()
        .then(() => askOpenMeteo(point[0], point[1], doFetch))
        .then((payload) => {
          const found = lowestTonight(payload);
          if (found) records.push({ city, fetchedAt: Math.floor(Date.now() / 1000), ...found });
        })
        .catch(() => { /* blocked, offline or malformed: the app shows no forecast */ });
    }
  }

  return {
    start,
    view() {
      start();
      return publicView(records);
    },
  };
}
