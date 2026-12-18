const NAV = [
  { href: '#/donate', match: 'donate', label: 'Donate' },
  { href: '#/needs', match: 'needs', label: 'What homes need' },
  { href: '#/my-pledges', match: 'my-pledges', label: 'My pledges' },
  { href: '#/dashboard', match: 'dashboard', label: 'For homes' },
];

export default function Shell({ route, children }) {
  const current = route.parts[0] || '';
  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar__inner">
          <a className="wordmark" href="#/">Garmahat</a>
          <nav className="topnav" aria-label="Main">
            {NAV.map((n) => (
              <a key={n.href} href={n.href} aria-current={current === n.match || (n.match === 'dashboard' && ['register', 'sign-in'].includes(current)) ? 'page' : undefined}>
                {n.label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main className="page" id="main">{children}</main>
      <footer className="footer">
        <div className="footer__inner">
          <span>Garmahat matches warm clothes to night shelters, children's homes and old age homes, by size.</span>
          <span>Sample homes shown are made up for the demo.</span>
        </div>
      </footer>
    </div>
  );
}
