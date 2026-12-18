import { useCallback, useEffect, useRef, useState } from 'react';

/** Load data now and again every `ms` while the tab is visible. Returns {data, error, loading, reload}. */
export function usePolling(fn, deps = [], ms = 5000) {
  const [state, setState] = useState({ data: null, error: null, loading: true, at: null });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    try {
      const data = await fnRef.current();
      setState({ data, error: null, loading: false, at: Date.now() });
    } catch (error) {
      setState((s) => ({ ...s, error, loading: false }));
    }
  }, []);
  useEffect(() => {
    setState((s) => ({ ...s, loading: true }));
    reload();
    if (!ms) return undefined;
    const id = setInterval(() => { if (!document.hidden) reload(); }, ms);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { ...state, reload };
}
