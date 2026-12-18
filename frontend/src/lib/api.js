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

async function request(method, path, { body, homeKey, query } = {}) {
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
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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
  receive: (rid, homeKey, pid) => request('POST', `/api/receivers/${rid}/pledges/${pid}/receive`, { body: {}, homeKey }),
  release: (rid, homeKey, pid) => request('POST', `/api/receivers/${rid}/pledges/${pid}/release`, { body: {}, homeKey }),
  receiveByCode: (rid, homeKey, code) => request('POST', `/api/receivers/${rid}/receive-by-code`, { body: { code }, homeKey }),
  parseNeeds: (text) => request('POST', '/api/ai/parse-needs', { body: { text } }),
  parseDonation: (payload) => request('POST', '/api/ai/parse-donation', { body: payload }),
};
