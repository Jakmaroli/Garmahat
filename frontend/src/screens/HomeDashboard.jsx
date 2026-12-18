import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { api } from '../lib/api';
import { getHomeSession, setHomeSession, clearHomeSession } from '../lib/session';
import { usePolling } from '../lib/usePolling';
import { CONDITION, RECEIVER_TYPE, URGENCY, itemLabel, slotLabel } from '../lib/labels';
import { Count } from '../components/motion';
import { FillBar } from '../components/NeedRow';
import ReceivePanel, { PhotoPicker, firstName, piecesLabel } from '../components/ReceivePanel';
import PostNeedForm from '../components/PostNeedForm';
import './HomeDashboard.css';

const EASE = [0.16, 1, 0.3, 1];
const DEMO = { receiverId: 'home_chamundi', homeKey: 'demo-key-home_chamundi' };

const STATUS = {
  pledged: { label: 'On the way', cls: 'status--pledged' },
  received: { label: 'Received', cls: 'status--received' },
  released: { label: 'Released', cls: 'status--muted' },
  expired: { label: 'Expired', cls: 'status--muted' },
};

function dayKey(ts) {
  const d = new Date(ts * 1000);
  return d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate();
}

/** Today (open, slot today or overdue), Upcoming (open, later days), Past (settled). */
function groupPledges(pledges) {
  const today = dayKey(Date.now() / 1000);
  const g = { today: [], upcoming: [], past: [] };
  for (const p of pledges) {
    if (p.status !== 'pledged') g.past.push(p);
    else if (dayKey(p.slotStart) <= today) g.today.push(p);
    else g.upcoming.push(p);
  }
  g.today.sort((a, b) => a.slotStart - b.slotStart);
  g.upcoming.sort((a, b) => a.slotStart - b.slotStart);
  g.past.sort((a, b) => (b.settledAt || b.slotEnd) - (a.settledAt || a.slotEnd));
  return g;
}

function telHref(phone) {
  return `tel:${(phone || '').replace(/[^\d+]/g, '')}`;
}

