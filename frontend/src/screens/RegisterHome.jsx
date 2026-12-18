import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Selector } from '@astryxdesign/core/Selector';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { api } from '../lib/api';
import { RECEIVER_TYPE } from '../lib/labels';
import { setHomeSession } from '../lib/session';
import { go } from '../lib/router';
import './RegisterHome.css';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_NAME = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
const OTHER = '__other__';

const TYPE_HELP = {
  night_shelter: 'Beds for people who have nowhere to sleep, often open from the evening.',
  orphanage: 'A home for children in care, also called an orphanage or child care institution.',
  old_age_home: 'A home that looks after elderly people.',
  ngo: 'A group that collects warm clothes and hands them to people who need them.',
};

// Half-hour steps, 05:00 to 23:30, shown as "10 am", "6:30 pm".
const TIMES = Array.from({ length: 38 }, (_, i) => {
  const mins = 300 + i * 30;
  const hh = String(Math.floor(mins / 60)).padStart(2, '0');
  const mm = String(mins % 60).padStart(2, '0');
  return `${hh}:${mm}`;
});
export function timeLabel(t) {
  const [h, m] = t.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}
const TIME_OPTIONS = TIMES.map((t) => ({ value: t, label: timeLabel(t) }));

export function normalisePhone(v) {
  const digits = (v || '').replace(/[^\d+]/g, '');
  const bare = digits.replace(/^\+?91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  return /^\d{10}$/.test(bare) ? bare : null;
}
export function normaliseDarpan(v) {
  if (!v || !v.trim()) return '';
  const norm = v.trim().toUpperCase().replace(/\s*[/\\-]\s*/g, '/').replace(/\s+/g, '');
  return /^[A-Z]{2}\/\d{4}\/\d{7}$/.test(norm) ? norm : null;
}

const EMPTY = {
  name: '', type: '', about: '', capacity: '',
  city: '', locality: '', otherLocality: '', address: '',
  days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], from: '10:00', to: '18:00',
  phone: '', darpanId: '',
};

function validate(f, place) {
  const e = {};
  if (!f.name.trim()) e.name = "Enter your home's name, as donors will see it.";
  else if (f.name.trim().length > 80) e.name = 'Keep the name under 80 characters.';
  if (!f.type) e.type = 'Pick the kind of home you run.';
  if (f.capacity && !/^\d{1,4}$/.test(f.capacity.trim())) e.capacity = 'Enter a number of people, like 60, or leave it empty.';
  if (aboutText(f).length > 300) e.about = 'Keep this under 300 characters, including the number of people.';
  if (!f.city) e.city = 'Pick your city.';
  else if (!f.locality) e.locality = 'Pick your locality, or choose "Somewhere else".';
  else if (f.locality === OTHER && !f.otherLocality.trim()) e.locality = 'Type the name of your locality.';
  if (!f.address.trim()) e.address = 'Enter the street or landmark, so donors can find the gate.';
  else if (f.address.trim().length > 200) e.address = 'Keep the address under 200 characters.';
  if (f.locality === OTHER && f.otherLocality.trim() && place.state === 'missing') e.locality = "We couldn't find that place. Pick the nearest locality from the list.";
  if (!f.days.length) e.days = 'Open at least one day, or donors have no time to drop off.';
  if (!(f.from < f.to)) e.hours = 'The closing time must be after the opening time.';
  if (!normalisePhone(f.phone)) e.phone = 'Enter a 10 digit mobile or landline number, like 98450 12345.';
  if (normaliseDarpan(f.darpanId) === null) e.darpanId = 'Enter the NGO Darpan ID like KA/2019/0123456, or leave it empty.';
  return e;
}

function aboutText(f) {
  const about = f.about.trim();
  const cap = f.capacity.trim();
  if (!cap || !/^\d{1,4}$/.test(cap)) return about;
  return `Room for ${Number(cap)} people.${about ? ` ${about}` : ''}`;
}

const FIELD_ORDER = ['name', 'type', 'capacity', 'about', 'city', 'locality', 'address', 'days', 'hours', 'phone', 'darpanId'];
const FIELD_NAME = {
  name: 'Name', type: 'Kind of home', capacity: 'Number of people', about: 'About', city: 'City', locality: 'Locality',
  address: 'Address', days: 'Drop-off days', hours: 'Drop-off hours', phone: 'Phone', darpanId: 'NGO Darpan ID',
};

