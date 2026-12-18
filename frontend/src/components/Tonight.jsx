import './Tonight.css';

/**
 * Tonight's forecast low per city, from the `tonight` field of /api/stats (stored nightly by
 * the forecast Lambda from Open-Meteo).
 *
 * Every number here is a real forecast. When the API has none, or they are too old, this
 * renders nothing at all rather than a figure nobody can stand behind, so the absence of a
 * line is itself honest. The threshold is printed next to the figures so a reader can judge
 * "cold" for themselves.
 */
export default function Tonight({ tonight, city, tone = 'light' }) {
  const all = tonight?.cities;
  if (!all) return null;
  const entries = city && all[city] ? [[city, all[city]]] : Object.entries(all);
  const shown = entries.filter(([, v]) => typeof v?.lowC === 'number');
  if (!shown.length) return null;
  shown.sort((a, b) => a[1].lowC - b[1].lowC);
  const limit = tonight.coldAtOrBelowC;

  return (
    <p className={tone === 'dark' ? 'tonight tonight--dark' : 'tonight'}>
      <span className="tonight__label">Tonight</span>
      {shown.map(([name, v]) => (
        <span className="tonight__city" key={name}>
          <span className="tonight__place">{name}</span>
          <span className="tonight__temp num">{v.lowC.toFixed(1)}&#8201;°C</span>
          {v.isCold ? <span className="tonight__cold">cold</span> : null}
        </span>
      ))}
      <span className="tonight__note">
        forecast low from Open-Meteo{typeof limit === 'number' ? `, marked at or below ${limit}\u2009°C` : ''}
      </span>
    </p>
  );
}

/** The short "cold tonight" marker for one city, for use inside a row of text. */
export function ColdTag({ tonight, city }) {
  const v = tonight?.cities?.[city];
  if (!v || !v.isCold || typeof v.lowC !== 'number') return null;
  return <span className="tag tag--cold">cold tonight, {v.lowC.toFixed(1)}&#8201;°C</span>;
}
