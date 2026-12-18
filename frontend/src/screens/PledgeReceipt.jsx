import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Banner } from '@astryxdesign/core/Banner';
import { api } from '../lib/api';
import { usePolling } from '../lib/usePolling';
import { CONDITION, RECEIVER_TYPE } from '../lib/labels';
import { findMyPledge, saveMyPledge, piecesLabel, slotText, dateText, timeText } from '../lib/myPledges';
import { dropoffHoursText } from '../lib/hours';
import Directions from '../components/Directions';
import './PledgeReceipt.css';

const EASE = [0.16, 1, 0.3, 1];
const FINAL = new Set(['received', 'released', 'expired']);

const fmtDate = (s) => dateText(s);
const fmtTime = (s) => timeText(s);

function canPrint() {
  try {
    return typeof window !== 'undefined' && typeof window.print === 'function' && window.self === window.top;
  } catch {
    return false; // cross-origin frame: printing is usually blocked there
  }
}

export function certificateText(receipt, pledge) {
  const r = receipt;
  return [
    'Garmahat delivery certificate',
    '',
    `Donor: ${r.donorName || pledge?.donorName || ''}`,
    `Items: ${piecesLabel(r)}${r.condition ? ` (${(CONDITION[r.condition] || '').toLowerCase()})` : ''}`,
    `Home: ${r.homeName}${r.locality ? `, ${r.locality}` : ''}${r.city ? `, ${r.city}` : ''}${r.darpanId ? ` (NGO Darpan ID ${r.darpanId})` : ''}`,
    `Delivered: ${fmtDate(r.receivedAt)}`,
    `Pledge code: ${r.code}`,
    'Confirmed by the home with your code.',
    '',
    'This is not a tax receipt.',
  ].join('\n');
}


