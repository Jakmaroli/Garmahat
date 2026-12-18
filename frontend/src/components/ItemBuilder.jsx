import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Selector } from '@astryxdesign/core/Selector';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Button } from '@astryxdesign/core/Button';
import { TextArea } from '@astryxdesign/core/TextArea';
import { Banner } from '@astryxdesign/core/Banner';
import { api } from '../lib/api';
import { CATEGORY, CONDITION, GROUP, itemLabel } from '../lib/labels';

const EASE = [0.16, 1, 0.3, 1];
const KID_GROUPS = new Set(['boys', 'girls', 'toddler']);
const MAX_PHOTO = 5 * 1024 * 1024;
const OK_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

let seq = 0;
const newId = () => `it${Date.now().toString(36)}${(seq += 1)}`;

/** Size the API expects for a category and group: "Free", or a size from that group's scale. */
export function fitSize(meta, category, group, size) {
  if (meta.freeSizeCategories.includes(category)) return 'Free';
  const scale = meta.groupSizes[group] || [];
  if (scale.includes(size)) return size;
  if (group === 'men' || group === 'women' || group === 'any') return scale.includes('M') ? 'M' : scale[0];
  return scale[Math.floor((scale.length - 1) / 2)] || scale[0];
}

export function makeItem(meta, partial = {}) {
  const category = meta.categories.includes(partial.category) ? partial.category : 'jacket';
  const free = meta.freeSizeCategories.includes(category);
  const group = meta.groups.includes(partial.group) ? partial.group : free ? 'any' : 'men';
  const qty = Math.max(1, Math.min(200, parseInt(partial.qty, 10) || 1));
  return {
    id: newId(),
    category,
    group,
    size: fitSize(meta, category, group, partial.size),
    qty,
    condition: partial.condition === 'new' ? 'new' : 'gently_used',
  };
}

/** "3 men's jackets, size L" / "1 blanket" */
export function summarise(item) {
  return `${item.qty} ${itemLabel(item, { plural: item.qty !== 1 }).replace(/^./, (c) => c.toLowerCase())}`;
}

function sizeOptionLabel(size) {
  if (size.endsWith('y')) return `Age ${size.slice(0, -1).replace('-', ' to ')}`;
  return size;
}

function SizeControl({ meta, item, onChange }) {
  if (meta.freeSizeCategories.includes(item.category)) {
    return (
      <div className="ib__free">
        <span className="ib__free-label">Size</span>
        <span className="ib__free-value">Free</span>
        <span className="ib__free-note">One size fits all for {CATEGORY[item.category].toLowerCase()}s.</span>
      </div>
    );
  }
  const scale = meta.groupSizes[item.group] || [];
  const kids = KID_GROUPS.has(item.group);
  if (scale.length <= 5) {
    return (
      <div className="ib__seg">
        <span className="ib__seg-label" id={`${item.id}-size`}>{kids ? 'Age' : 'Size'}</span>
        <SegmentedControl label={kids ? 'Age' : 'Size'} value={item.size} onChange={(v) => onChange({ size: v })} layout="fill" size="lg">
          {scale.map((s) => (
            <SegmentedControlItem key={s} value={s} label={kids ? s.replace('y', '').replace('-', ' to ') : s} />
          ))}
        </SegmentedControl>
      </div>
    );
  }
  return (
    <Selector
      label="Size or age"
      size="lg"
      width="100%"
      options={scale.map((s) => ({ value: s, label: sizeOptionLabel(s) }))}
      value={item.size}
      onChange={(v) => v && onChange({ size: v })}
    />
  );
}

