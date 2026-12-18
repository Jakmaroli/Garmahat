export default function NotFound() {
  return (
    <div className="page-head notfound">
      <h1 style={{ fontSize: 'clamp(3.5rem, 14vw, 8rem)' }}>Nothing here.</h1>
      <p>The link may be old, or the page has moved. Homes are still posting what they need.</p>
      <p>
        <a className="link" href="#/">Go to the home page</a>
        {' or '}
        <a className="link" href="#/needs">see what homes need now</a>.
      </p>
    </div>
  );
}
