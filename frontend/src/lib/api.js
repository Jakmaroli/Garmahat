// Thin client for the Garmahat API. In dev, Vite proxies /api to the local Python server.
// In production set VITE_API_URL to the API Gateway URL (no trailing slash).
const BASE = (import.meta.env?.VITE_API_URL || globalThis.__GARMAHAT_API__ || '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data || {};
  }
}

// In the in-browser demo build, src/demo installs a fetch stand-in here before the app starts.
const doFetch = (...args) => (globalThis.__GARMAHAT_FETCH__ || fetch)(...args);

export async function request(method, path, { body, homeKey, query } = {}) {
  let url = `${BASE}${path}`;
  if (query) {
    const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    if ([...qs].length) url += `?${qs}`;
  }
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (homeKey) headers['x-home-key'] = homeKey;
  let res;
  try {
    res = await doFetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "We couldn't reach Garmahat. Check your connection and try again.");
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data);
  return data;
}

export const api = {
  meta: () => request('GET', '/api/meta'),
  stats: (city) => request('GET', '/api/stats', { query: { city } }),
  geocode: (q, city) => request('GET', '/api/geocode', { query: { q, city } }),
  receivers: (city) => request('GET', '/api/receivers', { query: { city } }),
  receiver: (rid) => request('GET', `/api/receivers/${rid}`),
  registerHome: (body) => request('POST', '/api/receivers', { body }),
  homeLogin: (receiverId, homeKey) => request('POST', '/api/auth/home', { body: { receiverId, homeKey } }),
  needs: (filters = {}) => request('GET', '/api/needs', { query: filters }),
  postNeed: (rid, homeKey, need) => request('POST', `/api/receivers/${rid}/needs`, { body: need, homeKey }),
  postNeeds: (rid, homeKey, items) => request('POST', `/api/receivers/${rid}/needs/bulk`, { body: { items }, homeKey }),
  setNeedStatus: (rid, homeKey, nid, status) => request('PATCH', `/api/receivers/${rid}/needs/${nid}`, { body: { status }, homeKey }),
  match: (items, origin, radiusKm) => request('POST', '/api/match', { body: { items, origin, radiusKm } }),
  pledge: (body) => request('POST', '/api/pledges', { body }),
  getPledge: (rid, pid, code) => request('GET', `/api/pledges/${rid}/${pid}`, { query: { code } }),
  cancelPledge: (rid, pid, code) => request('POST', `/api/pledges/${rid}/${pid}/cancel`, { body: { code } }),
  homePledges: (rid, homeKey, status) => request('GET', `/api/receivers/${rid}/pledges`, { homeKey, query: { status } }),
  receive: (rid, homeKey, pid, code, photoKey) => request('POST', `/api/receivers/${rid}/pledges/${pid}/receive`, { body: photoKey ? { code, photoKey } : { code }, homeKey }),
  release: (rid, homeKey, pid) => request('POST', `/api/receivers/${rid}/pledges/${pid}/release`, { body: {}, homeKey }),
  receiveByCode: (rid, homeKey, code, photoKey) => request('POST', `/api/receivers/${rid}/receive-by-code`, { body: photoKey ? { code, photoKey } : { code }, homeKey }),
  codePhotoUrl: (rid, homeKey, code, contentType) => request('POST', `/api/receivers/${rid}/code-photo-url`, { body: { code, contentType }, homeKey }),
  photoUrl: (rid, homeKey, pid, contentType) => request('POST', `/api/receivers/${rid}/pledges/${pid}/photo-url`, { body: { contentType }, homeKey }),
  /** Upload a handover photo: asks for an upload URL, PUTs the file, returns the photoKey to pass to receive. */
  async uploadPhoto(rid, homeKey, pid, file, code) {
    const t = code ? await api.codePhotoUrl(rid, homeKey, code, file.type) : await api.photoUrl(rid, homeKey, pid, file.type);
    const target = /^https?:/.test(t.uploadUrl) ? t.uploadUrl : `${BASE}${t.uploadUrl}`;
    let res;
    try {
      res = await (/^https?:/.test(t.uploadUrl) ? fetch : doFetch)(target, { method: t.method || 'PUT', headers: t.headers || { 'content-type': file.type }, body: file });
    } catch {
      throw new ApiError(0, "The photo didn't upload. Check your connection and try again.");
    }
    if (!res.ok) throw new ApiError(res.status, "The photo didn't upload. Try a smaller JPEG or PNG (under 3 MB).");
    return t.photoKey;
  },
  lookupPledges: (items) => request('POST', '/api/pledges/lookup', { body: { items } }),
  adminVerify: (rid, adminKey, verified = true) => requestWithHeaders('POST', `/api/admin/receivers/${rid}/verify`, { 'x-admin-key': adminKey }, { verified }),
  parseNeeds: (text) => request('POST', '/api/ai/parse-needs', { body: { text } }),
  parseDonation: (payload) => request('POST', '/api/ai/parse-donation', { body: payload }),
};

async function requestWithHeaders(method, path, extra, body) {
  let res;
  try {
    res = await doFetch(`${BASE}${path}`, { method, headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "We couldn't reach Garmahat. Check your connection and try again.");
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`, data);
  return data;
}
