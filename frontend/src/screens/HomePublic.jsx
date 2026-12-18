import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Banner } from '@astryxdesign/core/Banner';
import { api } from '../lib/api';
import { RECEIVER_TYPE, itemLabel } from '../lib/labels';
import { usePolling } from '../lib/usePolling';
import NeedRow from '../components/NeedRow';
import PledgeDialog from '../components/PledgeDialog';
import Directions from '../components/Directions';
import { Count, Reveal, Stagger, StaggerItem } from '../components/motion';
import './HomePublic.css';

function sentence(m = '') {
  const t = String(m).trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
}

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_NAME = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

/** "16:00" -> "4 pm", "10:30" -> "10:30 am" */
function time12(hhmm = '') {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h)) return hhmm;
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 || 12;
  return m ? `${hour}:${String(m).padStart(2, '0')} ${suffix}` : `${hour} ${suffix}`;
}

function HoursTable({ hours }) {
  if (!hours) return null;
  const open = new Set(hours.days || []);
  return (
    <table className="hours">
      <caption>Drop-off hours</caption>
      <tbody>
        {WEEK.map((d) => (
          <tr key={d} className={open.has(d) ? '' : 'hours__closed'}>
            <th scope="row">{DAY_NAME[d]}</th>
            <td>{open.has(d) ? `${time12(hours.from)} to ${time12(hours.to)}` : 'Closed'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ShareLink() {
  const [state, setState] = useState('idle');
  const url = typeof window !== 'undefined' ? window.location.href : '';
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(url);
      setState('copied');
    } catch {
      setState('refused');
    }
  }
  return (
    <div className="share">
      <Button label="Share this list: copy link" size="lg" onClick={copy} />
      <span className="share__status" role="status">
        {state === 'copied' ? 'Link copied. Paste it in a WhatsApp group or a message.' : null}
      </span>
      {state === 'refused' ? (
        <label className="share__fallback">
          <span>Your browser didn't let us copy. Select the link and copy it:</span>
          <input readOnly value={url} onFocus={(e) => e.target.select()} />
        </label>
      ) : null}
    </div>
  );
}

function Legend() {
  return (
    <p className="legend">
      <span><i className="legend__swatch legend__swatch--received" aria-hidden="true" />Green: received by the home</span>
      <span><i className="legend__swatch legend__swatch--pledged" aria-hidden="true" />Amber: pledged, on the way</span>
      <span><i className="legend__swatch legend__swatch--needed" aria-hidden="true" />Sand: still needed</span>
    </p>
  );
}

function HomeSkeleton() {
  return (
    <div className="homepage" aria-busy="true" aria-label="Loading this home">
      <div className="home-hero">
        <Skeleton width="70%" height={64} radius="none" />
        <div style={{ height: 12 }} />
        <Skeleton width="40%" height={18} radius="none" />
      </div>
      <div className="ledger">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="ledger__row">
            <div><Skeleton width="55%" height={18} radius="none" index={i} /><div style={{ height: 8 }} /><Skeleton width="30%" height={14} radius="none" index={i} /></div>
            <Skeleton width={56} height={44} radius="none" index={i} />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function HomePublic({ receiverId }) {
  const [pledge, setPledge] = useState(null);
  const { data, error, reload } = usePolling(() => api.receiver(receiverId), [receiverId], 10000);
  const home = data && data.receiverId === receiverId ? data : null;

  if (!home && error) {
    if (error.status === 404) {
      return (
        <div className="homepage homepage--state">
          <EmptyState headingLevel={1} title="We couldn't find this home"
                      description="The link may be old, or the home may have left Garmahat. Other homes still need warm clothes."
                      actions={<Button label="See what homes need" variant="primary" href="#/needs" />} />
        </div>
      );
    }
    return (
      <div className="homepage homepage--state">
        <Banner status="error" title="We couldn't load this home's list."
                description={`${sentence(error.message)} The page tries again every 10 seconds, or you can try now.`}
                endContent={<Button label="Try again" onClick={reload} />} />
      </div>
    );
  }
  if (!home) return <HomeSkeleton />;

  const needs = home.needs || [];
  const open = needs.filter((n) => n.status === 'open' && n.remaining > 0)
    .sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.urgency] ?? 3) - ({ high: 0, medium: 1, low: 2 }[b.urgency] ?? 3) || b.createdAt - a.createdAt);
  const received = needs.reduce((s, n) => s + (n.received || 0), 0);
  const onTheWay = needs.reduce((s, n) => s + (n.pledged || 0), 0);
  const still = open.reduce((s, n) => s + n.remaining, 0);

  return (
    <div className="homepage">
      <header className="home-hero">
        <h1>{home.name}</h1>
        <p className="home-hero__where">{RECEIVER_TYPE[home.type] || 'Home'} in {home.locality}, {home.city}</p>
        {home.about ? <p className="home-hero__about">{home.about}</p> : null}
        <p className={home.verified ? 'home-hero__trust home-hero__trust--yes' : 'home-hero__trust'}>
          {home.verified
            ? `Verified by Garmahat.${home.darpanId ? ` NGO Darpan ID ${home.darpanId}.` : ''}`
            : `Not verified yet.${home.darpanId ? ` NGO Darpan ID ${home.darpanId}, not yet checked.` : ''}`}
        </p>
        {home.isSample ? <p className="home-hero__sample">Sample home, made up for the demo.</p> : null}
      </header>

      <div className="home-grid">
        <section className="home-needs" aria-labelledby="needs-h">
          <div className="home-needs__head">
            <h2 id="needs-h">What it still needs</h2>
            <ShareLink />
          </div>

          <dl className="tally">
            <div><dt>Still needed</dt><dd><Count value={still} /></dd></div>
            <div><dt>Pledged, on the way</dt><dd><Count value={onTheWay} /></dd></div>
            <div><dt>Received so far</dt><dd><Count value={received} /></dd></div>
          </dl>
          <p className="tally__note">Pieces, counted from this home's list. A pledge counts as received only after the home enters the donor's code at handover.</p>

          {open.length ? (
            <>
              <Legend />
              <Stagger className="ledger home-ledger">
                {open.map((n) => (
                  <StaggerItem key={n.needId}>
                    <NeedRow need={n} live action={(
                      <Button label={`Pledge ${itemLabel(n).toLowerCase()}`} variant="primary" size="lg" onClick={() => setPledge(n)}>Pledge</Button>
                    )} />
                  </StaggerItem>
                ))}
              </Stagger>
            </>
          ) : (
            <EmptyState title="Everything on this list is pledged for now"
                        description="When the home adds a new need, it shows up here. Other homes nearby may still need what you have."
                        actions={<Button label="See what other homes need" href={`#/needs?city=${encodeURIComponent(home.city)}`} />} />
          )}
        </section>

        <Reveal as="aside" className="home-side" aria-label="Drop-off details">
          <HoursTable hours={home.dropoffHours} />
          <p className="home-side__address">{home.address}</p>
          <Directions home={home} />
          <p className="home-side__note">Bring your pledge code. The home enters it when you hand the clothes over, and your receipt turns to Delivered.</p>
        </Reveal>
      </div>

      {error ? <p className="homepage__stale" role="status">Couldn't refresh just now. Counts may be a few seconds old.</p> : null}

      {pledge ? (
        <PledgeDialog open need={pledge} receiver={home} initialQty={1} condition="gently_used"
                      onClose={() => setPledge(null)} onPledged={() => reload()} />
      ) : null}
    </div>
  );
}
