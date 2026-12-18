import { useEffect, useState } from 'react';

// Hash routes so the app works on any static host (Amplify, S3) without rewrites.
// #/donate  #/needs  #/homes/:rid  #/pledge/:rid/:pid?code=WM-1234  #/dashboard  #/register  #/sign-in
export function parseHash(hash = window.location.hash) {
  const raw = hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean);
  return { path: '/' + parts.join('/'), parts, query: Object.fromEntries(new URLSearchParams(qs)) };
}

export function useRoute() {
  const [route, setRoute] = useState(() => parseHash());
  useEffect(() => {
    const on = () => { setRoute(parseHash()); window.scrollTo?.(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function go(path) {
  window.location.hash = path;
}
