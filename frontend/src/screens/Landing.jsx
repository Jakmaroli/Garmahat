import { Button } from '@astryxdesign/core/Button';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import Tonight from '../components/Tonight';
import HeroScene from '../components/3d/HeroScene';
import { api } from '../lib/api';
import { itemLabel } from '../lib/labels';
import { usePolling } from '../lib/usePolling';
import { Count, Reveal, Stagger, StaggerItem } from '../components/motion';
import './Landing.css';

/** "Mysuru and Bengaluru" / "Mysuru, Hubballi and Bengaluru" */
function joinCities(names) {
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The most urgent open needs, one per home where possible, so the strip shows several homes. */
function pickUrgent(needs, n = 4) {
  const open = (needs || []).filter((x) => x.remaining > 0);
  const seen = new Set();
  const out = [];
  for (const x of open) {
    if (out.length >= n) break;
    if (seen.has(x.receiverId)) continue;
    seen.add(x.receiverId);
    out.push(x);
  }
  for (const x of open) {
    if (out.length >= n) break;
    if (!out.includes(x)) out.push(x);
  }
  return out;
}

/** The top open need, shaped for the 3D hero card so the scene mirrors real data. */
function heroSample(needs) {
  const top = pickUrgent(needs, 1)[0];
  if (!top) return null;
  return { what: itemLabel(top), remaining: top.remaining };
}

function HeroFigure({ stats }) {
  if (stats.loading && !stats.data) {
    return (
      <div className="hero__stat" aria-busy="true">
        <span className="landing-sr">Loading the live count</span>
        <div className="hero__skel"><Skeleton width="62%" height="100%" radius="none" /></div>
        <div className="hero__skel hero__skel--line"><Skeleton width="80%" height="100%" radius="none" /></div>
      </div>
    );
  }
  if (stats.error && !stats.data) {
    return (
      <div className="hero__stat hero__stat--msg" role="alert">
        <p className="hero__msg">We couldn't load the live count of what homes still need. Check your connection and try again.</p>
        <div><Button label="Try again" variant="secondary" size="sm" onClick={stats.reload} /></div>
      </div>
    );
  }
  const s = stats.data;
  const still = s.stillNeeded ?? s.piecesStillNeeded ?? 0;
  const cities = Object.keys(s.cities || {}).filter((c) => (s.cities[c].homes || 0) > 0);
  const where = cities.length ? ` in ${joinCities(cities)}` : '';
  if (!s.homes) {
    return (
      <div className="hero__stat hero__stat--msg">
        <p className="hero__msg">No home has posted a need yet. If you run a night shelter, children's home or old age home, you can be the first.</p>
        <a className="lk" href="#/register">Post what your home needs</a>
      </div>
    );
  }
  if (still <= 0) {
    return (
      <div className="hero__stat hero__stat--msg">
        <p className="hero__msg">Every piece homes{where} asked for has been pledged. Homes post new needs every week, so check back soon.</p>
      </div>
    );
  }
  return (
    <p className="hero__stat">
      <Count countUp value={still} className="figure hero__figure" duration={0.7} aria-hidden="true" />
      <span className="landing-sr">{still.toLocaleString('en-IN')}</span>
      <span className="hero__caption">
        pieces of warm clothing still needed by {s.homes} {s.homes === 1 ? 'home' : 'homes'}{where}.
      </span>
    </p>
  );
}

function UrgentStrip({ needs }) {
  if (needs.loading && !needs.data) {
    return (
      <div className="strip" aria-busy="true">
        <span className="landing-sr">Loading the most urgent needs</span>
        {[0, 1, 2].map((i) => (
          <div className="strip__row strip__row--skel" key={i}><Skeleton width="100%" height={40} radius="none" index={i} /></div>
        ))}
      </div>
    );
  }
  if (needs.error && !needs.data) {
    return (
      <div className="strip strip--msg" role="alert">
        <p>We couldn't load what homes need right now.</p>
        <Button label="Try again" variant="secondary" size="sm" onClick={needs.reload} />
      </div>
    );
  }
  const rows = pickUrgent(needs.data);
  if (!rows.length) {
    return (
      <div className="strip strip--msg">
        <p>No home has an open need right now. When one posts, it shows here first.</p>
      </div>
    );
  }
  return (
    <div className="strip">
      <h2 className="strip__title">Most urgent right now</h2>
      <Stagger as="ul" className="strip__list" gap={0.08}>
        {rows.map((n) => (
          <StaggerItem as="li" key={n.needId}>
            <a className="strip__row" href={`#/homes/${n.receiverId}`}>
              <span className="strip__who">
                <span className="strip__home">{n.receiver?.name || 'A home'}{n.receiver?.locality ? `, ${n.receiver.locality}` : ''}</span>{' '}
                <span className="strip__what">{itemLabel(n)}<span className="landing-sr">,</span></span>
              </span>{' '}
              <span className="strip__count">
                <span className="figure" aria-hidden="true">{n.remaining}</span>
                <span className="landing-sr">{n.remaining} still needed</span>
              </span>
            </a>
          </StaggerItem>
        ))}
      </Stagger>
      <a className="lk strip__more" href="#/needs">See everything homes need</a>
    </div>
  );
}

const STEPS = [
  {
    key: 'post',
    text: 'A home posts exactly what it needs, by type and size, and the count stays live.',
    object: (
      <div className="step__object step__object--need" aria-hidden="true">
        <span className="step__need">Men's jackets, size L</span>
        <span className="figure step__fig">12</span>
      </div>
    ),
  },
  {
    key: 'pledge',
    text: 'You pledge what you have and pick a drop-off slot; the count drops at once, and you get a code.',
    object: (
      <div className="step__object" aria-hidden="true">
        <span className="step__code">WM-2412</span>
        <span className="step__bar"><span className="step__bar-pledged" /></span>
      </div>
    ),
  },
  {
    key: 'handover',
    text: 'At handover the home enters your code, and your receipt turns to delivered, confirmed by the home.',
    object: (
      <div className="step__object" aria-hidden="true">
        <span className="step__stamp">Delivered, confirmed by the home</span>
        <span className="step__bar"><span className="step__bar-done" /></span>
      </div>
    ),
  },
];

const CHECKS = [
  ['Homes', 'An admin verifies each home before it gets the verified mark, and its NGO Darpan ID or registration is shown when the home gives one.'],
  ['Delivered', 'The home enters your pledge code at handover, so "delivered" means the home itself confirmed it.'],
  ['Counts', "A count can't go below zero, so two donors can't both take the same last jacket."],
  ['Phone numbers', 'Your phone number is shown only to the home you pledged to.'],
  ['Receipts', 'Your receipt is proof of delivery, not a tax receipt: gifts of clothes get no 80G deduction.'],
  ['This demo', 'The sample homes in this demo are made up.'],
];

const AWS = [
  ['AWS Amplify Hosting', 'Serves this app from a CDN and rebuilds it on every push.'],
  ['Amazon API Gateway', 'The one public door for the API, with throttling so a runaway script can\'t run up costs.'],
  ['AWS Lambda', 'Runs the whole API, plus a scheduled job, and costs almost nothing while idle.'],
  ['Amazon DynamoDB', 'Stores homes, needs and pledges; one transaction takes a pledge so counts never go over.'],
  ['Amazon Location Service', 'Turns a typed locality into a place, so you see the nearest homes that need what you have.'],
  ['Amazon Bedrock', 'Reads a home\'s plain note, or your description of your pile, into exact items and sizes.'],
  ['Amazon S3', 'Keeps the handover photo a home can add as proof, privately, for 90 days.'],
  ['Amazon EventBridge', 'Every 15 minutes, puts pieces from undelivered pledges back on the board.'],
];

export default function Landing() {
  const stats = usePolling(() => api.stats(), [], 15000);
  const needs = usePolling(() => api.needs(), [], 15000);

  return (
    <div className="landing">
      <section className="bleed block-indigo hero" aria-labelledby="hero-title">
        <div className="hero__grid">
          <div className="hero__main">
            <h1 id="hero-title" className="hero__title">Warm clothes, the right size, to the right home.</h1>
            <HeroFigure stats={stats} />
            <Tonight tonight={stats.data?.tonight} tone="dark" />
            <div className="hero__actions">
              <Button label="Donate clothes" variant="primary" size="lg" href="#/donate" />
              <a className="lk" href="#/register">I run a home</a>
            </div>
          </div>
          <div className="hero__side">
            <HeroScene sample={heroSample(needs.data)} />
            <UrgentStrip needs={needs} />
          </div>
        </div>
      </section>

      <Reveal as="section" className="lsec" aria-labelledby="how-title">
        <h2 id="how-title" className="lsec__title">How it works</h2>
        <ol className="steps">
          {STEPS.map((s) => (
            <li className="step" key={s.key}>
              <p className="step__text">{s.text}</p>
              {s.object}
            </li>
          ))}
        </ol>
      </Reveal>

      <Reveal as="section" className="lsec" aria-labelledby="who-title">
        <h2 id="who-title" className="lsec__title">Who it's for</h2>
        <div className="who">
          <div className="who__col">
            <h3>Homes</h3>
            <p>
              Night shelters, children's homes, old age homes and NGOs in India. List exactly what you need and get only that: no sacks of wrong sizes to sort and throw away.
            </p>
            <a className="lk" href="#/register">Register your home</a>
          </div>
          <div className="who__col">
            <h3>Donors</h3>
            <p>
              Anyone with a jacket, sweater or blanket at home. Say what you have, see the nearest homes that need
              exactly that, and get a receipt the home confirms.
            </p>
            <a className="lk" href="#/donate">Find a home for your clothes</a>
          </div>
        </div>
      </Reveal>

      <Reveal as="section" className="lsec" aria-labelledby="check-title">
        <h2 id="check-title" className="lsec__title">What we check, and what we don't claim</h2>
        <dl className="checks">
          {CHECKS.map(([t, d]) => (
            <div className="checks__row" key={t}>
              <dt>{t}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </Reveal>

      <section className="bleed block-ink aws" aria-labelledby="aws-title">
        <Reveal className="aws__inner">
          <h2 id="aws-title" className="aws__title">Built on AWS</h2>
          <dl className="aws__list">
            {AWS.map(([t, d]) => (
              <div className="aws__row" key={t}>
                <dt>{t}</dt>
                <dd>{d}</dd>
              </div>
            ))}
          </dl>
        </Reveal>
      </section>
    </div>
  );
}
