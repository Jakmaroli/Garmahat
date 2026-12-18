import { useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Switch } from '@astryxdesign/core/Switch';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Banner } from '@astryxdesign/core/Banner';
import { Drawer, DrawerHeader } from '@astryxdesign/core/Drawer';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { api } from '../lib/api';
import { RECEIVER_TYPE, itemLabel } from '../lib/labels';
import { usePolling } from '../lib/usePolling';
import NeedRow from '../components/NeedRow';
import Tonight from '../components/Tonight';
import NeedsMap from '../components/NeedsMap';
import PledgeDialog from '../components/PledgeDialog';
import { Count, Stagger, StaggerItem } from '../components/motion';
import './NeedsBoard.css';

function sentence(m = '') {
  const t = String(m).trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

const CITIES = ['Mysuru', 'Bengaluru'];
const TYPE_OPTIONS = [{ value: 'all', label: 'All homes' }, ...Object.entries(RECEIVER_TYPE).map(([value, label]) => ({ value, label }))];
const CATEGORY_FILTER = {
  jacket: 'Jackets', sweater: 'Sweaters', hoodie: 'Hoodies', thermal: 'Thermal wear', blanket: 'Blankets',
  shawl: 'Shawls', monkey_cap: 'Monkey caps', gloves: 'Gloves', socks: 'Socks', muffler: 'Mufflers',
};
const CATEGORY_OPTIONS = [{ value: 'all', label: 'All clothes' }, ...Object.entries(CATEGORY_FILTER).map(([value, label]) => ({ value, label }))];

function clock(ts) {
  return ts ? new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '';
}

function homeMeta(r) {
  return `${RECEIVER_TYPE[r.type] || 'Home'}, ${r.locality}`;
}

/** Group needs (already urgent-first from the API) by home, keeping the order homes first appear in. */
function groupByHome(needs, receivers, urgentOnly) {
  const byId = Object.fromEntries(receivers.map((r) => [r.receiverId, r]));
  const groups = new Map();
  for (const n of needs) {
    if (urgentOnly && n.urgency !== 'high') continue;
    if (!groups.has(n.receiverId)) {
      groups.set(n.receiverId, { receiver: { ...(n.receiver || {}), ...(byId[n.receiverId] || {}) }, needs: [], total: 0 });
    }
    const g = groups.get(n.receiverId);
    g.needs.push(n);
    g.total += n.remaining;
  }
  return [...groups.values()];
}

function HomeHead({ receiver: r }) {
  return (
    <div className="hgroup__head">
      <h2 className="hgroup__name"><a className="hgroup__link" href={`#/homes/${r.receiverId}`}>{r.name}</a></h2>
      <p className="hgroup__meta">
        {homeMeta(r)}. {r.verified ? <span className="hgroup__verified">Verified</span> : 'Not verified yet'}
        {r.isSample ? <span className="hgroup__sample">Sample</span> : null}
      </p>
    </div>
  );
}

function PledgeButton({ need, receiver, onPledge }) {
  return (
    <Button label={`Pledge ${itemLabel(need).toLowerCase()} to ${receiver.name}`} variant="primary" size="lg"
            isDisabled={need.remaining <= 0} onClick={() => onPledge({ need, receiver })}>
      Pledge
    </Button>
  );
}

function BoardSkeleton() {
  return (
    <div className="board-skeleton" aria-busy="true" aria-label="Loading what homes need">
      {[0, 1].map((g) => (
        <div key={g} className="hgroup">
          <div className="hgroup__head"><Skeleton width="16rem" height={30} radius="none" index={g} /></div>
          <div className="ledger">
            {[0, 1, 2].map((i) => (
              <div key={i} className="ledger__row">
                <div><Skeleton width="60%" height={18} radius="none" index={i} /><div style={{ height: 8 }} /><Skeleton width="35%" height={14} radius="none" index={i} /></div>
                <Skeleton width={56} height={44} radius="none" index={i} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function NeedsBoard({ query = {} }) {
  const [city, setCity] = useState(CITIES.includes(query.city) ? query.city : 'Mysuru');
  const [type, setType] = useState('all');
  const [category, setCategory] = useState('all');
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [view, setView] = useState(query.view === 'map' ? 'map' : 'list');
  const [selectedId, setSelectedId] = useState(null);
  const [pledge, setPledge] = useState(null);

  const key = `${city}|${type}|${category}`;
  const { data, error, at, reload } = usePolling(async () => {
    const [needs, receivers, stats] = await Promise.all([
      api.needs({ city, type: type === 'all' ? undefined : type, category: category === 'all' ? undefined : category }),
      api.receivers(city),
      api.stats(city).catch(() => null),   // the forecast line is a nicety: never fail the board for it
    ]);
    return { key, needs, receivers, tonight: stats?.tonight };
  }, [key], 10000);

  const current = data && data.key === key ? data : null;
  const groups = useMemo(() => (current ? groupByHome(current.needs, current.receivers, urgentOnly) : null), [current, urgentOnly]);
  const total = groups ? groups.reduce((s, g) => s + g.total, 0) : 0;
  const filtered = type !== 'all' || category !== 'all' || urgentOnly;
  const selected = groups?.find((g) => g.receiver.receiverId === selectedId) || null;

  const clearFilters = () => { setType('all'); setCategory('all'); setUrgentOnly(false); };

  let body;
  if (!current && error) {
    body = (
      <Banner status="error" title="We couldn't load what homes need."
              description={`${sentence(error.message)} The list tries again every 10 seconds, or you can try now.`}
              endContent={<Button label="Try again" onClick={reload} />} />
    );
  } else if (!groups) {
    body = <BoardSkeleton />;
  } else if (!groups.length) {
    body = filtered ? (
      <EmptyState title="No open needs match these filters"
                  description={`Homes in ${city} may still need other things. Clear the filters to see everything they have listed.`}
                  actions={<Button label="Clear filters" onClick={clearFilters} />} />
    ) : (
      <EmptyState title={`No home in ${city} has listed needs yet`}
                  description="When a home posts what it needs, by size, it shows up here with live counts."
                  actions={<Button label="Register your home" href="#/register" />} />
    );
  } else if (view === 'map') {
    body = <NeedsMap homes={groups} city={city} selectedId={selectedId} onSelect={setSelectedId} />;
  } else {
    body = (
      <div className="board-list" key={`${key}|${urgentOnly}`}>
        {groups.map((g) => (
          <section key={g.receiver.receiverId} className="hgroup" aria-label={g.receiver.name}>
            <HomeHead receiver={g.receiver} />
            <Stagger className="ledger">
              {g.needs.map((n) => (
                <StaggerItem key={n.needId}>
                  <NeedRow need={n} live action={<PledgeButton need={n} receiver={g.receiver} onPledge={setPledge} />} />
                </StaggerItem>
              ))}
            </Stagger>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="board">
      <section className="bleed block-indigo board-hero">
        <div className="board-hero__text">
          <h1>What homes need</h1>
          <p>Night shelters, children's homes and old age homes list exact sizes. When someone pledges, the counts drop for everyone.</p>
          <Tonight tonight={current?.tonight} city={city} tone="dark" />
        </div>
        <div className="board-hero__total" aria-live="off">
          {groups ? <Count countUp value={total} className="figure board-hero__figure" /> : <span className="figure board-hero__figure">&nbsp;</span>}
          <span className="board-hero__caption">
            {groups && !groups.length ? `Nothing open in ${city}${filtered ? ' for these filters' : ' right now'}` : groups ? `${total === 1 ? 'piece' : 'pieces'} still needed in ${city}${filtered ? ' for these filters' : ''}, across ${groups.length} ${groups.length === 1 ? 'home' : 'homes'}` : `Counting what homes in ${city} need`}
          </span>
        </div>
      </section>

      <div className="board-filters" role="group" aria-label="Filter the list">
        <div className="board-filters__city">
          <SegmentedControl label="City" size="lg" value={city} onChange={(v) => { setCity(v); setSelectedId(null); }}>
            {CITIES.map((c) => <SegmentedControlItem key={c} value={c} label={c} />)}
          </SegmentedControl>
        </div>
        <Selector label="Home type" value={type} options={TYPE_OPTIONS} onChange={(v) => setType(v || 'all')} width="100%" />
        <Selector label="Clothes" value={category} options={CATEGORY_OPTIONS} onChange={(v) => setCategory(v || 'all')} width="100%" />
        <div className="board-filters__urgent">
          <Switch label="Needed this week only" value={urgentOnly} onChange={setUrgentOnly} />
        </div>
      </div>

      <div className="board-bar">
        <p className="board-bar__status">
          {error && current
            ? <span role="status">Couldn't refresh just now. These counts are from {clock(at)}.</span>
            : current ? <span>Live. Checked at {clock(at)}, again every 10 seconds.</span> : <span>&nbsp;</span>}
        </p>
        <SegmentedControl label="Show as" value={view} onChange={setView}>
          <SegmentedControlItem value="list" label="List" />
          <SegmentedControlItem value="map" label="Map" />
        </SegmentedControl>
      </div>

      {body}

      <Drawer isOpen={Boolean(selectedId)} onOpenChange={(o) => { if (!o) setSelectedId(null); }}
              label={selected ? `What ${selected.receiver.name} needs` : 'Home'} width={460}>
        <Layout
          header={(
            <DrawerHeader title={selected ? selected.receiver.name : 'Nothing to show'}
                          subtitle={selected ? homeMeta(selected.receiver) : undefined}
                          onOpenChange={(o) => { if (!o) setSelectedId(null); }} />
          )}
          content={(
            <LayoutContent>
              {selected ? (
                <div className="sheet">
                  <p className="sheet__meta">
                    {selected.receiver.verified ? 'Verified by Garmahat.' : 'Not verified yet.'}
                    {selected.receiver.isSample ? ' Sample home, made up for the demo.' : ''}
                  </p>
                  <div className="ledger">
                    {selected.needs.map((n) => (
                      <NeedRow key={n.needId} need={n} live action={<PledgeButton need={n} receiver={selected.receiver} onPledge={setPledge} />} />
                    ))}
                  </div>
                  <p className="sheet__more"><a className="link" href={`#/homes/${selected.receiver.receiverId}`}>Open the home's page</a></p>
                </div>
              ) : (
                <p className="sheet__meta">This home has no open needs for these filters.</p>
              )}
            </LayoutContent>
          )}
        />
      </Drawer>

      {pledge ? (
        <PledgeDialog open need={pledge.need} receiver={pledge.receiver} initialQty={1} condition="gently_used"
                      onClose={() => setPledge(null)} onPledged={() => reload()} />
      ) : null}
    </div>
  );
}
