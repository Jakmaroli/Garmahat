import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { Button } from '@astryxdesign/core/Button';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Count } from './motion';
import { FillBar } from './NeedRow';
import { summarise } from './ItemBuilder';
import { RECEIVER_TYPE, URGENCY, itemLabel, km, sizeLabel } from '../lib/labels';

const EASE = [0.16, 1, 0.3, 1];

const SINGULAR = {
  jacket: 'jacket', sweater: 'sweater', hoodie: 'hoodie', thermal: 'thermal set', blanket: 'blanket',
  shawl: 'shawl', monkey_cap: 'monkey cap', gloves: 'pair of gloves', socks: 'pair of socks', muffler: 'muffler',
};
const PLURAL = {
  jacket: 'jackets', sweater: 'sweaters', hoodie: 'hoodies', thermal: 'thermal sets', blanket: 'blankets',
  shawl: 'shawls', monkey_cap: 'monkey caps', gloves: 'pairs of gloves', socks: 'pairs of socks', muffler: 'mufflers',
};
/** "3 jackets" / "1 pair of gloves" */
export function pieces(n, category) {
  return `${n} ${n === 1 ? SINGULAR[category] || category : PLURAL[category] || category}`;
}

/** Exact fits first, then nearest first. */
export function sortMatches(matches) {
  return [...matches].sort((a, b) => (a.fit === b.fit ? 0 : a.fit === 'exact' ? -1 : 1) || a.distanceKm - b.distanceKm);
}

function MatchRow({ m, item, left, index, mine, onPledge }) {
  const { need, receiver } = m;
  const qty = Math.min(left, need.remaining);
  const done = need.remaining <= 0;
  return (
    <motion.li
      layout="position"
      className={`mrow${done ? ' mrow--done' : ''}`}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.42, ease: EASE, delay: Math.min(index, 8) * 0.05 } }}
      exit={{ opacity: 0, transition: { duration: 0.16 } }}
      transition={{ layout: { duration: 0.45, ease: EASE } }}
      data-need-id={need.needId}
    >
      <div className="mrow__main">
        <a className="mrow__home" href={`#/homes/${receiver.receiverId}`}>{receiver.name}</a>
        <div className="mrow__meta">
          {RECEIVER_TYPE[receiver.type] || 'Home'} in {receiver.locality}, {km(m.distanceKm)}
          {receiver.verified ? <span className="mrow__verified">, verified</span> : null}
        </div>
        <div className="mrow__fit">
          {m.fit === 'exact' ? (
            <span className="mrow__exact">Exact fit</span>
          ) : (
            <span className="mrow__close">Close fit: they need {sizeLabel(need.size)}, you have {sizeLabel(item.size)}</span>
          )}
          <span className={need.urgency === 'high' ? 'tag tag--urgent' : 'tag'}>{URGENCY[need.urgency] || ''}</span>
        </div>
        {need.note ? <div className="mrow__note">{need.note}</div> : null}
      </div>
      <div className="mrow__count">
        <Count value={need.remaining} aria-label={`${need.remaining} still needed`} />
        <small>{done ? 'all pledged' : `still needed of ${need.needed}`}</small>
      </div>
      <div className="mrow__bar"><FillBar needed={need.needed} pledged={need.pledged} received={need.received} /></div>
      <div className="mrow__action">
        {mine ? <p className="mrow__mine">You pledged {pieces(mine, need.category)} here. Thank you.</p> : null}
        {!done && qty > 0 ? (
          <Button
            label={`Pledge ${pieces(qty, need.category)}`}
            variant={index === 0 && !mine ? 'primary' : 'secondary'}
            size="lg"
            onClick={() => onPledge(m, qty)}
          />
        ) : null}
      </div>
    </motion.li>
  );
}

/**
 * Per item the donor has: the homes that need it, as ruled ledger rows with the huge
 * still-needed figure. Rows stagger in; when the radius changes they re-order with layout motion.
 */
export default function MatchList({ data, items, radius, onWiden, onPledge, pledgedByItem, minePerNeed }) {
  const groups = data.results.map((g) => {
    const item = items[g.itemIndex] || g.item;
    const sig = `${g.item.category}|${g.item.group}|${g.item.size}`;
    const left = Math.max(0, g.item.qty - (pledgedByItem[sig] || 0));
    const homes = new Set(g.matches.map((m) => m.receiver.receiverId)).size;
    return { ...g, item: { ...g.item, condition: item?.condition }, sig, left, homes, matches: sortMatches(g.matches) };
  });
  const any = groups.some((g) => g.matches.length);
  const nextRadius = [5, 10, 15, 25].find((r) => r > radius);

  if (!any) {
    return (
      <div className="ml__empty">
        <EmptyState
          headingLevel={3}
          title={`No home within ${radius} km needs this right now`}
          description={nextRadius
            ? `Try a wider distance, or see everything homes need. New needs show up as homes post them.`
            : 'See everything homes need right now. New needs show up as homes post them.'}
          actions={(
            <>
              {nextRadius ? <Button label={`Look within ${nextRadius} km`} variant="primary" size="lg" onClick={() => onWiden(nextRadius)} /> : null}
              <Button label="See what homes need" size="lg" href="#/needs" />
            </>
          )}
        />
      </div>
    );
  }

  return (
    <LayoutGroup>
      <div className="ml">
        {groups.map((g) => (
          <section key={`${g.itemIndex}-${g.sig}`} className="ml__group" aria-label={itemLabel(g.item)}>
            <header className="ml__head">
              <h3>Your {summarise(g.item)}</h3>
              <p>
                {g.left === 0
                  ? 'All pledged. Thank you.'
                  : g.matches.length
                    ? `${g.homes} ${g.homes === 1 ? 'home needs' : 'homes need'} ${g.item.qty === 1 ? 'this' : 'these'}`
                    : `No home within ${radius} km needs ${g.item.qty === 1 ? 'this' : 'these'} right now`}
              </p>
            </header>
            {g.matches.length ? (
              <ul className="ml__rows">
                <AnimatePresence initial={true} mode="popLayout">
                  {g.matches.map((m, i) => (
                    <MatchRow key={m.need.needId} m={m} item={g.item} left={g.left} index={i}
                      mine={minePerNeed[m.need.needId] || 0}
                      onPledge={(match, qty) => onPledge(match, qty, g)} />
                  ))}
                </AnimatePresence>
              </ul>
            ) : (
              <div className="ml__none">
                {nextRadius ? <Button label={`Look within ${nextRadius} km`} size="md" onClick={() => onWiden(nextRadius)} /> : null}
                <a className="link" href="#/needs">See what homes need</a>
              </div>
            )}
          </section>
        ))}
      </div>
    </LayoutGroup>
  );
}