function timeOf(ts) {
  return new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

/* ------------------------------------------------------------------ signed out */

function SignedOut({ onSignedIn }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const tryDemo = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.homeLogin(DEMO.receiverId, DEMO.homeKey);
      try { setHomeSession(DEMO.receiverId, DEMO.homeKey, out.receiver.name); } catch { /* storage off: keep it in memory */ }
      onSignedIn({ ...DEMO, name: out.receiver.name });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <div className="dash dash--out">
      <header className="page-head">
        <h1>For homes</h1>
        <p>Night shelters, children&rsquo;s homes, old age homes and NGOs: post exactly what you need, see who is coming, and confirm each handover with the donor&rsquo;s code.</p>
      </header>
      <ol className="explain">
        <li>
          <span className="figure" aria-hidden="true">1</span>
          <div><h3>Post your needs by size</h3><p>&ldquo;12 men&rsquo;s jackets, size L.&rdquo; Donors see a live count of what is still needed, so you get what you listed and nothing to sort.</p></div>
        </li>
        <li>
          <span className="figure" aria-hidden="true">2</span>
          <div><h3>See who is coming</h3><p>Each pledge shows the donor&rsquo;s name, phone and drop-off slot. Undelivered pledges go back on the list a day after their slot.</p></div>
        </li>
        <li>
          <span className="figure" aria-hidden="true">3</span>
          <div><h3>Confirm with the code</h3><p>The donor shows a code like WM-2412. You type it in, add a photo if you like, and their receipt turns to Delivered.</p></div>
        </li>
      </ol>
      <div className="dash-out__actions">
        <Button label="Sign in to your home" variant="primary" size="lg" href="#/sign-in" />
        <Button label="Register your home" size="lg" href="#/register" />
      </div>
      <div className="demo-try">
        <Button label="Try the demo home" variant="ghost" size="lg" isLoading={busy} onClick={tryDemo} />
        <p>Opens Chamundi Night Shelter. This is a made-up sample home.</p>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ pledges */

function PledgeRow({ p, index, onReceive, onRelease, busy }) {
  const st = STATUS[p.status] || STATUS.pledged;
  const open = p.status === 'pledged';
  const overdue = open && p.slotEnd * 1000 < Date.now();
  return (
    <motion.li
      layout="position"
      className="prow"
      initial={{ opacity: 0, x: -16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ duration: 0.4, ease: EASE, delay: Math.min(index, 8) * 0.04 }}
    >
      <div className="prow__who">
        <span className="prow__name">{firstName(p.donorName)}</span>
        <span className={`status ${st.cls}`}>{st.label}</span>
      </div>
      <div className="prow__what">
        {piecesLabel(p)}
        <span className="prow__cond">{CONDITION[p.condition] ? `, ${CONDITION[p.condition].toLowerCase()}` : ''}</span>
      </div>
      <div className="prow__when">
        <span>{slotLabel(p.slotStart, p.slotEnd)}</span>
        {overdue ? <span className="prow__late">Slot has passed</span> : null}
        <span className="prow__how">{p.handover === 'pickup' ? `Pickup from ${p.pickupAddress || 'the donor'}` : 'Drop-off at your home'}</span>
      </div>
      <div className="prow__contact">
        {p.donorPhone ? <a className="link" href={telHref(p.donorPhone)} aria-label={`Call ${firstName(p.donorName)} on ${p.donorPhone}`}>{p.donorPhone}</a> : null}
        {p.photoUrl ? <a className="link" href={p.photoUrl} target="_blank" rel="noreferrer">Handover photo</a> : null}
      </div>
      {open ? (
        <div className="prow__actions">
          <Button size="lg" label="Enter code" variant="primary" onClick={() => onReceive(p)} isDisabled={busy} />
          <Button size="lg" label="Release" variant="ghost" onClick={() => onRelease(p)} isDisabled={busy} />
        </div>
      ) : null}
    </motion.li>
  );
}

function PledgeGroup({ title, items, empty, ...rowProps }) {
  return (
    <section className="pgroup" aria-label={title}>
      <h3 className="pgroup__title">{title} <span className="num">{items.length}</span></h3>
      {items.length ? (
        <ul className="plist">
          <AnimatePresence initial>
            {items.map((p, i) => <PledgeRow key={p.pledgeId} p={p} index={i} {...rowProps} />)}
          </AnimatePresence>
        </ul>
      ) : <p className="pgroup__empty">{empty}</p>}
    </section>
  );
}

/* ------------------------------------------------------------------ needs */

function NeedLine({ need, onToggle, busy }) {
  const closed = need.status === 'closed';
  const fulfilled = need.status === 'fulfilled';
  return (
    <motion.li
      layout="position"
      className={`nrow${closed ? ' nrow--closed' : ''}`}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.4, ease: EASE }}
    >
      <div className="nrow__head">
        <div>
          <div className="nrow__what">{itemLabel(need)}</div>
          <div className="nrow__meta">
            {closed ? <span className="status status--muted">Closed. Donors can&rsquo;t see it.</span>
              : fulfilled ? <span className="status status--received">Fulfilled</span>
                : <span className={need.urgency === 'high' ? 'tag tag--urgent' : 'tag'}>{URGENCY[need.urgency]}</span>}
            {need.note ? <span className="nrow__note">{need.note}</span> : null}
          </div>
        </div>
        {fulfilled ? null : (
          <Button size="lg" label={closed ? 'Reopen' : 'Close'} variant="ghost" isDisabled={busy}
            onClick={() => onToggle(need, closed ? 'open' : 'closed')} />
        )}
      </div>
      <dl className="nrow__figs">
        <div><dt>Needed</dt><dd><Count value={need.needed} /></dd></div>
        <div><dt>Pledged</dt><dd><Count value={need.pledged} className="figure fig--pledged" /></dd></div>
        <div><dt>Received</dt><dd><Count value={need.received} className="figure fig--received" /></dd></div>
        <div className="nrow__still"><dt>Still needed</dt><dd><Count value={closed ? 0 : need.remaining} /></dd></div>
      </dl>
      <FillBar needed={need.needed} pledged={need.pledged} received={need.received} />
    </motion.li>
  );
}

/* ------------------------------------------------------------------ loading / error */

function Loading() {
  return (
    <div className="dash" aria-busy="true" aria-label="Loading your home">
      <Skeleton height={56} width="60%" radius="none" />
      <div className="bleed block-indigo dash-skel-block"><Skeleton height={120} radius="none" index={1} /></div>
      {[0, 1, 2].map((i) => <Skeleton key={i} height={72} radius="none" index={i + 2} />)}
    </div>
  );
}

/* ------------------------------------------------------------------ signed in */

