import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Banner } from '@astryxdesign/core/Banner';
import { motion } from 'motion/react';
import { api } from '../lib/api';
import { itemLabel, RECEIVER_TYPE, CONDITION, CATEGORY_PLURAL } from '../lib/labels';
import { saveMyPledge, pledgeHref, piecesLabel, slotText } from '../lib/myPledges';
import './PledgeDialog.css';

// Homes keep Indian hours, so slots are worked out in IST (UTC+5:30, no daylight saving) wherever the phone is.
const IST_MS = 5.5 * 3600 * 1000;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DEFAULT_HOURS = { days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], from: '10:00', to: '18:00' };
const EASE = [0.16, 1, 0.3, 1];

function istEpoch(y, m, d, minutes) {
  return Math.floor((Date.UTC(y, m, d, 0, minutes) - IST_MS) / 1000);
}
function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : null;
}
function clock(minutes) {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const h12 = h % 12 || 12;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}
export function hoursLabel(hours) {
  const h = hours || DEFAULT_HOURS;
  const days = WEEK.filter((d) => (h.days || []).includes(d));
  let dayText;
  if (days.length === 7) dayText = 'Every day';
  else if (days.length && WEEK.indexOf(days[days.length - 1]) - WEEK.indexOf(days[0]) === days.length - 1) dayText = `${days[0]} to ${days[days.length - 1]}`;
  else dayText = days.join(', ');
  const from = toMinutes(h.from);
  const to = toMinutes(h.to);
  return from != null && to != null ? `${dayText}, ${clock(from)} to ${clock(to)}` : dayText;
}

/** The next 7 days the home is open, each with the time windows still ahead. */
function buildDays(hours, nowMs = Date.now()) {
  const h = hours || DEFAULT_HOURS;
  const from = toMinutes(h.from) ?? 600;
  const to = toMinutes(h.to) ?? 1080;
  const step = to - from > 360 ? 120 : 60;
  const nowS = Math.floor(nowMs / 1000);
  const out = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(nowMs + IST_MS + i * 86400000);
    const y = d.getUTCFullYear(); const mo = d.getUTCMonth(); const day = d.getUTCDate();
    const name = DAY_NAMES[d.getUTCDay()];
    if (!(h.days || []).includes(name)) continue;
    const windows = [];
    for (let s = from; s < to; s += step) {
      const e = Math.min(s + step, to);
      const start = istEpoch(y, mo, day, s);
      const end = istEpoch(y, mo, day, e);
      if (end <= nowS + 15 * 60) continue; // already over, or about to be
      windows.push({ id: `${start}`, start, end, label: `${clock(s)} to ${clock(e)}` });
    }
    if (!windows.length) continue;
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : name;
    const monthDay = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    out.push({ id: `${y}-${mo}-${day}`, label, sub: monthDay, windows });
  }
  return out;
}

export function normalisePhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function stillNeeded(n) {
  return n <= 0 ? '0 left.' : `${n} still needed.`;
}

/**
 * Pledge dialog. Contract (used by Donate, Needs board and Home pages):
 * <PledgeDialog open need={need} receiver={receiverSummary} initialQty={n} condition={condition}
 *   onClose={fn} onPledged={(pledge, need) => {}} />
 * Don't close the dialog from onPledged: it shows the pledge code next, and calls onClose on Done.
 */
