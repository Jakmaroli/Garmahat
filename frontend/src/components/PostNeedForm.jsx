import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { api } from '../lib/api';
import { CATEGORY, GROUP, URGENCY, sizeLabel } from '../lib/labels';
import { piecesLabel } from './ReceivePanel';
import '../screens/HomeDashboard.css';

const EASE = [0.16, 1, 0.3, 1];
const MAX_ROWS = 20;
let seq = 0;
const blank = () => ({ key: `r${++seq}`, category: 'jacket', group: 'men', size: 'L', qty: 1, urgency: 'medium', note: '' });

function sizesFor(meta, row) {
  if (meta.freeSizeCategories.includes(row.category)) return ['Free'];
  return [...(meta.groupSizes[row.group] || []), 'Free'];
}

function fixRow(meta, row) {
  const sizes = sizesFor(meta, row);
  return sizes.includes(row.size) ? row : { ...row, size: sizes[0] };
}

function NeedFields({ meta, row, index, onChange, onRemove, canRemove }) {
  const set = (patch) => onChange(fixRow(meta, { ...row, ...patch }));
  const sizes = sizesFor(meta, row);
  const free = meta.freeSizeCategories.includes(row.category);
  const n = index + 1;
  return (
    <motion.li
      className="needform__row"
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.32, ease: EASE }}
    >
      <div className="needform__rowhead">
        <span className="needform__summary">{piecesLabel({ ...row, qty: row.qty || 0 })}</span>
        {canRemove ? (
          <Button size="lg" label={`Remove row ${n}`} variant="ghost" onClick={onRemove}>Remove</Button>
        ) : null}
      </div>
      <div className="needform__fields">
        <Selector size="lg" label="Item" value={row.category} onChange={(v) => set({ category: v })}
          options={meta.categories.map((c) => ({ value: c, label: CATEGORY[c] || c }))} width="100%" />
        <Selector size="lg" label="For" value={row.group} onChange={(v) => set({ group: v })}
          options={meta.groups.map((g) => ({ value: g, label: GROUP[g] || g }))} width="100%" />
        <Selector size="lg" label="Size" value={row.size} onChange={(v) => set({ size: v })} isDisabled={free}
          disabledMessage="Blankets, shawls, caps, gloves, socks and mufflers are free size."
          options={sizes.map((s) => ({ value: s, label: s === 'Free' ? 'Any size' : sizeLabel(s).replace(/^./, (c) => c.toUpperCase()) }))} width="100%" />
        <NumberInput size="lg" label="How many" value={row.qty} onChange={(v) => set({ qty: v })} min={1} max={500} isIntegerOnly width="100%" />
        <Selector size="lg" label="When" value={row.urgency} onChange={(v) => set({ urgency: v })}
          options={meta.urgency.map((u) => ({ value: u, label: URGENCY[u] || u }))} width="100%" />
        <TextInput size="lg" label="Note for donors" isOptional value={row.note} onChange={(v) => set({ note: v })} width="100%" />
      </div>
    </motion.li>
  );
}

/**
 * Post one or more needs: by hand, row by row, or by writing a note that the API turns into rows
 * (Amazon Bedrock, or simple word rules when AI is off). Rows from a note are shown for review first.
 */
