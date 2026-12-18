import './Directions.css';

const isCoord = (n) => typeof n === 'number' && Number.isFinite(n);

/** A maps link to the home, or null when we don't have its position (never a guess). */
export function directionsUrl(home) {
  if (!home || !isCoord(home.lat) || !isCoord(home.lng)) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${home.lat},${home.lng}`;
}

/**
 * "Get directions" to a home. Shown only when we know where the home is, and never for a pickup, since
 * then the home comes to the donor. The public home page has no handover, so it leaves `handover` out.
 */
export default function Directions({ home, handover }) {
  if (handover === 'pickup') return null;
  const href = directionsUrl(home);
  if (!href) return null;
  return (
    <a className="dirlink" href={href} target="_blank" rel="noopener">
      Get directions<span className="sr-only"> to {home.name || 'the home'} (opens in a new tab)</span>
    </a>
  );
}