export default function PledgeDialog({ open, need, receiver, initialQty = 1, condition: initialCondition, onClose, onPledged }) {
  const [home, setHome] = useState(receiver || null);
  const [remaining, setRemaining] = useState(need?.remaining ?? 0);
  const [qty, setQty] = useState(1);
  const [condition, setCondition] = useState('gently_used');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [handover, setHandover] = useState('dropoff');
  const [address, setAddress] = useState('');
  const [dayId, setDayId] = useState(null);
  const [slotId, setSlotId] = useState(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [race, setRace] = useState(null); // {remaining}
  const [done, setDone] = useState(null); // {pledge, need}
  const opened = useRef(null);
  const bodyRef = useRef(null);

  // Fresh state each time it opens for a need.
  useEffect(() => {
    if (!open || !need) return;
    const key = `${need.receiverId}/${need.needId}`;
    if (opened.current === key) return;
    opened.current = key;
    const rem = Math.max(0, need.remaining ?? 0);
    setRemaining(rem);
    setQty(Math.max(1, Math.min(initialQty || 1, rem || 1)));
    setCondition(initialCondition === 'new' ? 'new' : 'gently_used');
    setHandover('dropoff'); setAddress(''); setDayId(null); setSlotId(null);
    setTried(false); setBusy(false); setError(null); setRace(null); setDone(null);
    setHome(receiver || null);
  }, [open, need, receiver, initialQty, initialCondition]);
  useEffect(() => { if (!open) opened.current = null; }, [open]);

  // Full home record for hours and address (the summary from a list may not carry them).
  useEffect(() => {
    if (!open || !need?.receiverId) return undefined;
    let live = true;
    api.receiver(need.receiverId).then((r) => {
      if (!live || !r) return;
      setHome((h) => ({ ...(h || {}), ...r }));
      const fresh = (r.needs || []).find((n) => n.needId === need.needId);
      if (fresh && !done) setRemaining((cur) => (race ? cur : Math.max(0, fresh.remaining)));
    }).catch(() => { /* fall back to the summary and default hours */ });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, need?.receiverId, need?.needId]);

  const hours = home?.dropoffHours || receiver?.dropoffHours || null;
  const days = useMemo(() => (open ? buildDays(hours) : []), [open, hours]);
  const day = days.find((d) => d.id === dayId) || days[0] || null;
  const slot = day?.windows.find((w) => w.id === slotId) || null;
  useEffect(() => { if (days.length && !days.some((d) => d.id === dayId)) setDayId(days[0].id); }, [days, dayId]);

  if (!need) return null;

  const max = Math.max(0, remaining);
  const digits = normalisePhone(phone);
  const errs = {
    name: name.trim().length < 2 ? 'Enter your name so the home knows who is coming.' : null,
    phone: !digits ? 'Enter a 10 digit mobile number, like 98450 12345.' : null,
    address: handover === 'pickup' && address.trim().length < 8 ? 'Enter the address to pick up from.' : null,
    slot: !slot ? (handover === 'pickup' ? 'Pick a day and time for pickup.' : 'Pick a day and time to drop off.') : null,
  };
  const valid = max > 0 && qty >= 1 && qty <= max && !Object.values(errs).some(Boolean);
  const noun = CATEGORY_PLURAL[need.category] || 'pieces';
  const homeName = home?.name || receiver?.name || 'the home';

  const close = () => { if (!busy) onClose?.(); };

  async function submit() {
    setTried(true);
    setError(null);
    if (!valid || busy) {
      // Bring the first problem into view: on a phone it is often below the fold.
      requestAnimationFrame(() => {
        const el = bodyRef.current?.querySelector('[aria-invalid="true"], .pd__err');
        el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        if (el?.focus && el.matches('input')) el.focus({ preventScroll: true });
      });
      return;
    }
    setBusy(true);
    try {
      const body = {
        receiverId: need.receiverId, needId: need.needId, qty, condition,
        donorName: name.trim(), donorPhone: `+91 ${digits}`, handover,
        slotStart: slot.start, slotEnd: slot.end,
      };
      if (handover === 'pickup') body.pickupAddress = address.trim();
      const res = await api.pledge(body);
      const p = res.pledge;
      saveMyPledge({ receiverId: p.receiverId, pledgeId: p.pledgeId, code: p.code, homeName: p.homeName || homeName, createdAt: p.createdAt });
      setRace(null);
      setDone({ pledge: p, need: res.need });
      if (res.need) setRemaining(res.need.remaining);
      onPledged?.(p, res.need);
    } catch (e) {
      if (e.status === 409) {
        const left = Math.max(0, Number(e.data?.remaining ?? 0));
        setRemaining(left);
        setRace({ remaining: left, lowered: left > 0 && qty > left });
        bodyRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' });
        if (left > 0) setQty((q) => Math.min(q, left));
      } else {
        setError(e.message || 'The pledge did not go through. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  const setQ = (n) => setQty(Math.max(1, Math.min(max || 1, n)));
  const ctaLabel = max <= 0 ? 'Close' : `Pledge ${qty} ${qty === 1 ? piecesLabel({ qty: 1, category: need.category }).slice(2) : noun}`;

  return (
    <Dialog isOpen={!!open} onOpenChange={(o) => { if (!o) close(); }} purpose="form" width={560} maxHeight="94dvh" padding={0}>
      {done ? (
        <Success done={done} home={home} homeName={homeName} hours={hours} onDone={() => onClose?.()} />
      ) : (
        <div className="pd">
          <DialogHeader
            title={`Pledge ${itemLabel(need)}`}
            subtitle={`To ${homeName}${home?.locality ? `, ${home.locality}` : ''}`}
            onOpenChange={(o) => { if (!o) close(); }}
          />
          <div className="pd__body" ref={bodyRef}>
            {race ? (
              <motion.div className="pd__race" role="alert" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: EASE }}>
                <p className="pd__race-title">Someone pledged just before you. {stillNeeded(race.remaining)}</p>
                <p className="pd__race-text">
                  {race.remaining > 0
                    ? (race.lowered
                      ? `We lowered your pledge to ${Math.min(qty, race.remaining)}. Check it and pledge again.`
                      : `Your ${qty} still fit. Pledge again to hold them.`)
                    : `${homeName} has every piece it asked for here. Close this and pick another home that needs them.`}
                </p>
              </motion.div>
            ) : null}
            {error ? <Banner status="error" title="The pledge did not go through" description={error} /> : null}

            <section className="pd__sec pd__qty" aria-labelledby="pd-qty">
              <div>
                <h3 id="pd-qty" className="pd__h">How many?</h3>
                <p className="pd__hint">
                  <motion.span key={max} initial={race ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
                    {max <= 0 ? 'None still needed' : `Up to ${max}. ${max} still needed.`}
                  </motion.span>
                </p>
              </div>
              <div className="pd__stepper">
                <Button label="One fewer" isIconOnly icon={<span aria-hidden="true" className="pd__sign">−</span>} onClick={() => setQ(qty - 1)} isDisabled={qty <= 1 || max <= 0} />
                <output className="figure pd__qty-figure" aria-live="polite" aria-label={`${qty} ${noun}`}>{max <= 0 ? 0 : qty}</output>
                <Button label="One more" isIconOnly icon={<span aria-hidden="true" className="pd__sign">+</span>} onClick={() => setQ(qty + 1)} isDisabled={qty >= max} />
              </div>
            </section>

            <section className="pd__sec" aria-labelledby="pd-cond">
              <h3 id="pd-cond" className="pd__h">Condition</h3>
              <SegmentedControl label="Condition" value={condition} onChange={setCondition} layout="fill">
                <SegmentedControlItem value="new" label={CONDITION.new} />
                <SegmentedControlItem value="gently_used" label={CONDITION.gently_used} />
              </SegmentedControl>
              <p className="pd__hint">Washed, no tears or stains. Homes can turn away what they can't use.</p>
            </section>

            <section className="pd__sec pd__grid" aria-labelledby="pd-you">
              <h3 id="pd-you" className="pd__h pd__span">You</h3>
              <TextInput label="Your name" value={name} onChange={setName} autoComplete="name" autoCapitalize="words"
                status={tried && errs.name ? { type: 'error', message: errs.name } : undefined} width="100%" />
              <TextInput label="Your phone" type="tel" inputMode="tel" autoComplete="tel-national" value={phone} onChange={(v) => setPhone(v.replace(/^\s*\+\s*91[\s-]*/, ''))}
                placeholder="98450 12345" startIcon={<span className="pd__prefix" aria-hidden="true">+91</span>}
                description="Only the home sees it, to reach you about this drop-off."
                status={tried && errs.phone ? { type: 'error', message: errs.phone } : undefined} width="100%" />
            </section>

            <section className="pd__sec" aria-labelledby="pd-hand">
              <h3 id="pd-hand" className="pd__h">Handover</h3>
              <SegmentedControl label="Handover" value={handover} onChange={setHandover} layout="fill">
                <SegmentedControlItem value="dropoff" label="I'll drop off" />
                <SegmentedControlItem value="pickup" label="Ask for pickup" />
              </SegmentedControl>
              {handover === 'pickup' ? (
                <div className="pd__pickup">
                  <TextInput label="Pickup address" value={address} onChange={setAddress} autoComplete="street-address"
                    placeholder="House, street, locality" width="100%"
                    description="The home calls you to arrange it. Not every home can collect, so keep drop-off in mind."
                    status={tried && errs.address ? { type: 'error', message: errs.address } : undefined} />
                </div>
              ) : (
                <p className="pd__hint">
                  {home?.address ? `${home.address}, ${home.locality || ''}${home.city ? `, ${home.city}` : ''}` : `${homeName}${home?.locality ? `, ${home.locality}` : ''}`}
                </p>
              )}
            </section>

            <section className="pd__sec" aria-labelledby="pd-slot">
              <h3 id="pd-slot" className="pd__h">{handover === 'pickup' ? 'Pickup slot' : 'Drop-off slot'}</h3>
              <p className="pd__hint">{homeName} takes clothes {hoursLabel(hours).replace(/^Every day/, 'every day')}.</p>
              {days.length ? (
                <>
                  <fieldset className="pd__chips pd__days">
                    <legend className="pd__sr">Day</legend>
                    {days.map((d) => (
                      <label key={d.id} className="pd__chip">
                        <input type="radio" name="pd-day" value={d.id} checked={day?.id === d.id} onChange={() => { setDayId(d.id); setSlotId(null); }} />
                        <span className="pd__chip-main">{d.label}</span>
                        <span className="pd__chip-sub">{d.sub}</span>
                      </label>
                    ))}
                  </fieldset>
                  <fieldset className="pd__chips pd__times">
                    <legend className="pd__sr">Time</legend>
                    {day?.windows.map((w) => (
                      <label key={w.id} className="pd__chip pd__chip--time">
                        <input type="radio" name="pd-time" value={w.id} checked={slotId === w.id} onChange={() => setSlotId(w.id)} />
                        <span className="pd__chip-main">{w.label}</span>
                      </label>
                    ))}
                  </fieldset>
                  {tried && errs.slot ? <p className="pd__err" role="alert">{errs.slot}</p> : null}
                </>
              ) : (
                <p className="pd__err">This home has no drop-off hours in the next 7 days. Pick another home.</p>
              )}
            </section>
          </div>
          <div className="pd__foot">
            <Button label="Cancel" variant="ghost" onClick={close} />
            {max <= 0
              ? <Button label="Close" variant="primary" onClick={() => onClose?.()} />
              : <Button label={ctaLabel} variant="primary" onClick={submit} isLoading={busy} />}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Success({ done, home, homeName, hours, onDone }) {
  const p = done.pledge;
  const pickup = p.handover === 'pickup';
  const where = home?.address ? `${home.address}, ${home.locality || ''}${home.city ? `, ${home.city}` : ''}` : `${homeName}${home?.locality ? `, ${home.locality}` : ''}`;
  return (
    <div className="pd pd--done">
      <DialogHeader title="Pledged. Thank you." subtitle={`${homeName}${home?.type ? `, ${RECEIVER_TYPE[home.type] || ''}`.replace(/, $/, '') : ''}`} onOpenChange={(o) => { if (!o) onDone(); }} />
      <div className="pd__body">
        <div className="pd__code-block">
          <span className="pd__code-label">Your pledge code</span>
          <motion.span className="pd__code" initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5, ease: EASE }}>
            {p.code}
          </motion.span>
          <p className="pd__code-help">Show this code at the home. They enter it to confirm your clothes arrived.</p>
        </div>
        <dl className="pd__facts">
          <div><dt>What</dt><dd>{piecesLabel(p)}, {(CONDITION[p.condition] || '').toLowerCase()}</dd></div>
          <div><dt>{pickup ? 'Pickup slot' : 'Drop-off slot'}</dt><dd>{slotText(p.slotStart, p.slotEnd)}</dd></div>
          {pickup ? (
            <div><dt>Pickup</dt><dd>{homeName} will call you to arrange it. If they can't collect, you can still drop off.</dd></div>
          ) : (
            <div><dt>Where</dt><dd>{where}</dd></div>
          )}
          <div><dt>Hours</dt><dd>{hoursLabel(hours)}</dd></div>
        </dl>
        <p className="pd__hint">Saved on this phone in My pledges. If nobody delivers, the pledge ends 24 hours after the slot and the pieces go back on the board.</p>
      </div>
      <div className="pd__foot">
        <Button label="See my pledge" href={pledgeHref(p)} onClick={onDone} />
        <Button label="Done" variant="primary" onClick={onDone} />
      </div>
    </div>
  );
}
