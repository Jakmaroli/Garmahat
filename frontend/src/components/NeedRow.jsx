import { useEffect, useRef } from 'react';
import { useAnimate, useReducedMotion } from 'motion/react';
import { itemLabel, URGENCY } from '../lib/labels';
import { Count, Grow } from './motion';
import './NeedRow.css';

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

/**
 * One ruled ledger row: what the home needs, and how many are still needed, set as a figure.
 * Props: need, meta (text before the urgency tag), action (a button), and optional `live`:
 * when true, the figure flashes once (opacity only) whenever `need.remaining` changes after the
 * first render, so a count that moved because someone else pledged is easy to spot.
 */
export default function NeedRow({ need, meta, action, live = false }) {
  const done = need.remaining <= 0;
  const [scope, animate] = useAnimate();
  const reduce = useReducedMotion();
  const prev = useRef(need.remaining);
  useEffect(() => {
    if (prev.current === need.remaining) return;
    prev.current = need.remaining;
    if (!live || reduce || !scope.current) return;
    animate(scope.current, { opacity: [1, 0.25, 1, 0.25, 1] }, { duration: 0.7, ease: 'easeInOut' });
  }, [need.remaining, live, reduce, animate, scope]);
  return (
    <div className={action ? 'ledger__row ledger__row--action' : 'ledger__row'} data-need-id={need.needId}>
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
        <span ref={scope} className="ledger__figure">
          <Count value={need.remaining} aria-label={`${need.remaining} still needed`} />
        </span>
        <small>{done ? 'all pledged' : `still needed of ${need.needed}`}</small>
      </div>
      <div className="ledger__bar"><FillBar needed={need.needed} pledged={need.pledged} received={need.received} /></div>
      {action ? <div className="ledger__action">{action}</div> : null}
    </div>
  );
}
