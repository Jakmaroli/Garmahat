import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import './NeedsMap.css';
import { LOAD_TIMEOUT_MS, isStyleAuthFailure } from './mapFallback';

// Approximate locality centres, copied from backend/src/geo.py LOCALITIES (keep in step).
export const LOCALITIES = {
  Mysuru: {
    Kuvempunagar: [12.285, 76.622], Vijayanagar: [12.33, 76.61], Saraswathipuram: [12.302, 76.626],
    Jayalakshmipuram: [12.322, 76.628], Gokulam: [12.33, 76.64], Bannimantap: [12.332, 76.665],
    Nazarbad: [12.303, 76.665], Chamundipuram: [12.29, 76.65], Hinkal: [12.33, 76.6], Hebbal: [12.35, 76.62],
  },
  Bengaluru: {
    Koramangala: [12.9352, 77.6245], Jayanagar: [12.925, 77.5938], Indiranagar: [12.9719, 77.6412],
    Malleshwaram: [13.0031, 77.5643], Rajajinagar: [12.991, 77.552], Whitefield: [12.9698, 77.75],
    'KR Market': [12.965, 77.577], Shivajinagar: [12.9857, 77.6057], 'BTM Layout': [12.9166, 77.6101],
    Yeshwanthpur: [13.028, 77.54],
  },
};

/** How far the map is tilted, in degrees. Enough to read as 3D, flat enough to still judge distance. */
const PITCH = 48;

/** True when the reader asked their system for less motion, or the browser can't say. */
function prefersFlat() {
  try {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  } catch {
    return false;
  }
}

const KEY = import.meta.env?.VITE_LOCATION_API_KEY;
const REGION = import.meta.env?.VITE_AWS_REGION;
const HAS_AWS_MAP = Boolean(KEY && REGION);

function homeLabel(h) {
  return `${h.receiver.name}: ${h.total} still needed. Open its list`;
}

/**
 * Homes on a map. `homes`: [{receiver, needs, total}]. `onSelect(receiverId)` opens a home's needs.
 * With an Amazon Location key it draws a MapLibre map (loaded on demand); without one it draws a
 * schematic of the city on paper so the page still works locally and in the in-browser demo.
 */
export default function NeedsMap({ homes, city, selectedId, onSelect }) {
  const [failed, setFailed] = useState(false);
  if (HAS_AWS_MAP && !failed) {
    return <AwsMap homes={homes} city={city} selectedId={selectedId} onSelect={onSelect} onFail={() => setFailed(true)} />;
  }
  return <SchematicMap homes={homes} city={city} selectedId={selectedId} onSelect={onSelect} />;
}

/* ------------------------------------------------------------------ schematic (no tiles) */

function bounds(city, homes) {
  const pts = [...Object.values(LOCALITIES[city] || {}), ...homes.map((h) => [h.receiver.lat, h.receiver.lng])]
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (!pts.length) return null;
  let minLat = Math.min(...pts.map((p) => p[0]));
  let maxLat = Math.max(...pts.map((p) => p[0]));
  let minLng = Math.min(...pts.map((p) => p[1]));
  let maxLng = Math.max(...pts.map((p) => p[1]));
  const padLat = Math.max((maxLat - minLat) * 0.14, 0.006);
  const padLng = Math.max((maxLng - minLng) * 0.1, 0.006);
  minLat -= padLat; maxLat += padLat; minLng -= padLng; maxLng += padLng;
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const kmX = (maxLng - minLng) * 111.32 * k;
  const kmY = (maxLat - minLat) * 110.57;
  return { minLat, maxLat, minLng, maxLng, kmX, kmY };
}

