import { useCallback, useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { api } from '../lib/api';
import { Count } from '../components/motion';
import LocalityPicker, { loadPlace, placeName, placeOrigin, placeReady, savePlace } from '../components/LocalityPicker';
import ItemBuilder, { makeItem } from '../components/ItemBuilder';
import MatchList from '../components/MatchList';
import PledgeDialog from '../components/PledgeDialog';
import './Donate.css';

const RADII = [5, 10, 15, 25];
const sigOf = (i) => `${i.category}|${i.group}|${i.size}`;

function initialPlace(query, cities) {
  if (query.city && cities?.[query.city]) {
    const loc = cities[query.city].includes(query.locality) ? query.locality : null;
    return { mode: 'locality', city: query.city, locality: loc };
  }
  const saved = loadPlace();
  if (saved && cities?.[saved.city]) {
    if (saved.mode === 'locality' && saved.locality && !cities[saved.city].includes(saved.locality)) {
      return { mode: 'locality', city: saved.city, locality: null };
    }
    return saved;
  }
  const first = Object.keys(cities || {})[0] || 'Mysuru';
  return { mode: 'locality', city: first, locality: null };
}

/** Apply a pledge to the shown results so the still-needed figure drops in place. */
function applyPledge(data, needId, qty, need) {
  if (!data) return data;
  return {
    ...data,
    results: data.results.map((g) => ({
      ...g,
      matches: g.matches.map((m) => {
        if (m.need.needId !== needId) return m;
        const next = need && need.needId === needId
          ? { ...m.need, ...need }
          : { ...m.need, remaining: Math.max(0, m.need.remaining - qty), pledged: m.need.pledged + qty };
        return { ...m, need: next };
      }),
    })),
  };
}

function FormSkeleton() {
  return (
    <div className="donate__skeleton" aria-busy="true" aria-label="Loading the form">
      {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={48} radius="none" index={i} />)}
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <div className="ml__skeleton" aria-busy="true" aria-label="Finding homes">
      {[0, 1, 2].map((i) => (
        <div key={i} className="ml__skrow">
          <div><Skeleton height={20} width="60%" radius="none" index={i} /><Skeleton height={14} width="80%" radius="none" index={i} /></div>
          <Skeleton height={56} width={64} radius="none" index={i} />
        </div>
      ))}
    </div>
  );
}

