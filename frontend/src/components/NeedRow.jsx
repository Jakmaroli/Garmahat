import { itemLabel, URGENCY } from '../lib/labels';
import { Count, Grow } from './motion';

/** The fill bar: received (green), pledged (amber), still needed (sand). */
export function FillBar({ needed, pledged, received }) {
  const pct = (n) => `${Math.min(100, (n / Math.max(needed, 1)) * 100)}%`;
  return (
    <div className="fill" role="img" aria-label={`${received} received, ${pledged} on the way, of ${needed}`}>
      <Grow className="fill__received" pct={parseFloat(pct(received))} />
      <Grow className="fill__pledged" pct={parseFloat(pct(pledged))} />
    </div>
  );
}

/** One ruled ledger row: what the home needs, and how many are still needed, set as a figure. */
export default function NeedRow({ need, meta, action }) {
  const done = need.remaining <= 0;
  return (
    <div className="ledger__row" data-need-id={need.needId}>
      <div>
        <div className="ledger__what">{itemLabel(need)}</div>
        <div className="ledger__meta">
          {meta}
          {meta ? ', ' : ''}
          <span className={need.urgency === 'high' ? 'tag tag--urgent' : 'tag'}>{URGENCY[need.urgency] || ''}</span>
          {need.note ? <span>. {need.note}</span> : null}
        </div>
      </div>
      <div className="ledger__count">
        <Count value={need.remaining} aria-label={`${need.remaining} still needed`} />
        <small>{done ? 'all pledged' : `still needed of ${need.needed}`}</small>
      </div>
      <div className="ledger__bar"><FillBar needed={need.needed} pledged={need.pledged} received={need.received} /></div>
      {action ? <div className="ledger__action">{action}</div> : null}
    </div>
  );
}