/** Push overlapping markers apart (in pixels) so every figure stays readable; a leader line shows the true point. */
function relax(points, size, width, height) {
  const out = points.map((p) => ({ ...p, mx: p.px, my: p.py }));
  const gap = size + 6;
  for (let it = 0; it < 80; it += 1) {
    let moved = false;
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        const a = out[i]; const b = out[j];
        const dx = b.mx - a.mx; const dy = b.my - a.my;
        const ox = gap - Math.abs(dx); const oy = gap - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          moved = true;
          if (ox < oy) { const d = (ox / 2) * (dx >= 0 ? 1 : -1); a.mx -= d; b.mx += d; }
          else { const d = (oy / 2) * (dy >= 0 ? 1 : -1); a.my -= d; b.my += d; }
        }
      }
    }
    out.forEach((p) => {
      p.mx = Math.min(Math.max(p.mx, size / 2 + 2), width - size / 2 - 2);
      p.my = Math.min(Math.max(p.my, size / 2 + 2), height - size / 2 - 2);
    });
    if (!moved) break;
  }
  return out;
}

function SchematicMap({ homes, city, selectedId, onSelect }) {
  const base = useMemo(() => bounds(city, homes), [city, homes]);
  const paper = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = paper.current;
    if (!el) return undefined;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (!base) return null;
  // On a narrow screen give the paper more height (true scale kept: we widen the latitude range, not stretch).
  const minRatio = width && width < 600 ? 0.9 : 0.45;
  let b = base;
  if (base.kmY / base.kmX < minRatio) {
    const extra = ((minRatio * base.kmX - base.kmY) / 110.57) / 2;
    b = { ...base, minLat: base.minLat - extra, maxLat: base.maxLat + extra, kmY: minRatio * base.kmX };
  }
  const ratio = b.kmY / b.kmX;
  const H = width * ratio;
  const x = (lng) => ((lng - b.minLng) / (b.maxLng - b.minLng)) * width;
  const y = (lat) => ((b.maxLat - lat) / (b.maxLat - b.minLat)) * H;
  const stepKm = [1, 2, 5].find((s) => b.kmX / s <= 12) || 10;
  const step = (stepKm / b.kmX) * width;
  const lines = [];
  if (width) {
    for (let gx = step; gx < width; gx += step) lines.push(<line key={`x${gx}`} x1={gx} y1={0} x2={gx} y2={H} />);
    for (let gy = step; gy < H; gy += step) lines.push(<line key={`y${gy}`} x1={0} y1={gy} x2={width} y2={gy} />);
  }
  const size = width < 520 ? 38 : 44;
  const placed = width ? relax(
    homes.filter((h) => Number.isFinite(h.receiver.lat) && Number.isFinite(h.receiver.lng))
      .map((h) => ({ h, px: x(h.receiver.lng), py: y(h.receiver.lat) })),
    size, width, H,
  ) : [];
  const ranked = [...homes].sort((p, q) => q.total - p.total);
  return (
    <figure className="nmap nmap--schematic">
      <div ref={paper} className="nmap__paper" style={{ aspectRatio: `1 / ${ratio}`, maxWidth: `${Math.round(620 / ratio)}px` }}>
        {width ? (
          <>
            <svg className="nmap__svg" width={width} height={H} aria-hidden="true">
              <g className="nmap__grid">{lines}</g>
              <g className="nmap__places">
                {Object.values(LOCALITIES[city] || {}).map(([lat, lng]) => <circle key={`${lat},${lng}`} cx={x(lng)} cy={y(lat)} r="2.5" />)}
              </g>
              <g className="nmap__leaders">
                {placed.filter((p) => Math.hypot(p.mx - p.px, p.my - p.py) > 4).map((p) => (
                  <g key={p.h.receiver.receiverId}>
                    <line x1={p.px} y1={p.py} x2={p.mx} y2={p.my} />
                    <circle cx={p.px} cy={p.py} r="3" />
                  </g>
                ))}
              </g>
              <g className="nmap__scale" transform={`translate(16 ${H - 18})`}>
                <line x1="0" y1="0" x2={step} y2="0" />
                <line x1="0" y1="-5" x2="0" y2="5" />
                <line x1={step} y1="-5" x2={step} y2="5" />
              </g>
            </svg>
            {Object.entries(LOCALITIES[city] || {}).filter(([name]) => !homes.some((h) => h.receiver.locality === name)).map(([name, [lat, lng]]) => (
              <span key={name} className="nmap__place" style={{ left: x(lng) + 5, top: y(lat) - 16 }} aria-hidden="true">{name}</span>
            ))}
            <span className="nmap__scale-label" style={{ left: 24 + step, top: H - 27 }} aria-hidden="true">{stepKm} km</span>
            {placed.map((p, i) => (
              <span key={p.h.receiver.receiverId} className={p.mx > width * 0.62 ? 'nmap__pin nmap__pin--left' : 'nmap__pin'}
                    style={{ left: p.mx, top: p.my }}>
                <motion.button type="button" className="map-marker" aria-pressed={selectedId === p.h.receiver.receiverId}
                  aria-label={homeLabel(p.h)} onClick={() => onSelect(p.h.receiver.receiverId)}
                  style={{ minWidth: size, height: size }}
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                  transition={{ duration: 0.4, delay: 0.05 * i, ease: [0.16, 1, 0.3, 1] }}>
                  {p.h.total}
                </motion.button>
                <span className="nmap__name" aria-hidden="true">{p.h.receiver.name}</span>
              </span>
            ))}
          </>
        ) : null}
      </div>
      <HomeKey homes={ranked} selectedId={selectedId} onSelect={onSelect} />
      <figcaption className="nmap__caption">
        Schematic of {city}: each square is a home, placed by its map point, with the pieces it still needs.
        Street tiles are not loaded in this preview.
      </figcaption>
    </figure>
  );
}