export default function RegisterHome() {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState(null);
  const [f, setF] = useState(EMPTY);
  const [touched, setTouched] = useState({});
  const [tried, setTried] = useState(false);
  const [place, setPlace] = useState({ state: 'idle' });
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState(null);
  const [done, setDone] = useState(null);
  const formRef = useRef(null);

  const loadMeta = () => {
    setMetaError(null);
    api.meta().then(setMeta).catch((err) => setMetaError(err.message));
  };
  useEffect(loadMeta, []);

  const set = (k) => (v) => setF((prev) => ({ ...prev, [k]: v }));
  const touch = (k) => () => setTouched((t) => ({ ...t, [k]: true }));

  const localities = useMemo(() => (meta && f.city ? meta.cities[f.city] || [] : []), [meta, f.city]);

  // Geocode check: where will donors see this home on the map?
  const placeQuery = f.locality === OTHER
    ? (f.otherLocality.trim() ? `${f.address.trim() ? `${f.address.trim()}, ` : ''}${f.otherLocality.trim()}` : '')
    : f.locality;
  useEffect(() => {
    if (!f.city || !placeQuery) { setPlace({ state: 'idle' }); return undefined; }
    let live = true;
    setPlace({ state: 'checking' });
    const t = setTimeout(() => {
      api.geocode(placeQuery, f.city)
        .then((hit) => { if (live) setPlace({ state: 'found', ...hit }); })
        .catch((err) => { if (live) setPlace(err.status === 404 ? { state: 'missing' } : { state: 'error', message: err.message }); });
    }, f.locality === OTHER ? 600 : 150);
    return () => { live = false; clearTimeout(t); };
  }, [f.city, placeQuery, f.locality]);

  const errors = validate(f, place);
  const show = (k) => (tried || touched[k]) && errors[k];
  const status = (k) => (show(k) ? { type: 'error', message: errors[k] } : undefined);
  const errorList = FIELD_ORDER.filter((k) => errors[k]);

  const toggleDay = (d) => setF((prev) => ({
    ...prev,
    days: prev.days.includes(d) ? prev.days.filter((x) => x !== d) : DAYS.filter((x) => x === d || prev.days.includes(x)),
  }));

  async function submit(e) {
    e?.preventDefault?.();
    setTried(true);
    setServerError(null);
    if (errorList.length) {
      requestAnimationFrame(() => formRef.current?.querySelector('[data-section-error="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return;
    }
    const body = {
      name: f.name.trim(),
      type: f.type,
      city: f.city,
      locality: f.locality === OTHER ? f.otherLocality.trim() : f.locality,
      address: f.address.trim(),
      phone: normalisePhone(f.phone),
      dropoffHours: { days: f.days, from: f.from, to: f.to },
    };
    const about = aboutText(f);
    if (about) body.about = about;
    const darpan = normaliseDarpan(f.darpanId);
    if (darpan) body.darpanId = darpan;
    if (place.state === 'found') { body.lat = place.lat; body.lng = place.lng; }
    setBusy(true);
    try {
      const res = await api.registerHome(body);
      try { setHomeSession(res.receiver.receiverId, res.homeKey, res.receiver.name); } catch { /* storage off: the key on screen still works */ }
      setDone(res);
      window.scrollTo?.(0, 0);
    } catch (err) {
      setServerError(err.status === 0 ? err.message : `${err.message} Fix it and press Register again.`);
    } finally {
      setBusy(false);
    }
  }

  if (done) return <KeyReveal receiver={done.receiver} homeKey={done.homeKey} />;

  const sectionErr = (...keys) => (tried && keys.some((k) => errors[k]) ? 'true' : undefined);

  return (
    <div className="reg">
      <header className="page-head reg__head">
        <h1>Register your home</h1>
        <p>For night shelters, children's homes, old age homes and NGOs. Post exactly what you need, and donors near you bring only that.</p>
        <p className="reg__signin">Already registered? <a className="link" href="#/sign-in">Sign in with your home key</a>.</p>
      </header>

      {metaError && (
        <Banner status="error" title="We couldn't load the list of cities." description={`${metaError} Reload the page to try again.`}
          endContent={<Button label="Try again" size="sm" onClick={loadMeta} />} />
      )}

      <form ref={formRef} className="reg__form" onSubmit={submit} noValidate
        onBlur={(e) => { const k = e.target?.name; if (k && k in EMPTY) touch(k)(); }}>
        <Section n="1" title="About the home" error={sectionErr('name', 'type', 'capacity', 'about')}>
          <TextInput label="Name of the home" htmlName="name" value={f.name} onChange={set('name')} isRequired autoComplete="organization" status={status('name')} placeholder="e.g. Sneha Night Shelter" />
          <RadioList label="What kind of home is it?" value={f.type} onChange={(v) => { set('type')(v); touch('type')(); }} isRequired status={status('type')}>
            {Object.keys(RECEIVER_TYPE).map((t) => (
              <RadioListItem key={t} value={t} label={RECEIVER_TYPE[t]} description={TYPE_HELP[t]} />
            ))}
          </RadioList>
          <TextInput label="How many people live or sleep here?" htmlName="capacity" value={f.capacity} onChange={set('capacity')} isOptional inputMode="numeric"
            description="Helps donors see the scale. Leave empty if it changes a lot." status={status('capacity')} controlClassName="reg__short" />
          <TextArea label="A few words about the home" htmlName="about" value={f.about} onChange={set('about')} isOptional rows={3} maxLength={300}
            description={f.type === 'orphanage'
              ? "Who you look after, in a line or two. Mention your registration as a child care institution under the Juvenile Justice Act, if you have it."
              : 'Who you look after, in a line or two. Donors read this before they pledge.'}
            status={status('about')} placeholder="e.g. Beds for men and women through the winter, most of them daily-wage workers." />
        </Section>

        <Section n="2" title="Where" error={sectionErr('city', 'locality', 'address')}>
          {!meta && !metaError ? (
            <div className="reg__skel" aria-busy="true" aria-label="Loading cities"><Skeleton height={44} /><Skeleton height={44} /></div>
          ) : (
            <div className="reg__pair">
              <Selector label="City" value={f.city || undefined} placeholder="Pick a city" isRequired
                options={Object.keys(meta?.cities || {}).map((c) => ({ value: c, label: c }))}
                description="Garmahat is open in these cities for now."
                onChange={(v) => { setF((p) => ({ ...p, city: v, locality: '', otherLocality: '' })); touch('city')(); }} status={status('city')} />
              <Selector label="Locality" value={f.locality || undefined} placeholder={f.city ? 'Pick a locality' : 'Pick a city first'} isRequired hasSearch
                isDisabled={!f.city} disabledMessage="Pick a city first"
                options={[...localities.map((l) => ({ value: l, label: l })), { type: 'divider' }, { value: OTHER, label: 'Somewhere else' }]}
                onChange={(v) => { set('locality')(v); touch('locality')(); }} status={f.locality === OTHER ? undefined : status('locality')} />
            </div>
          )}
          {f.locality === OTHER && (
            <TextInput label="Name of your locality" htmlName="locality" value={f.otherLocality} onChange={set('otherLocality')} isRequired status={status('locality')}
              placeholder="e.g. Vijayanagar 2nd Stage" />
          )}
          <TextInput label="Street and landmark" htmlName="address" value={f.address} onChange={set('address')} isRequired autoComplete="street-address"
            description="Shown to donors who pledge, so they find the right gate." status={status('address')}
            placeholder="e.g. Behind the bus stand, Main Road" />
          <PlaceCheck place={place} city={f.city} />
        </Section>

        <Section n="3" title="Drop-off hours" error={sectionErr('days', 'hours')}>
          <fieldset className="reg__days" aria-describedby={show('days') ? 'days-err' : undefined}>
            <legend>Days someone can take clothes at the gate</legend>
            <ul className="days">
              {DAYS.map((d) => {
                const open = f.days.includes(d);
                return (
                  <li key={d}>
                    <button type="button" className="day" aria-pressed={open} onClick={() => { toggleDay(d); touch('days')(); }}
                      aria-label={`${DAY_NAME[d]}: ${open ? 'open' : 'closed'}`}>
                      <span className="day__name">{d}</span>
                      <span className="day__state">{open ? 'Open' : 'Closed'}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {show('days') && <p className="reg__err" id="days-err" role="alert">{errors.days}</p>}
          </fieldset>
          <div className="reg__pair reg__pair--narrow">
            <Selector label="From" value={f.from} options={TIME_OPTIONS} onChange={(v) => { set('from')(v); touch('hours')(); }} />
            <Selector label="To" value={f.to} options={TIME_OPTIONS} onChange={(v) => { set('to')(v); touch('hours')(); }} status={status('hours')} />
          </div>
          <p className="reg__note">Donors pick a drop-off slot inside these hours. You can change them later.</p>
        </Section>

        <Section n="4" title="Contact" error={sectionErr('phone')}>
          <TextInput label="Phone number" htmlName="phone" type="tel" inputMode="tel" autoComplete="tel" value={f.phone} onChange={set('phone')} isRequired
            description="Only shown to a donor after they pledge, so they can call if they can't find you." status={status('phone')}
            placeholder="e.g. 98450 12345" controlClassName="reg__short" />
        </Section>

        <Section n="5" title="Trust" error={sectionErr('darpanId')}>
          <TextInput label="NGO Darpan ID" htmlName="darpanId" value={f.darpanId} onChange={set('darpanId')} isOptional autoCapitalize="characters"
            description="The unique ID NITI Aayog gives registered NGOs on the NGO Darpan portal, like KA/2019/0123456."
            status={status('darpanId')} placeholder="e.g. KA/2019/0123456" controlClassName="reg__short" />
          <p className="reg__note">An admin checks the ID on NGO Darpan before your home shows as verified. Until then donors see your home without the verified mark. You can still post needs and receive clothes.</p>
        </Section>

        <div className="reg__submit" data-section-error={tried && errorList.length ? 'true' : undefined}>
          {tried && errorList.length > 0 && (
            <p className="reg__err" role="alert">
              Fix {errorList.length === 1 ? 'one thing' : `${errorList.length} things`} before you register: {errorList.map((k) => FIELD_NAME[k]).join(', ')}.
            </p>
          )}
          {serverError && <Banner status="error" title="Your home wasn't registered." description={serverError} />}
          <Button type="submit" variant="primary" size="lg" label="Register this home" isLoading={busy} />
          <p className="reg__note">Next you get a home key. It's the only way to sign in, so keep it somewhere safe.</p>
        </div>
      </form>
    </div>
  );
}

function Section({ n, title, error, children }) {
  // Animate on mount, not on scroll: a jump to an error must never land on a section that is still hidden.
  return (
    <motion.section className="reg__section" data-section-error={error} aria-labelledby={`reg-s${n}`}
      initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1], delay: 0.05 * Number(n) }}>
      <div className="reg__label">
        <span className="figure reg__n" aria-hidden="true">{n}</span>
        <h2 id={`reg-s${n}`}>{title}</h2>
      </div>
      <div className="reg__fields">{children}</div>
    </motion.section>
  );
}

function PlaceCheck({ place, city }) {
  if (!city || place.state === 'idle') return null;
  let text;
  if (place.state === 'checking') text = 'Finding you on the map…';
  else if (place.state === 'found') text = <>We'll place you near <strong>{place.label}</strong>.</>;
  else if (place.state === 'missing') text = "We couldn't find that place. Pick the nearest locality from the list instead.";
  else text = `We couldn't check the map just now (${place.message}). You can still register.`;
  return <p className={`place place--${place.state}`} role="status" aria-live="polite">{text}</p>;
}

function KeyReveal({ receiver, homeKey }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const keyRef = useRef(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(homeKey);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      // Clipboard blocked (embedded page, old browser): select the key so a long-press or Ctrl+C copies it.
      const sel = window.getSelection?.();
      if (sel && keyRef.current) {
        const range = document.createRange();
        range.selectNodeContents(keyRef.current);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      setCopyFailed(true);
    }
  }

  function toDashboard() {
    try { setHomeSession(receiver.receiverId, homeKey, receiver.name); } catch { /* storage off */ }
    go('/dashboard');
  }

  return (
    <div className="keyreveal">
      <section className="bleed block-indigo keyreveal__block" aria-labelledby="key-title">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}>
          <h1 id="key-title">{receiver.name} is on Garmahat</h1>
          <p className="keyreveal__lede">This is your home key. Your home ID is <span className="num">{receiver.receiverId}</span>.</p>
        </motion.div>
        <motion.p className="keyreveal__key" ref={keyRef} aria-label="Your home key"
          initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.6, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}>
          {homeKey}
        </motion.p>
        <motion.div className="keyreveal__actions" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4, delay: 0.4 }}>
          <button type="button" className="keyreveal__copy" onClick={copy}>{copied ? 'Copied' : 'Copy key'}</button>
          <span className="keyreveal__copied" role="status" aria-live="polite">
            {copied ? 'The key is on your clipboard. Paste it somewhere safe now.' : copyFailed ? "Your browser didn't let us copy. The key is selected: copy it, or write it down." : ''}
          </span>
        </motion.div>
      </section>

      <div className="keyreveal__body">
        <p className="keyreveal__warn" role="note">
          <strong>Save this key.</strong> It's the only way to sign in and confirm handovers. We can't show it again.
        </p>
        <ol className="keyreveal__steps">
          <li>Copy the key into your phone's notes or a password manager, or write it in the home's register.</li>
          <li>Share it only with staff who take clothes at the gate. Anyone with the key can confirm handovers.</li>
          <li>This browser stays signed in, so you can post your first needs now.</li>
        </ol>
        <Button variant="primary" size="lg" label="Go to your dashboard" onClick={toDashboard} />
      </div>
    </div>
  );
}
