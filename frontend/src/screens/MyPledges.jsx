import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Banner } from '@astryxdesign/core/Banner';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { api } from '../lib/api';
import { usePolling } from '../lib/usePolling';
import { listMyPledges, saveMyPledge, parsePledgeLink, piecesLabel, pledgeHref, slotText, dateText } from '../lib/myPledges';
import { Count, Stagger, StaggerItem } from '../components/motion';
import './MyPledges.css';

const STATUS = { pledged: 'On the way', received: 'Delivered', released: 'Released', expired: 'Expired' };
const fmtDate = (s) => dateText(s, { short: true });

export default function MyPledges() {
  const [version, setVersion] = useState(0);
  const saved = listMyPledges();
  const keyList = saved.map((p) => p.pledgeId).join(',');
  const { data, error, loading, reload } = usePolling(
    () => (saved.length ? api.lookupPledges(saved.map(({ receiverId, pledgeId, code }) => ({ receiverId, pledgeId, code }))) : Promise.resolve({ items: [] })),
    [keyList, version],
    saved.length ? 15000 : 0,
  );

  const items = (data?.items || []).slice().sort((a, b) => (b.pledge.createdAt || 0) - (a.pledge.createdAt || 0));
  const delivered = items.filter((i) => i.receipt);
  const piecesDelivered = delivered.reduce((n, i) => n + (i.receipt.qty || 0), 0);
  const homesDelivered = new Set(delivered.map((i) => i.pledge.receiverId)).size;
  const onTheWay = items.filter((i) => i.pledge.status === 'pledged').reduce((n, i) => n + i.pledge.qty, 0);
  const missing = data ? saved.length - items.length : 0;

  return (
    <div className="mp">
      <header className="page-head">
        <h1>My pledges</h1>
        <p>What you pledged from this phone, and what the homes confirmed.</p>
      </header>

      {!saved.length ? (
        <div className="mp__empty">
          <EmptyState
            title="No pledges on this phone yet"
            description="When you pledge clothes, the pledge and its code are saved here. Pledges are saved on this phone only, so a pledge made on another phone won't show up unless you add its link."
            actions={<Button label="Donate clothes" variant="primary" href="#/donate" />}
            headingLevel={2}
          />
        </div>
      ) : loading && !data ? (
        <div aria-busy="true">
          <div className="mp__tally"><Skeleton width="70%" height={96} radius="none" /></div>
          <div className="ledger">{saved.slice(0, 4).map((p, i) => <div className="ledger__row" key={p.pledgeId}><Skeleton index={i} height={44} radius="none" /></div>)}</div>
        </div>
      ) : error && !data ? (
        <Banner status="error" title="We couldn't load your pledges" description={`${error.message} They're still saved on this phone.`}
          endContent={<Button label="Try again" size="sm" onClick={reload} />} />
      ) : (
        <>
          <section className="mp__tally bleed block-indigo" aria-label="Your record">
            <p className="mp__tally-line">
              {piecesDelivered > 0 ? (
                <>You've delivered <Count value={piecesDelivered} className="figure mp__fig" /> {piecesDelivered === 1 ? 'piece' : 'pieces'} to{' '}
                  <Count value={homesDelivered} className="figure mp__fig" /> {homesDelivered === 1 ? 'home' : 'homes'}.</>
              ) : (
                <>Nothing confirmed as delivered yet.</>
              )}
            </p>
            <p className="mp__tally-sub">
              {onTheWay > 0 ? <><Count value={onTheWay} className="figure mp__fig-sm" /> {onTheWay === 1 ? 'piece' : 'pieces'} on the way. </> : null}
              Counted only from deliveries the homes confirmed with your code.
            </p>
          </section>

          {error ? <p className="mp__stale" role="status">Couldn't refresh just now. Showing what we had.</p> : null}

          <Stagger className="ledger mp__list" as="ol">
            {items.map(({ pledge: p, receiver, receipt }) => (
              <StaggerItem as="li" key={p.pledgeId} className={`ledger__row mp__row mp__row--${p.status}`}>
                <a className="mp__link" href={pledgeHref({ receiverId: p.receiverId, pledgeId: p.pledgeId, code: p.code })}>
                  <span className="ledger__what">{piecesLabel(p)}</span>
                  <span className="ledger__meta">{receiver?.name || p.homeName}{receiver?.locality ? `, ${receiver.locality}` : ''}</span>
                </a>
                <div className="mp__state">
                  <span className={`mp__status mp__status--${p.status}`}>{STATUS[p.status] || p.status}</span>
                  <span className="ledger__meta">
                    {receipt ? fmtDate(receipt.receivedAt) : p.status === 'pledged' ? slotText(p.slotStart, p.slotEnd) : p.settledAt ? fmtDate(p.settledAt) : ''}
                  </span>
                  <span className="num mp__code">{p.code}</span>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
          {missing > 0 ? <p className="mp__stale">{missing === 1 ? "1 saved pledge couldn't be found. Its link may be wrong." : `${missing} saved pledges couldn't be found. Their links may be wrong.`}</p> : null}
          <p className="mp__stale">Pledges are saved on this phone only.</p>
        </>
      )}

      <AddByLink onAdded={() => setVersion((v) => v + 1)} />
    </div>
  );
}

function AddByLink({ onAdded }) {
  const [open, setOpen] = useState(false);
  const [val, setVal] = useState('');
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(null);
  async function add() {
    setErr(null); setOk(null);
    const ref = parsePledgeLink(val);
    if (!ref) { setErr('Paste the whole pledge link, the one that has /pledge/ and code= in it.'); return; }
    setBusy(true);
    try {
      const res = await api.getPledge(ref.receiverId, ref.pledgeId, ref.code);
      saveMyPledge({ ...ref, code: res.pledge.code, homeName: res.pledge.homeName, createdAt: res.pledge.createdAt });
      setOk(`Added your pledge to ${res.pledge.homeName}.`);
      setVal('');
      onAdded();
    } catch (e) {
      setErr(e.status === 403 || e.status === 404 ? "That link doesn't open a pledge. Check you copied all of it." : e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mp__add" aria-labelledby="mp-add-h">
      <h2 id="mp-add-h" className="mp__add-h">Pledged on another phone?</h2>
      {open ? (
        <div className="mp__add-form">
          <TextInput label="Pledge link" value={val} onChange={(v) => { setVal(v); setErr(null); }} onEnter={add}
            placeholder="Paste the link from your pledge" description="Open the pledge on the other phone, copy the page link and paste it here."
            status={err ? { type: 'error', message: err } : undefined} width="100%" />
          <div className="mp__add-actions">
            <Button label="Add pledge" variant="primary" onClick={add} isLoading={busy} />
            <Button label="Cancel" variant="ghost" onClick={() => { setOpen(false); setErr(null); }} />
          </div>
        </div>
      ) : (
        <Button label="Add a pledge by link" onClick={() => { setOpen(true); setOk(null); }} />
      )}
      {ok ? <p className="mp__ok" role="status">{ok}</p> : null}
    </section>
  );
}