export default function PledgeReceipt({ receiverId, pledgeId, code: codeFromUrl }) {
  const saved = findMyPledge(pledgeId);
  const [code, setCode] = useState(() => (codeFromUrl || saved?.code || '').toUpperCase());
  const [isFinal, setIsFinal] = useState(false);
  const [cancelledHere, setCancelledHere] = useState(false);
  const { data, error, loading, reload } = usePolling(
    () => (code ? api.getPledge(receiverId, pledgeId, code) : Promise.resolve(null)),
    [receiverId, pledgeId, code, isFinal],
    code && !isFinal ? 8000 : 0,
  );

  const pledge = data?.pledge;
  const status = pledge?.status;
  useEffect(() => { if (status && FINAL.has(status)) setIsFinal(true); }, [status]);

  // Keep it on this phone: opening a shared link saves it to My pledges.
  useEffect(() => {
    if (pledge && code && !findMyPledge(pledge.pledgeId)) {
      saveMyPledge({ receiverId: pledge.receiverId, pledgeId: pledge.pledgeId, code, homeName: pledge.homeName, createdAt: pledge.createdAt });
    }
  }, [pledge, code]);

  // The stamp animates in only when the status flips to received while the page is open.
  const firstStatus = useRef(null);
  if (status && firstStatus.current === null) firstStatus.current = status;
  const flipped = status === 'received' && firstStatus.current === 'pledged';

  if (!code) return <CodeGate onCode={(c) => setCode(c)} />;

  if (loading && !data) {
    return (
      <div className="pr" aria-busy="true">
        <div className="page-head"><Skeleton width="60%" height={64} radius="none" /><Skeleton width="40%" height={20} radius="none" /></div>
        <div className="pr__steps">{[0, 1, 2].map((i) => <Skeleton key={i} index={i} height={72} radius="none" />)}</div>
      </div>
    );
  }

  if (error && !data) {
    if (error.status === 403 || error.status === 404) {
      return (
        <div className="pr">
          <div className="page-head">
            <h1>We couldn't open this pledge</h1>
            <p>{error.status === 403 ? "The pledge code in this link doesn't match. Check the code you were given and enter it again." : 'This pledge link is wrong or the pledge no longer exists.'}</p>
          </div>
          {error.status === 403 ? <CodeGate inline onCode={(c) => setCode(c)} /> : <Button label="See my pledges" href="#/my-pledges" />}
        </div>
      );
    }
    return (
      <div className="pr">
        <div className="page-head"><h1>Your pledge</h1></div>
        <Banner status="error" title="We couldn't load your pledge" description={`${error.message} Your pledge is safe; this only failed to load.`}
          endContent={<Button label="Try again" onClick={reload} size="sm" />} />
      </div>
    );
  }

  const receiver = data?.receiver || {};
  const receipt = data?.receipt;
  return (
    <div className="pr">
      <header className="page-head pr__head">
        <h1>{headline(status, pledge)}</h1>
        <p>{piecesLabel(pledge)} for {pledge.homeName}{receiver.locality ? `, ${receiver.locality}` : ''}.</p>
        {error ? <p className="pr__stale" role="status">Couldn't refresh just now. Showing what we had; trying again shortly.</p> : null}
      </header>

      <div className="pr__layout">
        <div className="pr__main">
          <section className="pr__code-row" aria-label="Pledge code">
            <span className="pr__code-label">Pledge code</span>
            <span className="pr__code">{pledge.code}</span>
            {status === 'pledged' ? <span className="pr__code-help">Show this at the home. They enter it to confirm your clothes arrived.</span> : null}
          </section>

          <Timeline pledge={pledge} receipt={receipt} receiver={receiver} cancelledHere={cancelledHere} />

          {status === 'pledged' ? <CancelPledge pledge={pledge} code={code} onDone={() => { setCancelledHere(true); reload(); }} /> : null}
          {status !== 'received' && status !== 'pledged' ? (
            <div className="pr__again">
              <Button label="Pledge again" variant="primary" href="#/donate" />
              <Button label={`See what ${pledge.homeName} still needs`} variant="ghost" href={`#/homes/${pledge.receiverId}`} />
            </div>
          ) : null}
        </div>

        {receipt ? (
          <Receipt receipt={receipt} pledge={pledge} receiver={receiver} flipped={flipped} />
        ) : (
          <aside className="pr__home">
            <h2 className="pr__home-name">{receiver.name || pledge.homeName}</h2>
            <p className="pr__muted">{RECEIVER_TYPE[receiver.type] || 'Home'}{receiver.locality ? ` in ${receiver.locality}` : ''}{receiver.city ? `, ${receiver.city}` : ''}</p>
            {receiver.address && pledge.handover !== 'pickup' ? <p>{receiver.address}</p> : null}
            <p className="pr__muted">{receiver.verified ? 'Verified by Garmahat.' : 'Not verified yet.'}{receiver.darpanId ? ` NGO Darpan ID ${receiver.darpanId}.` : ''}</p>
            {status === 'pledged' ? (
              <>
                <Directions home={receiver} handover={pledge.handover} />
                {receiver.phone ? (
                  <a className="dirlink" href={`tel:${receiver.phone.replace(/[^\d+]/g, '')}`}>
                    Call {receiver.name || 'the home'} on {receiver.phone}
                  </a>
                ) : null}
              </>
            ) : null}
          </aside>
        )}
      </div>
    </div>
  );
}

function headline(status, pledge) {
  if (status === 'received') return 'Delivered';
  if (status === 'released') return 'Pledge released';
  if (status === 'expired') return 'Pledge expired';
  return pledge.handover === 'pickup' ? 'Waiting for pickup' : 'On the way';
}

function Timeline({ pledge, receipt, receiver, cancelledHere }) {
  const now = Date.now() / 1000;
  const s = pledge.status;
  const pickup = pledge.handover === 'pickup';
  const slotPassed = s === 'pledged' && now > pledge.slotEnd;
  const steps = [
    { key: 'pledged', title: 'Pledged', detail: fmtTime(pledge.createdAt), state: 'done' },
    {
      key: 'due',
      title: s === 'pledged' ? (pickup ? 'Pickup due' : 'Drop-off due') : (pickup ? 'Pickup slot' : 'Drop-off slot'),
      detail: slotText(pledge.slotStart, pledge.slotEnd),
      hours: s === 'pledged' && !pickup && dropoffHoursText(receiver.dropoffHours)
        ? `${receiver.name || 'The home'} takes drop-offs ${dropoffHoursText(receiver.dropoffHours)}.` : null,
      note: slotPassed ? `The slot has passed. If ${receiver.name || 'the home'} doesn't confirm it within 24 hours of the slot, the pledge ends and the pieces go back on the board.`
        : s === 'pledged' && pickup ? `${receiver.name || 'The home'} will call you to arrange pickup.` : null,
      state: s === 'pledged' ? 'now' : 'done',
    },
  ];
  if (s === 'released') {
    steps.push({ key: 'end', title: 'Released', detail: pledge.settledAt ? fmtTime(pledge.settledAt) : '', note: cancelledHere ? 'You cancelled this pledge. The pieces went back on the board for other donors.' : 'This pledge was cancelled, by you or by the home, before the clothes were confirmed. The pieces went back on the board for other donors.', state: 'stopped' });
  } else if (s === 'expired') {
    steps.push({ key: 'end', title: 'Expired', detail: pledge.settledAt ? fmtTime(pledge.settledAt) : '', note: 'Nobody confirmed this delivery within 24 hours of the slot, so the pieces went back on the board. If you did drop them off, ask the home to check.', state: 'stopped' });
  } else {
    steps.push({ key: 'end', title: 'Delivered', detail: receipt ? fmtTime(receipt.receivedAt) : 'When the home enters your code', state: s === 'received' ? 'done' : 'todo' });
  }
  return (
    <ol className="pr__steps" aria-label="Pledge status">
      {steps.map((st, i) => (
        <li key={st.key} className={`pr__step pr__step--${st.state}`} aria-current={st.state === 'now' ? 'step' : undefined}>
          <span className="pr__step-n figure" aria-hidden="true">{i + 1}</span>
          <div>
            <div className="pr__step-title">{st.title}</div>
            {st.detail ? <div className="pr__step-detail">{st.detail}</div> : null}
            {st.hours ? <div className="pr__step-detail">{st.hours}</div> : null}
            {st.note ? <p className="pr__step-note">{st.note}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Receipt({ receipt, pledge, receiver, flipped }) {
  const [copyMsg, setCopyMsg] = useState(null);
  const printable = canPrint();
  const r = receipt;
  async function copy() {
    const text = certificateText(r, pledge);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(text);
      setCopyMsg({ ok: true, text: 'Copied. Paste it wherever you keep records.' });
    } catch {
      setCopyMsg({ ok: false, text: "This browser didn't allow copying. Select the certificate text and copy it yourself." });
    }
  }
  return (
    <section className="pr__receipt" aria-labelledby="pr-receipt-h">
      <p id="pr-receipt-h" className="pr__receipt-line">
        Delivered. {r.homeName} confirmed your {piecesLabel(r)} on {fmtDate(r.receivedAt)}.
      </p>
      <p className="pr__muted pr__trust">
        {r.homeVerified ? `${r.homeName} is verified by Garmahat.` : `${r.homeName} is not verified yet.`}
        {r.darpanId ? ` NGO Darpan ID ${r.darpanId}.` : ''}
      </p>
      {r.photoUrl ? (
        <figure className="pr__photo">
          <img src={r.photoUrl} alt={`Handover photo of your ${piecesLabel(r)} at ${r.homeName}`} loading="lazy" />
          <figcaption>Handover photo from {r.homeName}</figcaption>
        </figure>
      ) : null}

      <div className="pr__cert" id="pr-cert">
        <motion.div
          className="pr__stamp" aria-hidden="true"
          initial={flipped ? { opacity: 0, scale: 1.8, rotate: -14 } : false}
          animate={{ opacity: 1, scale: 1, rotate: -8 }}
          transition={{ duration: 0.55, ease: EASE, delay: flipped ? 0.15 : 0 }}
        >
          Delivered
        </motion.div>
        <div className="pr__cert-head">
          <span className="pr__cert-mark">Garmahat</span>
          <span className="pr__cert-kind">Delivery certificate</span>
        </div>
        <dl className="pr__cert-rows">
          <div><dt>Donor</dt><dd>{r.donorName || pledge.donorName}</dd></div>
          <div><dt>Items</dt><dd>{piecesLabel(r)}{r.condition ? `, ${(CONDITION[r.condition] || '').toLowerCase()}` : ''}</dd></div>
          <div><dt>Home</dt><dd>{r.homeName}{receiver.locality || r.locality ? `, ${r.locality || receiver.locality}` : ''}{r.city ? `, ${r.city}` : ''}</dd></div>
          <div><dt>Delivered</dt><dd>{fmtDate(r.receivedAt)}</dd></div>
          <div><dt>Pledge code</dt><dd className="num">{r.code}</dd></div>
          <div><dt>Home checked</dt><dd>{r.homeVerified ? (r.darpanId ? `Verified by Garmahat, NGO Darpan ${r.darpanId}` : 'Verified by Garmahat') : 'Not verified yet'}</dd></div>
        </dl>
        <p className="pr__cert-confirm">Confirmed by the home with your code.</p>
        <p className="pr__cert-note">This is not a tax receipt.</p>
      </div>

      <div className="pr__cert-actions">
        <Button label="Copy certificate text" onClick={copy} />
        {printable ? <Button label="Print" variant="ghost" onClick={() => { try { window.print(); } catch { /* blocked */ } }} /> : null}
      </div>
      {copyMsg ? <p className={copyMsg.ok ? 'pr__muted' : 'pr__warn'} role="status">{copyMsg.text}</p> : null}
    </section>
  );
}

function CancelPledge({ pledge, code, onDone }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  async function cancel() {
    setBusy(true); setErr(null);
    try {
      await api.cancelPledge(pledge.receiverId, pledge.pledgeId, code);
      setOpen(false);
      onDone?.();
    } catch (e) {
      setErr(e.status === 409 ? 'This pledge already changed (it may just have been delivered). Refresh to see it.' : e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="pr__cancel">
      <p className="pr__muted">Can't make it? Cancel so the pieces go back on the board for someone else.</p>
      <Button label="Cancel this pledge" variant="ghost" onClick={() => setOpen(true)} />
      <Dialog isOpen={open} onOpenChange={(o) => { if (!busy) setOpen(o); }} width={420} padding={0}>
        <div className="pr__dlg">
          <DialogHeader title="Cancel this pledge?" onOpenChange={(o) => { if (!busy) setOpen(o); }} />
          <div className="pr__dlg-body">
            <p>Your {piecesLabel(pledge)} go back on the board, and {pledge.homeName} stops expecting you. You can pledge again any time.</p>
            {err ? <p className="pr__warn" role="alert">{err}</p> : null}
          </div>
          <div className="pr__dlg-foot">
            <Button label="Keep my pledge" variant="ghost" onClick={() => setOpen(false)} isDisabled={busy} />
            <Button label="Cancel pledge" variant="destructive" onClick={cancel} isLoading={busy} />
          </div>
        </div>
      </Dialog>
    </div>
  );
}

function CodeGate({ onCode, inline }) {
  const [val, setVal] = useState('');
  const [err, setErr] = useState(null);
  const submit = () => {
    const c = val.trim().toUpperCase().replace(/\s/g, '');
    if (!/^(WM-)?[A-Z0-9]{3,10}$/.test(c)) { setErr('Enter the code you were given, like WM-2412.'); return; }
    onCode(c.startsWith('WM-') ? c : `WM-${c}`);
  };
  const form = (
    <div className="pr__gate">
      <TextInput label="Pledge code" value={val} onChange={(v) => { setVal(v); setErr(null); }} onEnter={submit} placeholder="WM-2412"
        autoCapitalize="characters" status={err ? { type: 'error', message: err } : undefined} width="100%" />
      <Button label="Open my pledge" variant="primary" onClick={submit} />
    </div>
  );
  if (inline) return form;
  return (
    <div className="pr">
      <div className="page-head">
        <h1>Your pledge</h1>
        <p>Enter the pledge code you got when you pledged. It's the code the home asks for at handover.</p>
      </div>
      {form}
    </div>
  );
}

