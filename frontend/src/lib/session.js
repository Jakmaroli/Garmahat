// A home's dashboard key lives in this browser only.
const KEY = 'garmahat.home';

export function getHomeSession() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
export function setHomeSession(receiverId, homeKey, name) {
  localStorage.setItem(KEY, JSON.stringify({ receiverId, homeKey, name }));
}
export function clearHomeSession() {
  localStorage.removeItem(KEY);
}