function ItemRow({ meta, item, index, canRemove, onChange, onRemove }) {
  const set = (patch) => {
    const next = { ...item, ...patch };
    next.size = fitSize(meta, next.category, next.group, next.size);
    onChange(next);
  };
  const setCategory = (category) => {
    const free = meta.freeSizeCategories.includes(category);
    const wasFree = meta.freeSizeCategories.includes(item.category);
    // Blankets and shawls are usually for anyone; jackets need a group.
    let group = item.group;
    if (free && !wasFree && group !== 'any' && !KID_GROUPS.has(group)) group = 'any';
    if (!free && wasFree && group === 'any') group = 'men';
    set({ category, group });
  };

  return (
    <motion.li
      className="ib__row"
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.18 } }}
      transition={{ duration: 0.4, ease: EASE }}
    >
      <div className="ib__head">
        <span className="ib__index" aria-hidden="true">Item {index + 1}</span>
        <span className="ib__summary">{summarise(item)}</span>
        {canRemove ? (
          <Button label={`Remove row ${index + 1}`} variant="ghost" size="md" onClick={onRemove}>Remove</Button>
        ) : null}
      </div>
      <div className="ib__grid">
        <Selector
          label="What"
          size="lg"
          width="100%"
          options={meta.categories.map((c) => ({ value: c, label: CATEGORY[c] || c }))}
          value={item.category}
          onChange={(v) => v && setCategory(v)}
        />
        <Selector
          label="For"
          size="lg"
          width="100%"
          options={meta.groups.map((g) => ({ value: g, label: GROUP[g] || g }))}
          value={item.group}
          onChange={(v) => v && set({ group: v })}
        />
        <div className="ib__wide"><SizeControl meta={meta} item={item} onChange={set} /></div>
        <div className="ib__pair">
        <NumberInput
          label="How many"
          size="lg"
          width="100%"
          min={1}
          max={200}
          isIntegerOnly
          hasNumberSteppers
          value={item.qty}
          onChange={(v) => set({ qty: Math.max(1, Math.min(200, Math.round(v) || 1)) })}
        />
        <div className="ib__seg">
          <span className="ib__seg-label">Condition</span>
          <SegmentedControl label="Condition" value={item.condition} onChange={(v) => set({ condition: v })} layout="fill" size="lg">
            {meta.conditions.map((c) => <SegmentedControlItem key={c} value={c} label={CONDITION[c] || c} />)}
          </SegmentedControl>
        </div>
        </div>
      </div>
    </motion.li>
  );
}

/** Downscale a photo to a JPEG the API will take (under ~3 MB of base64). Falls back to the raw file. */
async function photoPayload(file) {
  const raw = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('read'));
    r.readAsDataURL(file);
  });
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = raw;
    });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL('image/jpeg', 0.85);
    if (!jpeg.startsWith('data:image/jpeg')) throw new Error('no jpeg');
    return { imageBase64: jpeg.split(',')[1], mediaType: 'image/jpeg', preview: jpeg };
  } catch {
    const [head, b64] = raw.split(',');
    const mediaType = (head.match(/data:([^;]+)/) || [])[1] || file.type;
    if (!OK_TYPES.includes(mediaType)) throw new Error('type');
    return { imageBase64: b64, mediaType, preview: raw };
  }
}

/**
 * What the donor has: ruled rows of category, group, size, how many and condition.
 * Or a description / photo that the AI (or the simple parser) turns into rows.
 */