export default function Donate({ query = {} }) {
  const reduce = useReducedMotion();
  const [meta, setMeta] = useState({ state: 'loading' });
  const [place, setPlaceState] = useState(null);
  const [items, setItemsState] = useState([]);
  const [radius, setRadius] = useState(() => (RADII.includes(Number(query.radius)) ? Number(query.radius) : 10));
  const [res, setRes] = useState({ state: 'idle' }); // idle | loading | error | data (data kept while refreshing)
  const [dirty, setDirty] = useState(false);
  const [placeError, setPlaceError] = useState('');
  const [dlg, setDlg] = useState(null); // {open, need, receiver, qty, condition, sig}
  const [pledgedByItem, setPledgedByItem] = useState({});
  const [minePerNeed, setMinePerNeed] = useState({});

  const resRef = useRef(res);
  resRef.current = res;
  const mineRef = useRef(minePerNeed);
  mineRef.current = minePerNeed;
  const lastAsk = useRef(null); // {items, origin, place}
  const pendingPledge = useRef(null);
  const resultsRef = useRef(null);
  const placeRef = useRef(null);

  const loadMeta = useCallback(async () => {
    setMeta({ state: 'loading' });
    try {
      const m = await api.meta();
      setMeta({ state: 'data', data: m });
      setPlaceState((p) => p || initialPlace(query, m.cities));
      setItemsState((its) => (its.length ? its : [makeItem(m, query)]));
    } catch (e) {
      setMeta({ state: 'error', message: e.message });
    }
    // query only seeds the form once
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { loadMeta(); }, [loadMeta]);

  const setPlace = (p) => {
    setPlaceState(p);
    setPlaceError('');
    if (resRef.current.data) setDirty(true);
  };
  const setItems = (its) => {
    setItemsState(its);
    if (resRef.current.data) setDirty(true);
  };

  const runMatch = useCallback(async (ask, r, { silent = false, scroll = false } = {}) => {
    setRes((prev) => ({ state: 'loading', data: prev.data, silent }));
    try {
      const data = await api.match(ask.items.map(({ category, group, size, qty }) => ({ category, group, size, qty })), ask.origin, r);
      // Keep rows the donor just pledged into on screen (at 0 left) even if the API no longer lists them.
      const prev = resRef.current.data;
      if (prev) {
        data.results = data.results.map((g) => {
          const old = prev.results.find((o) => o.itemIndex === g.itemIndex && sigOf(o.item) === sigOf(g.item));
          if (!old) return g;
          const ids = new Set(g.matches.map((m) => m.need.needId));
          const kept = old.matches.filter((m) => mineRef.current[m.need.needId] && !ids.has(m.need.needId) && m.distanceKm <= r);
          return kept.length ? { ...g, matches: [...g.matches, ...kept] } : g;
        });
      }
      setRes({ state: 'data', data, items: ask.items, place: ask.place });
      if (scroll && resultsRef.current && window.matchMedia?.('(max-width: 63.99rem)').matches) {
        resultsRef.current.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      }
    } catch (e) {
      setRes((prev) => ({ state: 'error', message: e.message, data: silent ? prev.data : undefined }));
    }
  }, [reduce]);

  const find = () => {
    if (!placeReady(place)) {
      setPlaceError('Pick your locality so we can measure distance.');
      placeRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      return;
    }
    savePlace(place);
    const ask = { items, origin: placeOrigin(place), place };
    // A new list means a fresh tally of what's left to give.
    const prevSigs = (lastAsk.current?.items || []).map(sigOf).join(',');
    if (prevSigs !== items.map(sigOf).join(',')) setPledgedByItem({});
    lastAsk.current = ask;
    setDirty(false);
    runMatch(ask, radius, { scroll: true });
  };

  const changeRadius = (v) => {
    const r = Number(v);
    setRadius(r);
    if (lastAsk.current && (res.data || res.state === 'error')) runMatch(lastAsk.current, r, { silent: Boolean(res.data) });
  };

  const openPledge = (m, qty, group) => {
    pendingPledge.current = null;
    setDlg({ open: true, need: m.need, receiver: m.receiver, qty, condition: group.item.condition || 'gently_used', sig: group.sig });
  };

  // PledgeDialog calls onPledged(pledge, need); also accept a single {pledge, need}.
  const onPledged = (arg, needArg) => {
    const pledge = arg?.pledge || arg || {};
    const need = needArg || arg?.need;
    pendingPledge.current = { pledge, need, sig: dlg?.sig };
  };

  const onClose = () => {
    setDlg((d) => (d ? { ...d, open: false } : d));
    const done = pendingPledge.current;
    pendingPledge.current = null;
    if (done) {
      const needId = done.pledge.needId || dlg?.need?.needId;
      const qty = Number(done.pledge.qty) || dlg?.qty || 0;
      setMinePerNeed((m) => ({ ...m, [needId]: (m[needId] || 0) + qty }));
      mineRef.current = { ...mineRef.current, [needId]: (mineRef.current[needId] || 0) + qty };
      if (done.sig) setPledgedByItem((p) => ({ ...p, [done.sig]: (p[done.sig] || 0) + qty }));
      // Drop the figure now, in view, then confirm with the server.
      setRes((r) => (r.data ? { ...r, data: applyPledge(r.data, needId, qty, done.need) } : r));
    }
    if (lastAsk.current) {
      // Wait a beat so the drop is seen before the refresh lands.
      setTimeout(() => runMatch(lastAsk.current, radius, { silent: true }), done ? 900 : 0);
    }
  };

  const data = res.data;
  const homes = data ? new Set(data.results.flatMap((g) => g.matches.map((m) => m.receiver.receiverId))).size : 0;
  const showBar = !data || dirty;
  const shownPlace = res.place || place;

  return (
    <div className={`donate${showBar ? ' donate--bar' : ''}`}>
      <header className="page-head donate__head">
        <h1>Give what's needed</h1>
        <p>Say what you have. We show the homes near you that need exactly that, nearest first.</p>
      </header>

      <div className="donate__grid">
        <div className="donate__form">
          <section className="dsec" ref={placeRef} aria-labelledby="d-where">
            <h2 id="d-where">Where are you?</h2>
            {meta.state === 'loading' ? <FormSkeleton /> : null}
            {meta.state === 'error' ? (
              <Banner status="error" title="The form didn't load" description={`${meta.message} Check your connection, then try again.`}
                endContent={<Button label="Try again" size="sm" onClick={loadMeta} />} />
            ) : null}
            {meta.state === 'data' && place ? (
              <LocalityPicker cities={meta.data.cities} value={place} onChange={setPlace} error={placeError} />
            ) : null}
          </section>

          <section className="dsec" aria-labelledby="d-what">
            <h2 id="d-what">What do you have?</h2>
            {meta.state === 'loading' ? <FormSkeleton /> : null}
            {meta.state === 'error' ? <p className="dsec__muted">The list of clothes loads with the form.</p> : null}
            {meta.state === 'data' ? <ItemBuilder meta={meta.data} items={items} onChange={setItems} /> : null}
          </section>

          <div className="donate__go donate__go--inline">
            <Button label={data && dirty ? 'Update homes' : 'Find homes'} variant="primary" size="lg" width="100%"
              onClick={find} isDisabled={meta.state !== 'data'} isLoading={res.state === 'loading' && !res.silent} />
            {dirty && data ? <p className="dsec__muted">Your list changed. Update to see the right homes.</p> : null}
          </div>
        </div>

        <section className="dsec donate__results" ref={resultsRef} aria-labelledby="d-homes" aria-busy={res.state === 'loading'}>
          <div className="donate__rhead">
            <h2 id="d-homes">Homes that need it</h2>
            <div className="donate__radius">
              <span className="donate__radius-label" aria-hidden="true">Within</span>
              <SegmentedControl label="Distance from you" value={String(radius)} onChange={changeRadius} size="md">
                {RADII.map((r) => <SegmentedControlItem key={r} value={String(r)} label={`${r} km`} />)}
              </SegmentedControl>
            </div>
          </div>

          {res.state === 'idle' ? (
            <div className="donate__idle">
              <p>Tell us where you are and what you have. Homes that need it show here, nearest first, with how many they still need.</p>
              <div className="donate__ghost" aria-hidden="true"><span /><span /><span /></div>
            </div>
          ) : null}

          {res.state === 'loading' && !data ? <ResultsSkeleton /> : null}

          {res.state === 'error' ? (
            <Banner status="error" title="We couldn't find homes just now" description={`${res.message} Your list is still here.`}
              endContent={<Button label="Try again" size="sm" onClick={() => lastAsk.current && runMatch(lastAsk.current, radius)} />} />
          ) : null}

          {data ? (
            <>
              {homes > 0 ? (<div className={`donate__sum block-indigo${dirty ? ' is-stale' : ''}`} role="status">
                <Count value={homes} className="figure donate__sum-n" />
                <p>
                  {homes === 1 ? 'home' : 'homes'} within {data.radiusKm} km of {placeName(shownPlace)}{' '}
                  {homes === 1 ? 'needs' : 'need'} what you have
                </p>
              </div>) : null}
              <MatchList data={data} items={res.items || items} radius={data.radiusKm} onWiden={changeRadius}
                onPledge={openPledge} pledgedByItem={pledgedByItem} minePerNeed={minePerNeed} />
            </>
          ) : null}
        </section>
      </div>

      {showBar ? (
        <div className="donate__bar">
          <Button label={data ? 'Update homes' : 'Find homes'} variant="primary" size="lg" width="100%"
            onClick={find} isDisabled={meta.state !== 'data'} isLoading={res.state === 'loading' && !res.silent} />
        </div>
      ) : null}

      {dlg ? (
        <PledgeDialog open={dlg.open} need={dlg.need} receiver={dlg.receiver} initialQty={dlg.qty} condition={dlg.condition}
          onClose={onClose} onPledged={onPledged} />
      ) : null}
    </div>
  );
}