function Dashboard({ session, onSignOut }) {
  const { receiverId: rid, homeKey } = session;
  const { data, error, loading, reload, at } = usePolling(async () => {
    const [home, pledges] = await Promise.all([api.receiver(rid), api.homePledges(rid, homeKey)]);
    return { home, pledges };
  }, [rid, homeKey], 10000);

  const [formOpen, setFormOpen] = useState(false);
  const [posted, setPosted] = useState(null);
  const [dialog, setDialog] = useState(null); // {kind: 'receive'|'release', pledge}
  const [dialogFile, setDialogFile] = useState(null);
  const [dialogCode, setDialogCode] = useState('');
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState(null);
  const [flash, setFlash] = useState(null);
  const [needBusy, setNeedBusy] = useState(null);
  const [needError, setNeedError] = useState(null);
  const [showAllPast, setShowAllPast] = useState(false);
  const [showClosed, setShowClosed] = useState(false);

  const pledges = data?.pledges || [];
  const needs = data?.home?.needs || [];
  const groups = useMemo(() => groupPledges(pledges), [pledges]);
  const sortedNeeds = useMemo(() => {
    const rank = { high: 0, medium: 1, low: 2 };
    return [...needs].sort((a, b) => (rank[a.urgency] ?? 3) - (rank[b.urgency] ?? 3) || b.createdAt - a.createdAt);
  }, [needs]);
  const activeNeeds = sortedNeeds.filter((n) => n.status !== 'closed');
  const closedNeeds = sortedNeeds.filter((n) => n.status === 'closed');
  const tallies = useMemo(() => ({
    received: needs.reduce((s, n) => s + n.received, 0),
    onTheWay: pledges.filter((p) => p.status === 'pledged').length,
    piecesOnTheWay: pledges.filter((p) => p.status === 'pledged').reduce((s, p) => s + p.qty, 0),
    openNeeds: needs.filter((n) => n.status === 'open' && n.remaining > 0).length,
  }), [needs, pledges]);

  if (loading && !data) return <Loading />;

  if (!data) {
    const badKey = error?.status === 401 || error?.status === 404;
    return (
      <div className="dash">
        <div className="state state--error" role="alert">
          <h2>{badKey ? 'This home key didn\'t work' : 'We couldn\'t load your home'}</h2>
          <p>{badKey
            ? 'The key saved in this browser doesn\'t match the home. Sign out and sign in again with the key you got when you registered.'
            : `${error?.message || 'Something went wrong.'} Check your connection and try again.`}</p>
          <div className="state__actions">
            {badKey ? null : <Button size="lg" label="Try again" variant="primary" onClick={reload} />}
            <Button size="lg" label="Sign out" onClick={onSignOut} />
          </div>
        </div>
      </div>
    );
  }

  const home = data.home;
  const sample = home.isSample || homeKey.startsWith('demo-key-');

  const openDialog = (kind, pledge) => { setDialog({ kind, pledge }); setDialogFile(null); setDialogCode(''); setDialogError(null); };
  const closeDialog = () => { if (!dialogBusy) setDialog(null); };
  const confirmDialog = async () => {
    const { kind, pledge } = dialog;
    setDialogBusy(true);
    setDialogError(null);
    try {
      if (kind === 'receive') {
        const digits = dialogCode.replace(/\D/g, '');
        if (digits.length !== 4) throw new Error('Enter the 4 digits from the donor\u2019s code, like 2412.');
        const code = `WM-${digits}`;
        const photoKey = dialogFile ? await api.uploadPhoto(rid, homeKey, pledge.pledgeId, dialogFile) : undefined;
        await api.receive(rid, homeKey, pledge.pledgeId, code, photoKey);
        setFlash(`Received ${piecesLabel(pledge)}, from ${pledge.donorName}. Their receipt now says Delivered.`);
      } else {
        await api.release(rid, homeKey, pledge.pledgeId);
        setFlash(`Released ${piecesLabel(pledge)}. They are back on your list for other donors.`);
      }
      setDialog(null);
      reload();
    } catch (err) {
      setDialogError(err.message);
    } finally {
      setDialogBusy(false);
    }
  };

  const toggleNeed = async (need, status) => {
    setNeedBusy(need.needId);
    setNeedError(null);
    try {
      await api.setNeedStatus(rid, homeKey, need.needId, status);
      await reload();
    } catch (err) {
      setNeedError(err.message);
    } finally {
      setNeedBusy(null);
    }
  };

  const past = showAllPast ? groups.past : groups.past.slice(0, 5);
  const rowProps = { onReceive: (p) => openDialog('receive', p), onRelease: (p) => openDialog('release', p), busy: dialogBusy };

  return (
    <div className="dash">
      <header className="dash__head">
        <div className="dash__title">
          <h1>{home.name}</h1>
          <p>
            {RECEIVER_TYPE[home.type] || 'Home'} in {home.locality}, {home.city}.{' '}
            <a className="link" href={`#/homes/${rid}`}>See your public page</a>
          </p>
          {sample ? <p className="dash__sample">This is a made-up sample home for the demo.</p> : null}
        </div>
        <dl className="tallies" aria-label="Your numbers so far">
          <div><dt>Received</dt><dd><Count value={tallies.received} /></dd><small>{tallies.received === 1 ? 'piece' : 'pieces'} so far</small></div>
          <div><dt>On the way</dt><dd><Count value={tallies.onTheWay} /></dd><small>{tallies.onTheWay === 1 ? 'pledge' : 'pledges'}{tallies.onTheWay ? `, ${tallies.piecesOnTheWay} ${tallies.piecesOnTheWay === 1 ? 'piece' : 'pieces'}` : ''}</small></div>
          <div><dt>Open needs</dt><dd><Count value={tallies.openNeeds} /></dd><small>with pieces still needed</small></div>
        </dl>
      </header>

      <div className="bleed block-indigo dash__receive">
        <ReceivePanel rid={rid} homeKey={homeKey} homeName={home.name} pledges={pledges} onReceived={() => reload()} />
      </div>

      {error ? (
        <p className="dash__stale" role="status">
          We couldn&rsquo;t refresh just now{at ? `. Showing what we had at ${timeOf(at)}` : ''}. We&rsquo;ll keep trying.
        </p>
      ) : null}

      <section className="dash__section" aria-labelledby="pledges-title">
        <div className="section-head">
          <h2 id="pledges-title">Incoming pledges</h2>
          <p>Updates every 10 seconds. Call a donor if their slot doesn&rsquo;t suit you.</p>
        </div>
        <AnimatePresence>
          {flash ? (
            <motion.p key={flash} className="flash" role="status" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }} transition={{ duration: 0.3, ease: EASE }}>
              {flash}
              <button type="button" className="flash__close" onClick={() => setFlash(null)}>Dismiss</button>
            </motion.p>
          ) : null}
        </AnimatePresence>
        {pledges.length === 0 ? (
          <div className="state">
            <h3>No pledges yet</h3>
            <p>When a donor pledges clothes for one of your needs, they show up here with their name, phone and drop-off slot.</p>
            {activeNeeds.length === 0 ? <Button size="lg" label="Post a need" variant="primary" onClick={() => setFormOpen(true)} /> : null}
          </div>
        ) : (
          <>
            <PledgeGroup title="Today" items={groups.today} empty="Nobody is due today." {...rowProps} />
            <PledgeGroup title="Upcoming" items={groups.upcoming} empty="Nothing booked for the coming days yet." {...rowProps} />
            <PledgeGroup title="Past" items={past} empty="Received and released pledges show up here." {...rowProps} />
            {groups.past.length > 5 ? (
              <Button size="lg" label={showAllPast ? 'Show fewer' : `Show all ${groups.past.length} past pledges`} variant="ghost"
                onClick={() => setShowAllPast((v) => !v)} />
            ) : null}
          </>
        )}
      </section>

      <section className="dash__section" aria-labelledby="needs-title">
        <div className="section-head section-head--action">
          <div>
            <h2 id="needs-title">Your needs</h2>
            <p>What donors see on your page. Close a need when you have enough.</p>
          </div>
          {formOpen ? null : <Button label="Post a need" variant="primary" size="lg" onClick={() => { setPosted(null); setFormOpen(true); }} />}
        </div>
        <AnimatePresence initial={false}>
          {formOpen ? (
            <motion.div key="form" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              transition={{ duration: 0.32, ease: EASE }}>
              <PostNeedForm rid={rid} homeKey={homeKey} onCancel={() => setFormOpen(false)}
                onPosted={(created) => { setFormOpen(false); setPosted(created.length); reload(); }} />
            </motion.div>
          ) : null}
        </AnimatePresence>
        {posted ? (
          <p className="flash" role="status">
            Posted {posted} {posted === 1 ? 'need' : 'needs'}. Donors near you can see {posted === 1 ? 'it' : 'them'} now.
            <button type="button" className="flash__close" onClick={() => setPosted(null)}>Dismiss</button>
          </p>
        ) : null}
        {needError ? <p className="form-error" role="alert">{needError}</p> : null}
        {activeNeeds.length === 0 && closedNeeds.length === 0 ? (
          formOpen ? null : (
            <div className="state">
              <h3>You haven&rsquo;t posted any needs</h3>
              <p>Post what you need, by size and number. Donors near you will see a live count of what is still needed.</p>
              <Button size="lg" label="Post a need" variant="primary" onClick={() => setFormOpen(true)} />
            </div>
          )
        ) : (
          <ul className="nlist">
            <AnimatePresence initial={false}>
              {activeNeeds.map((n) => <NeedLine key={n.needId} need={n} onToggle={toggleNeed} busy={needBusy === n.needId} />)}
            </AnimatePresence>
          </ul>
        )}
        {closedNeeds.length ? (
          <div className="closed">
            <Button size="lg" label={showClosed ? 'Hide closed needs' : `Show ${closedNeeds.length} closed ${closedNeeds.length === 1 ? 'need' : 'needs'}`}
              variant="ghost" onClick={() => setShowClosed((v) => !v)} />
            {showClosed ? (
              <ul className="nlist nlist--closed">
                <AnimatePresence initial={false}>
                  {closedNeeds.map((n) => <NeedLine key={n.needId} need={n} onToggle={toggleNeed} busy={needBusy === n.needId} />)}
                </AnimatePresence>
              </ul>
            ) : null}
          </div>
        ) : null}
      </section>

      <footer className="dash__foot">
        <p>Keep your home key safe. Anyone with it can confirm handovers.</p>
        <Button size="lg" label="Sign out" onClick={onSignOut} />
      </footer>

      <Dialog isOpen={Boolean(dialog)} onOpenChange={(o) => { if (!o) closeDialog(); }} purpose="form" width="min(30rem, 92vw)" padding={4}>
        {dialog ? (
          <div className="dlg">
            {dialog.kind === 'receive' ? (
              <>
                <DialogHeader title={`Receive ${piecesLabel(dialog.pledge)}`} />
                <p>From {dialog.pledge.donorName}. Ask them for the code on their pledge. Only the donor has it, so it shows they really handed the clothes over.</p>
                <TextInput label="Donor's code" htmlName="code" inputMode="numeric" autoComplete="off" value={dialogCode}
                  onChange={setDialogCode} isRequired
                  description="The 4 digits after WM-, for example 2412." isDisabled={dialogBusy} />
                <PhotoPicker file={dialogFile} onChange={setDialogFile} disabled={dialogBusy} />
              </>
            ) : (
              <>
                <DialogHeader title={`Release ${firstName(dialog.pledge.donorName)}\u2019s pledge?`} />
                <p>Release these {dialog.pledge.qty} {dialog.pledge.qty === 1 ? 'piece' : 'pieces'} back to the list? The donor&rsquo;s code stops working.</p>
                <p className="dlg__sub">Do this if {firstName(dialog.pledge.donorName)} told you they can&rsquo;t come.</p>
              </>
            )}
            {dialogError ? <p className="form-error" role="alert">{dialogError}</p> : null}
            <div className="dlg__actions">
              <Button size="lg" label={dialog.kind === 'receive' ? 'Not yet' : 'Keep the pledge'} variant="ghost" onClick={closeDialog} isDisabled={dialogBusy} />
              {dialog.kind === 'receive'
                ? <Button size="lg" label={dialogFile ? 'Confirm with photo' : 'Confirm received'} variant="primary" isLoading={dialogBusy} onClick={confirmDialog} />
                : <Button size="lg" label={`Release ${dialog.pledge.qty} ${dialog.pledge.qty === 1 ? 'piece' : 'pieces'}`} variant="destructive" isLoading={dialogBusy} onClick={confirmDialog} />}
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

export default function HomeDashboard() {
  const [session, setSession] = useState(() => getHomeSession());
  const signOut = () => {
    try { clearHomeSession(); } catch { /* storage off */ }
    setSession(null);
  };
  if (!session?.receiverId || !session?.homeKey) return <SignedOut onSignedIn={setSession} />;
  return <Dashboard key={session.receiverId} session={session} onSignOut={signOut} />;
}