export default function ItemBuilder({ meta, items, onChange }) {
  const [describing, setDescribing] = useState(false);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState(null); // {imageBase64, mediaType, preview, name}
  const [parse, setParse] = useState({ state: 'idle' }); // idle | loading | done | error
  const fileRef = useRef(null);
  const photosOn = meta.aiPhotos === true;   // the simple parser can't read a photo, only Bedrock can

  const update = (id, next) => onChange(items.map((it) => (it.id === id ? next : it)));
  const remove = (id) => onChange(items.filter((it) => it.id !== id));
  const add = () => {
    const last = items[items.length - 1];
    onChange([...items, makeItem(meta, last ? { category: last.category, group: last.group, size: last.size } : {})]);
  };

  const pickPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setParse({ state: 'error', message: 'That file is not a photo. Pick a JPEG, PNG or WebP picture.' }); return; }
    if (file.size > MAX_PHOTO) { setParse({ state: 'error', message: 'That photo is over 5 MB. Pick a smaller one, or describe what you have.' }); return; }
    try {
      const p = await photoPayload(file);
      setPhoto({ ...p, name: file.name });
      setParse({ state: 'idle' });
    } catch {
      setParse({ state: 'error', message: "We couldn't read that photo. Try a JPEG or PNG, or describe what you have." });
    }
  };

  const read = async () => {
    const t = text.trim();
    if (!t && !photo) { setParse({ state: 'error', message: photosOn ? 'Write what you have, or add a photo of the pile.' : 'Write what you have, in a few words.' }); return; }
    setParse({ state: 'loading' });
    try {
      const payload = {};
      if (t) payload.text = t.slice(0, 2000);
      if (photo) { payload.imageBase64 = photo.imageBase64; payload.mediaType = photo.mediaType; }
      const out = await api.parseDonation(payload);
      const parsed = (out.items || []).map((i) => makeItem(meta, i));
      if (parsed.length) onChange(parsed);
      setParse({ state: 'done', source: out.source, notes: out.notes || [], count: parsed.length });
    } catch (e) {
      setParse({ state: 'error', message: e.message || "We couldn't read that. Try again, or fill in the rows yourself." });
    }
  };

  return (
    <div className="ib">
      <ol className="ib__rows">
        <AnimatePresence initial={false}>
          {items.map((it, i) => (
            <ItemRow key={it.id} meta={meta} item={it} index={i} canRemove={items.length > 1}
              onChange={(next) => update(it.id, next)} onRemove={() => remove(it.id)} />
          ))}
        </AnimatePresence>
      </ol>

      <div className="ib__actions">
        <Button label="Add another item" size="lg" onClick={add} isDisabled={items.length >= 20} />
        {!describing ? (
          <Button label="Describe it instead" variant="ghost" size="lg" onClick={() => setDescribing(true)} />
        ) : null}
      </div>

      {parse.state === 'done' ? (
        <div className="ib__parsed" role="status">
          <p className="ib__source">
            {parse.source === 'bedrock' ? 'Read by AI.' : 'Read by the text parser.'}{' '}
            {parse.count
              ? `We filled in ${parse.count} ${parse.count === 1 ? 'row' : 'rows'}. Check the sizes above before you search.`
              : 'We could not find any clothes in that. Fill in the rows yourself.'}
          </p>
          {parse.notes.length ? (
            <ul className="ib__notes">{parse.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          ) : null}
        </div>
      ) : null}

      <AnimatePresence initial={false}>
        {describing ? (
          <motion.div
            className="ib__describe"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
            transition={{ duration: 0.35, ease: EASE }}
          >
            <TextArea
              label="Describe what you have"
              description="Write it the way you'd say it. We turn it into rows you can check."
              placeholder="3 men's jackets size L, 2 kids sweaters age 6, one blanket"
              rows={3}
              size="lg"
              width="100%"
              maxLength={2000}
              value={text}
              onChange={(v) => setText(v)}
            />
            {photosOn ? <input ref={fileRef} type="file" accept="image/*" className="ib__file" onChange={pickPhoto} tabIndex={-1} aria-hidden="true" /> : null}
            {photosOn && photo ? (
              <div className="ib__photo">
                <img src={photo.preview} alt="Your photo of the clothes" />
                <span>{photo.name}</span>
                <Button label="Remove photo" variant="ghost" size="md" onClick={() => setPhoto(null)} />
              </div>
            ) : null}
            <div className="ib__actions">
              <Button label="Fill in the rows" variant="primary" size="lg" onClick={read} isLoading={parse.state === 'loading'} />
              {photosOn ? <Button label={photo ? 'Change photo' : 'Add a photo'} size="lg" onClick={() => fileRef.current?.click()} /> : null}
              <Button label="Close" variant="ghost" size="lg" onClick={() => setDescribing(false)} />
            </div>
            {parse.state === 'error' ? (
              <Banner status="error" title="That didn't work" description={parse.message} />
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
