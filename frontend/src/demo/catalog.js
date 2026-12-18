// Port of backend/src/catalog.py and the built-in half of geo.py.

export const RECEIVER_TYPES = ['night_shelter', 'orphanage', 'old_age_home', 'ngo'];
export const CATEGORIES = ['jacket', 'sweater', 'hoodie', 'thermal', 'blanket', 'shawl', 'monkey_cap', 'gloves', 'socks', 'muffler'];
export const FREE_SIZE_CATEGORIES = new Set(['blanket', 'shawl', 'monkey_cap', 'gloves', 'socks', 'muffler']);
export const GROUPS = ['men', 'women', 'boys', 'girls', 'toddler', 'any'];
export const ADULT_SIZES = ['S', 'M', 'L', 'XL', 'XXL'];
export const KID_SIZES = ['2-4y', '5-7y', '8-10y', '11-14y'];
export const FREE = 'Free';
export const GROUP_SIZES = {
  men: ADULT_SIZES,
  women: ADULT_SIZES,
  boys: KID_SIZES,
  girls: KID_SIZES,
  toddler: ['1-2y', '2-4y'],
  any: [...ADULT_SIZES, ...KID_SIZES],
};
export const URGENCY = { high: 1.0, medium: 0.6, low: 0.3 };
export const CONDITIONS = ['new', 'gently_used'];

// ------------------------------------------------------------------ geo (built-in table only)

export const LOCALITIES = {
  Mysuru: {
    Kuvempunagar: [12.285, 76.622], Vijayanagar: [12.33, 76.61],
    Saraswathipuram: [12.302, 76.626], Jayalakshmipuram: [12.322, 76.628],
    Gokulam: [12.33, 76.64], Bannimantap: [12.332, 76.665],
    Nazarbad: [12.303, 76.665], Chamundipuram: [12.29, 76.65],
    Hinkal: [12.33, 76.6], Hebbal: [12.35, 76.62],
  },
  Bengaluru: {
    Koramangala: [12.9352, 77.6245], Jayanagar: [12.925, 77.5938],
    Indiranagar: [12.9719, 77.6412], Malleshwaram: [13.0031, 77.5643],
    Rajajinagar: [12.991, 77.552], Whitefield: [12.9698, 77.75],
    'KR Market': [12.965, 77.577], Shivajinagar: [12.9857, 77.6057],
    'BTM Layout': [12.9166, 77.6101], Yeshwanthpur: [13.028, 77.54],
  },
};

const rad = (d) => (d * Math.PI) / 180;

export function haversineKm(a, b) {
  const [lat1, lng1] = a.map(rad);
  const [lat2, lng2] = b.map(rad);
  const d = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2;
  return 6371.0 * 2 * Math.asin(Math.sqrt(d));
}

export function localityPoint(city, locality) {
  const c = Object.prototype.hasOwnProperty.call(LOCALITIES, city) ? LOCALITIES[city] : null;
  if (!c || typeof locality !== 'string' || !Object.prototype.hasOwnProperty.call(c, locality)) return null;
  return [...c[locality]];
}

/** geo._builtin_geocode: match a known locality name inside the text. */
export function geocode(text, city) {
  text = (typeof text === 'string' ? text : '').trim();
  if (!text) return null;
  const low = text.toLowerCase();
  const cities = Object.prototype.hasOwnProperty.call(LOCALITIES, city) ? [city] : Object.keys(LOCALITIES);
  for (const c of cities) {
    for (const [name, [lat, lng]] of Object.entries(LOCALITIES[c])) {
      if (name.toLowerCase().includes(low) || low.includes(name.toLowerCase())) {
        return { label: `${name}, ${c}`, lat, lng, source: 'built-in' };
      }
    }
  }
  return null;
}