export default function PostNeedForm({ rid, homeKey, onPosted, onCancel }) {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState(null);
  const [mode, setMode] = useState('rows');
  const [rows, setRows] = useState(() => [blank()]);
  const [touched, setTouched] = useState(false);
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  const [parsed, setParsed] = useState(null);
  const [error, setError] = useState(null);
  const [posting, setPosting] = useState(false);
  const headRef = useRef(null);

  const loadMeta = () => {
    setMetaError(null);
    api.meta().then(setMeta).catch(setMetaError);
  };
  useEffect(loadMeta, []);
  useEffect(() => { headRef.current?.focus(); }, []);

  const updateRow = (i, row) => { setTouched(true); setRows((rs) => rs.map((r, j) => (j === i ? row : r))); };
  const removeRow = (i) => { setTouched(true); setRows((rs) => rs.filter((_, j) => j !== i)); };
  const addRow = () => { setTouched(true); setRows((rs) => (rs.length >= MAX_ROWS ? rs : [...rs, blank()])); };

  const readNote = async () => {
    if (!text.trim()) { setError('Write what you need first, like "20 blankets and 12 men\'s jackets size L".'); return; }
    setReading(true);
    setError(null);
    try {
      const out = await api.parseNeeds(text.trim());
      const got = (out.items || []).map((it) => fixRow(meta, { ...blank(), ...it, urgency: it.urgency || 'medium', note: '' }));
      setParsed({ source: out.source, notes: out.notes || [], count: got.length });
      if (got.length) {
        setRows((rs) => (touched ? [...rs, ...got] : got).slice(0, MAX_ROWS));
        setTouched(true);
        setMode('rows');
      }
    } catch (err) {
      setError(`${err.message} You can still add rows by hand.`);
    } finally {
      setReading(false);
    }
  };

  const post = async (e) => {
    e.preventDefault();
    if (!rows.length) { setError('Add at least one row.'); return; }
    if (rows.some((r) => !Number.isInteger(r.qty) || r.qty < 1)) { setError('Each row needs how many, 1 or more.'); return; }
    setPosting(true);
    setError(null);
    try {
      const items = rows.map(({ category, group, size, qty, urgency, note }) => ({
        category, group, size, qty, urgency, ...(note.trim() ? { note: note.trim() } : {}),
      }));
      const created = await api.postNeeds(rid, homeKey, items);
      onPosted?.(created);
    } catch (err) {
      setError(err.message);
      setPosting(false);
    }
  };

  const total = rows.length;
  return (
    <section className="needform" aria-labelledby="needform-title">
      <div className="needform__head">
        <h3 id="needform-title" tabIndex={-1} ref={headRef}>Post a need</h3>
        <p>List exactly what you need, by size. Donors only see what you list.</p>
      </div>

      {metaError ? (
        <div className="state state--error" role="alert">
          <p>We couldn&rsquo;t load the list of items. {metaError.message}</p>
          <Button size="lg" label="Try again" onClick={loadMeta} />
        </div>
      ) : !meta ? (
        <div className="needform__loading" aria-busy="true" aria-label="Loading the form">
          <Skeleton height={44} radius="none" />
          <Skeleton height={44} radius="none" index={1} />
          <Skeleton height={44} radius="none" index={2} />
        </div>
      ) : (
        <form onSubmit={post} noValidate>
          <div className="needform__mode">
            <SegmentedControl size="lg" label="How to add needs" value={mode} onChange={setMode} layout="fill">
              <SegmentedControlItem value="rows" label="Add rows" />
              <SegmentedControlItem value="note" label="Write it as a note" />
            </SegmentedControl>
          </div>

          {mode === 'note' ? (
            <div className="needform__note">
              <TextArea
                label="Your note"
                description="Write it the way you'd tell a volunteer. We turn it into rows you can check before posting."
                value={text}
                onChange={setText}
                rows={5}
                maxLength={2000}
                placeholder="We need 12 men's jackets size L this week, 20 blankets, and 15 sweaters for girls aged 8 to 10"
              />
              <div className="needform__actions">
                <Button size="lg" label="Turn my note into rows" variant="primary" isLoading={reading} onClick={readNote} />
              </div>
            </div>
          ) : null}

          {parsed ? (
            <div className="needform__parsed" role="status">
              <p>
                {parsed.count
                  ? `We found ${parsed.count} ${parsed.count === 1 ? 'row' : 'rows'} in your note. Check each one before you post.`
                  : 'We couldn\'t find any winter items in that note. Name the item and how many, like "20 blankets", or add rows by hand.'}
              </p>
              <p className="needform__source">
                {parsed.source === 'bedrock'
                  ? 'Read by Amazon Bedrock (AI). It can get things wrong.'
                  : 'Read by simple word rules, not AI. It can miss things.'}
              </p>
              {parsed.notes.length ? (
                <ul className="needform__notes">{parsed.notes.map((n) => <li key={n}>{n}</li>)}</ul>
              ) : null}
            </div>
          ) : null}

          {mode === 'rows' ? (
            <>
              <ol className="needform__rows">
                <AnimatePresence initial={false}>
                  {rows.map((row, i) => (
                    <NeedFields key={row.key} meta={meta} row={row} index={i}
                      onChange={(r) => updateRow(i, r)} onRemove={() => removeRow(i)} canRemove={rows.length > 1} />
                  ))}
                </AnimatePresence>
              </ol>
              <div className="needform__add">
                <Button size="lg" label="Add another row" variant="ghost" onClick={addRow} isDisabled={rows.length >= MAX_ROWS} />
              </div>
            </>
          ) : null}

          {error ? <p className="form-error" role="alert">{error}</p> : null}

          <div className="needform__actions needform__actions--end">
            <Button size="lg" label="Cancel" variant="ghost" onClick={onCancel} isDisabled={posting} />
            <Button size="lg" type="submit" variant="primary" isLoading={posting} isDisabled={mode === 'note' && !touched}
              label={total === 1 ? `Post ${piecesLabel(rows[0])}` : `Post ${total} needs`} />
          </div>
        </form>
      )}
    </section>
  );
}
