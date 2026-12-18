import { useEffect, useMemo, useState } from 'react';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { api } from '../lib/api';
import { RECEIVER_TYPE } from '../lib/labels';
import { getHomeSession, setHomeSession, clearHomeSession } from '../lib/session';
import { go } from '../lib/router';
import { Reveal } from '../components/motion';
import './HomeLogin.css';

const DEMO = { receiverId: 'home_chamundi', homeKey: 'demo-key-home_chamundi' };

export function matchHomes(homes, q) {
  const s = q.trim().toLowerCase();
  if (!s || !homes) return [];
  return homes
    .filter((h) => h.receiverId.toLowerCase().includes(s) || h.name.toLowerCase().includes(s))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(s)) - Number(!b.name.toLowerCase().startsWith(s)))
    .slice(0, 5);
}

export default function HomeLogin({ query = {} }) {
  const [session, setSession] = useState(() => getHomeSession());
  const [who, setWho] = useState(query.rid || query.home || '');
  const [picked, setPicked] = useState(null);
  const [key, setKey] = useState('');
  const [homes, setHomes] = useState(null);
  const [homesError, setHomesError] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(null); // 'form' | 'demo'
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    api.receivers().then((list) => { if (live) setHomes(list); }).catch(() => { if (live) setHomesError(true); });
    return () => { live = false; };
  }, []);

  // An exact id typed or passed in the link counts as picked.
  useEffect(() => {
    if (!homes || picked) return;
    const exact = homes.find((h) => h.receiverId === who.trim());
    if (exact) setPicked(exact);
  }, [homes, who, picked]);

  const matches = useMemo(() => (picked ? [] : matchHomes(homes, who)), [homes, who, picked]);

  const whoError = !who.trim() ? 'Type your home name or home ID.' : null;
  const keyError = !key.trim() ? 'Paste the home key you saved when you registered.' : null;

  function resolveId() {
    if (picked) return picked.receiverId;
    const s = who.trim();
    if (homes) {
      const byName = homes.filter((h) => h.name.toLowerCase() === s.toLowerCase());
      if (byName.length === 1) return byName[0].receiverId;
    }
    return s;
  }

  async function signIn(receiverId, homeKey, which) {
    setBusy(which);
    setError(null);
    try {
      const res = await api.homeLogin(receiverId, homeKey);
      try { setHomeSession(res.receiver.receiverId, homeKey, res.receiver.name); } catch {
        setError("You're signed in, but this browser won't keep it. Turn off private browsing to stay signed in.");
      }
      go('/dashboard');
    } catch (err) {
      if (err.status === 401) setError("That home and key don't match. Check the key for a missing letter, or pick your home from the list.");
      else if (err.status === 400) setError('Type your home and your key, then press Sign in.');
      else setError(err.message);
    } finally {
      setBusy(null);
    }
  }

  function submit(e) {
    e.preventDefault();
    setTried(true);
    if (whoError || keyError) return;
    signIn(resolveId(), key.trim(), 'form');
  }

  if (session) {
    return (
      <div className="signin">
        <header className="page-head">
          <h1>You're signed in</h1>
          <p>This browser is signed in as <strong>{session.name || session.receiverId}</strong>.</p>
        </header>
        <div className="signin__actions">
          <Button variant="primary" size="lg" label="Go to your dashboard" onClick={() => go('/dashboard')} />
          <Button label="Sign out" onClick={() => { try { clearHomeSession(); } catch { /* storage off */ } setSession(null); }} />
        </div>
      </div>
    );
  }

  return (
    <div className="signin">
      <header className="page-head">
        <h1>Sign in to your home</h1>
        <p>Use the home key you saved when you registered. It lets you post needs and confirm handovers.</p>
      </header>

      <div className="signin__grid">
        <Reveal as="form" className="signin__form" onSubmit={submit} noValidate>
          <div className="signin__who">
            {picked ? (
              <div className="picked">
                <span className="picked__label">Home</span>
                <span className="picked__name">{picked.name}</span>
                <span className="picked__meta">{RECEIVER_TYPE[picked.type]} in {picked.locality}, {picked.city}. ID <span className="num">{picked.receiverId}</span></span>
                <button type="button" className="picked__change link" onClick={() => { setPicked(null); setWho(''); }}>Change home</button>
              </div>
            ) : (
              <>
                <TextInput label="Home name or home ID" value={who} onChange={(v) => { setWho(v); setPicked(null); }} isRequired
                  autoComplete="username" placeholder="e.g. Chamundi Night Shelter or home_chamundi"
                  description={homesError ? "We couldn't load the list of homes. Type your home ID, like home_chamundi." : 'Start typing and pick your home.'}
                  status={tried && whoError ? { type: 'error', message: whoError } : undefined} />
                {matches.length > 0 && (
                  <ul className="matches" aria-label="Homes that match">
                    {matches.map((h) => (
                      <li key={h.receiverId}>
                        <button type="button" className="match" onClick={() => { setPicked(h); setWho(h.receiverId); }}>
                          <span className="match__name">{h.name}</span>
                          <span className="match__meta">{RECEIVER_TYPE[h.type]} in {h.locality}, {h.city}. ID <span className="num">{h.receiverId}</span></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {homes && who.trim().length > 1 && !matches.length && (
                  <p className="signin__note">No home by that name. If you know your home ID, type it exactly.</p>
                )}
              </>
            )}
          </div>
          <TextInput label="Home key" type="password" value={key} onChange={setKey} isRequired autoComplete="current-password"
            hasSpellCheck={false} autoCapitalize="off" hasAutoCorrect={false}
            status={tried && keyError ? { type: 'error', message: keyError } : undefined} />
          {error && <Banner status="error" title="You're not signed in yet." description={error} />}
          <Button type="submit" variant="primary" size="lg" label="Sign in" isLoading={busy === 'form'} />
          <p className="signin__note">Lost your key? We can't show it again, and there's no reset yet. Register the home again to get a new key.</p>
        </Reveal>

        <Reveal as="aside" className="signin__side" delay={0.08}>
          <section className="demo" aria-labelledby="demo-title">
            <h2 id="demo-title">Just looking?</h2>
            <p>Open the dashboard of Chamundi Night Shelter, a made-up home with sample needs and pledges. Nothing you do there reaches a real home.</p>
            <Button label="Use the demo home" isLoading={busy === 'demo'} onClick={() => signIn(DEMO.receiverId, DEMO.homeKey, 'demo')} />
          </section>
          <section className="newhome" aria-labelledby="new-title">
            <h2 id="new-title">New here?</h2>
            <p>Register your night shelter, children's home, old age home or NGO. It's one page.</p>
            <a className="link" href="#/register">Register your home</a>
          </section>
        </Reveal>
      </div>
    </div>
  );
}