/** The map's key: every home with its figure, as buttons, for a quick scan and for keyboard use. */
function HomeKey({ homes, selectedId, onSelect }) {
  return (
    <ol className="nmap__key" aria-label="Homes on the map, most still needed first">
      {homes.map((h) => (
        <li key={h.receiver.receiverId}>
          <button type="button" className="nmap__key-row" aria-pressed={selectedId === h.receiver.receiverId}
                  onClick={() => onSelect(h.receiver.receiverId)}>
            <span className="nmap__key-name">{h.receiver.name}<small>{h.receiver.locality}</small></span>
            <span className="figure nmap__key-fig">{h.total.toLocaleString('en-IN')}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/* ------------------------------------------------------------------ Amazon Location (MapLibre) */

function markerEl(h, onSelect) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'map-marker';
  el.textContent = String(h.total);
  el.setAttribute('aria-label', homeLabel(h));
  el.addEventListener('click', (e) => { e.stopPropagation(); onSelect(h.receiver.receiverId); });
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!reduce && el.animate) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, easing: 'cubic-bezier(0.16,1,0.3,1)' });
  return el;
}

function AwsMap({ homes, city, selectedId, onSelect, onFail }) {
  const box = useRef(null);
  const mapRef = useRef(null);
  const libRef = useRef(null);
  const markers = useRef(new Map());
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [mod, worker] = await Promise.all([
          import('maplibre-gl'),
          import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
          import('maplibre-gl/dist/maplibre-gl.css'),
        ]);
        if (cancelled || !box.current) return;
        const maplibregl = mod.default || mod;
        const reduceMotion = prefersFlat();   // start already tilted, and never animate the tilt
        // MapLibre finds its worker next to its own file; after bundling it isn't there, so point at the emitted copy.
        if (worker?.default && maplibregl.setWorkerUrl) maplibregl.setWorkerUrl(worker.default);
        libRef.current = maplibregl;
        const centre = Object.values(LOCALITIES[city] || {});
        const lat = centre.reduce((s, p) => s + p[0], 0) / Math.max(centre.length, 1) || 12.97;
        const lng = centre.reduce((s, p) => s + p[1], 0) / Math.max(centre.length, 1) || 77.59;
        const map = new maplibregl.Map({
          container: box.current,
          style: `https://maps.geo.${REGION}.amazonaws.com/v2/styles/Standard/descriptor?key=${KEY}&color-scheme=Light&political-view=IND`,
          center: [lng, lat], zoom: 11.5, attributionControl: { compact: true },
          // Tilted, so the distance between a donor and a home reads as depth. The tilt is a camera
          // angle, not an animation, so reduced motion keeps it and only loses the easing below.
          pitch: reduceMotion ? PITCH : 0, bearing: 0,
        });
        // A tilted map can lose north: the compass shows it, and clicking it puts the map back flat.
        map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
        // Fall back to the schematic only when the key or style is refused (401/403 on the style
        // request) or the map never loads. A stray tile, sprite or glyph error is MapLibre's to retry.
        let loaded = false;
        const giveUp = setTimeout(() => { if (!loaded && !cancelled) onFail(); }, LOAD_TIMEOUT_MS);
        map.on('error', (e) => {
          if (isStyleAuthFailure(e?.error)) { clearTimeout(giveUp); if (!cancelled) onFail(); }
        });
        map.on('load', () => {
          loaded = true;
          clearTimeout(giveUp);
          if (cancelled) return;
          setReady(true);
          // One easing tilt into the 3D view, so the change of angle is legible rather than abrupt.
          if (!reduceMotion) map.easeTo({ pitch: PITCH, duration: 900, essential: false });
        });
        mapRef.current = map;
      } catch {
        if (!cancelled) onFail();
      }
    })();
    return () => {
      cancelled = true;
      markers.current.forEach(({ marker }) => marker.remove());
      markers.current.clear();
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city]);

  // Keep one HTML marker per home in step with the data.
  useEffect(() => {
    const map = mapRef.current;
    const lib = libRef.current;
    if (!ready || !map || !lib) return;
    const seen = new Set();
    homes.forEach((h) => {
      const id = h.receiver.receiverId;
      if (!Number.isFinite(h.receiver.lat) || !Number.isFinite(h.receiver.lng)) return;
      seen.add(id);
      const have = markers.current.get(id);
      if (have) {
        have.el.textContent = String(h.total);
        have.el.setAttribute('aria-label', homeLabel(h));
      } else {
        const el = markerEl(h, (rid) => selectRef.current(rid));
        const marker = new lib.Marker({ element: el, anchor: 'center' }).setLngLat([h.receiver.lng, h.receiver.lat]).addTo(map);
        markers.current.set(id, { marker, el });
      }
    });
    markers.current.forEach(({ marker }, id) => {
      if (!seen.has(id)) { marker.remove(); markers.current.delete(id); }
    });
    const pts = homes.filter((h) => Number.isFinite(h.receiver.lat)).map((h) => [h.receiver.lng, h.receiver.lat]);
    if (pts.length > 1 && !map.__fitted) {
      const lngs = pts.map((p) => p[0]); const lats = pts.map((p) => p[1]);
      map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 60, maxZoom: 14, duration: 0 });
      map.__fitted = true;
    }
  }, [homes, ready]);

  useEffect(() => {
    markers.current.forEach(({ el }, id) => el.setAttribute('aria-pressed', String(id === selectedId)));
  }, [selectedId, homes, ready]);

  return (
    <figure className="nmap nmap--gl">
      <div ref={box} className="nmap__gl" role="region" aria-label={`Map of homes in ${city}`} />
      <HomeKey homes={[...homes].sort((p, q) => q.total - p.total)} selectedId={selectedId} onSelect={onSelect} />
      <figcaption className="nmap__caption">
        Each square is a home, with the pieces it still needs. <span className="nmap__credit">Map by Amazon Location Service</span>
      </figcaption>
    </figure>
  );
}

