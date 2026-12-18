// A home's dashboard key lives in this browser only.
const KEY = 'garmahat.home';

export function getHomeSession() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
export function setHomeSession(receiverId, homeKey, name) {
  try { localStorage.setItem(KEY, JSON.stringify({ receiverId, homeKey, name })); } catch { /* private mode or sandbox: stays signed in for this visit only */ }
}
export function clearHomeSession() {
  try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
}
