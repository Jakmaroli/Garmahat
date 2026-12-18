import { useEffect, useRef, useState } from 'react';
import './Shell.css';

const NAV = [
  { href: '#/donate', match: 'donate', label: 'Donate' },
  { href: '#/needs', match: 'needs', label: 'What homes need' },
  { href: '#/my-pledges', match: 'my-pledges', label: 'My pledges' },
  { href: '#/dashboard', match: 'dashboard', label: 'For homes' },
];

const isCurrent = (n, current) =>
  current === n.match || (n.match === 'dashboard' && ['register', 'sign-in'].includes(current));

export default function Shell({ route, children }) {
  const current = route.parts[0] || '';
  const onBlock = current === '';
  const [open, setOpen] = useState(false);
  const menuBtn = useRef(null);
  const sheet = useRef(null);

  // A new page closes the menu.
  useEffect(() => { setOpen(false); }, [route.path]);

  // Opening moves focus into the sheet; Escape closes it and puts focus back on the Menu button.
  useEffect(() => {
    if (!open) return undefined;
    sheet.current?.querySelector('a')?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); menuBtn.current?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Tabbing out of the header closes the sheet, so it never hides the page behind it.
  const onHeaderBlur = (e) => {
    if (open && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
  };

  return (
    <div className="shell">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>
        Skip to content
      </a>
      {import.meta.env.VITE_DEMO === '1' ? (
        <p className="demo-note">
          Preview with made-up sample homes. Everything stays in this browser. To try the home side, sign in as <span className="num">home_chamundi</span> with key <span className="num">demo-key-home_chamundi</span>.
        </p>
      ) : null}
      <header className={`topbar${onBlock ? ' topbar--block' : ''}${open ? ' topbar--open' : ''}`} onBlur={onHeaderBlur}>
        <div className="topbar__inner">
          <a className="wordmark" href="#/" aria-current={onBlock ? 'page' : undefined}>Garmahat</a>
          <nav className="topnav" aria-label="Main">
            {NAV.map((n) => (
              <a key={n.href} href={n.href} aria-current={isCurrent(n, current) ? 'page' : undefined}>
                {n.label}
              </a>
            ))}
          </nav>
          <button
            ref={menuBtn}
            type="button"
            className="menu-btn"
            aria-expanded={open}
            aria-controls="menu-sheet"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'Close' : 'Menu'}
          </button>
        </div>
        <nav id="menu-sheet" ref={sheet} className="sheet" aria-label="Menu" hidden={!open}>
          <ul>
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} aria-current={isCurrent(n, current) ? 'page' : undefined} onClick={() => setOpen(false)}>
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="page" id="main" tabIndex={-1}>{children}</main>
      <footer className="footer">
        <div className="footer__inner">
          <span>Garmahat matches donated warm clothes to night shelters, children's homes, old age homes and NGOs, by exact size.</span>
          <span className="footer__end">
            <span>Sample homes are made up for this demo.</span>
            <a className="footer__admin" href="#/admin">Admin</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
