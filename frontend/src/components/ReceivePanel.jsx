import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, animate, motion, useReducedMotion } from 'motion/react';
import { api, ApiError } from '../lib/api';
import { itemLabel } from '../lib/labels';
import '../screens/HomeDashboard.css';

const EASE = [0.16, 1, 0.3, 1];
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PHOTO_MAX = 3 * 1024 * 1024;

/** "3 men's jackets, size L" / "1 blanket" / "20 shawls" */
export function piecesLabel(p) {
  const s = itemLabel(p, { plural: p.qty !== 1 });
  return `${p.qty} ${s.charAt(0).toLowerCase()}${s.slice(1)}`;
}

export function firstName(name) {
  return (name || '').trim().split(/\s+/)[0] || 'A donor';
}

/** Returns an error message, or null when the file can be uploaded as a handover photo. */
export function photoProblem(file) {
  if (!file) return null;
  if (!PHOTO_TYPES.includes(file.type)) return 'Use a JPEG, PNG or WebP photo.';
  if (file.size > PHOTO_MAX) return 'That photo is over 3 MB. Take a smaller one, or confirm without a photo.';
  return null;
}

/** A number that rolls from `from` to `to` once, e.g. received 4 to 7. */
function Rolling({ from, to, className = 'figure' }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? to : from);
  useEffect(() => {
    if (reduce) { setShown(to); return undefined; }
    const c = animate(from, to, { duration: 0.7, delay: 0.25, ease: EASE, onUpdate: (v) => setShown(Math.round(v)) });
    return () => c.stop();
  }, [from, to, reduce]);
  return <span className={className}>{shown.toLocaleString('en-IN')}</span>;
}

/** Optional handover photo: a big label-button over a hidden file input, with a preview once picked. */
export function PhotoPicker({ file, onChange, tone = 'paper', disabled = false }) {
  const id = useId();
  const [error, setError] = useState(null);
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const pick = (e) => {
    const f = e.target.files?.[0] || null;
    e.target.value = '';
    if (!f) return;
    const problem = photoProblem(f);
    setError(problem);
    onChange(problem ? null : f);
  };
  return (
    <div className={`photo photo--${tone}`}>
      {file ? (
        <div className="photo__picked">
          <img src={url} alt="Handover photo you picked" className="photo__thumb" />
          <div className="photo__name">
            <span>Photo added</span>
            <small>{file.name}</small>
          </div>
          <button type="button" className="photo__remove" onClick={() => { onChange(null); setError(null); }} disabled={disabled}>
            Remove photo
          </button>
        </div>
      ) : (
        <>
          <input id={id} type="file" accept="image/*" className="sr-only" onChange={pick} disabled={disabled} />
          <label htmlFor={id} className="photo__add">
            <span>Add a handover photo</span>
            <small>Optional. JPEG, PNG or WebP, up to 3 MB.</small>
          </label>
        </>
      )}
      {error ? <p className="photo__error" role="alert">{error}</p> : null}
    </div>
  );
}

/**
 * The home's "Receive clothes" panel: type the donor's code, optionally add a photo, confirm.
 * Sits on the indigo block. On success it shows what was received and the need's count rolling up.
 */
export default function ReceivePanel({ rid, homeKey, homeName, pledges = [], onReceived }) {
  const [digits, setDigits] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const inputRef = useRef(null);
  const code = `WM-${digits}`;

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (digits.length !== 4) {
      setError('Enter the 4 digits from the donor\'s code, like 2412.');
      inputRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let photoKey;
      if (file) {
        // The photo is stored against the pledge, so find which pledge this code belongs to.
        let p = pledges.find((x) => x.code === code && x.status === 'pledged');
        if (!p) {
          const fresh = await api.homePledges(rid, homeKey, 'pledged');
          p = fresh.find((x) => x.code === code);
        }
        if (!p) throw new ApiError(404, 'not found');
        photoKey = await api.uploadPhoto(rid, homeKey, p.pledgeId, file);
      }
      const out = await api.receiveByCode(rid, homeKey, code, photoKey);
      setResult({ ...out, withPhoto: Boolean(photoKey), before: Math.max(0, out.need.received - out.pledge.qty) });
      setDigits('');
      setFile(null);
      onReceived?.(out);
    } catch (err) {
      if (err.status === 404) {
        setError(`No open pledge with code ${code} at this home. Check the digits with the donor, or find their pledge in the list below.`);
      } else if (err.status === 409) {
        setError(`${err.message} Look for it under Past in the list below.`);
      } else {
        setError(err.message || 'That didn\'t go through. Try again.');
      }
      inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const again = () => {
    setResult(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <section className="receive" aria-labelledby="receive-title">
      <div className="receive__intro">
        <h2 id="receive-title">Receive clothes</h2>
        <p>When a donor hands over clothes, type the code from their pledge. Their receipt turns to Delivered, confirmed by your home.</p>
      </div>
      <div className="receive__work" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          {result ? (
            <motion.div
              key={result.pledge.pledgeId}
              className="received"
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.45, ease: EASE }}
            >
              <p className="received__what">
                Received: {piecesLabel(result.pledge)}, from {result.pledge.donorName}
              </p>
              <div className="received__figures">
                <div>
                  <Rolling from={result.before} to={result.need.received} />
                  <small>received of {result.need.needed} for this need</small>
                </div>
                <div>
                  <span className="figure">{result.need.remaining.toLocaleString('en-IN')}</span>
                  <small>still needed</small>
                </div>
              </div>
              <p className="received__note">
                {firstName(result.pledge.donorName)}&rsquo;s receipt now says Delivered, confirmed by {homeName || 'your home'}.
                {result.withPhoto ? ' Your photo is on it.' : ''}
              </p>
              <button type="button" className="btn-paper" onClick={again}>Receive another</button>
            </motion.div>
          ) : (
            <motion.form
              key="form"
              className="receive__form"
              onSubmit={submit}
              noValidate
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: EASE }}
            >
              <label className="code" htmlFor="receive-code">
                <span className="code__label">Pledge code</span>
                <span className="code__box">
                  <span className="code__prefix" aria-hidden="true">WM-</span>
                  <input
                    id="receive-code"
                    ref={inputRef}
                    className="code__input"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    autoComplete="off"
                    enterKeyHint="done"
                    placeholder="0000"
                    aria-describedby={error ? 'receive-error' : undefined}
                    aria-invalid={error ? 'true' : undefined}
                    value={digits}
                    onChange={(e) => { setDigits(e.target.value.toUpperCase().replace(/^\s*WM[\s-]*/, '').replace(/\D/g, '').slice(0, 4)); setError(null); }}
                    disabled={busy}
                  />
                </span>
              </label>
              {error ? <p id="receive-error" className="receive__error" role="alert">{error}</p> : null}
              <PhotoPicker file={file} onChange={setFile} tone="indigo" disabled={busy} />
              <button type="submit" className="btn-paper btn-paper--big" disabled={busy} aria-busy={busy || undefined}>
                {busy ? (file ? 'Saving photo and confirming' : 'Confirming') : 'Confirm handover'}
              </button>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
