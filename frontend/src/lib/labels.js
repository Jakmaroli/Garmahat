// Plain-language labels for the catalogue the API uses.
export const RECEIVER_TYPE = {
  night_shelter: 'Night shelter',
  orphanage: "Children's home",
  old_age_home: 'Old age home',
  ngo: 'NGO',
};

export const CATEGORY = {
  jacket: 'Jacket', sweater: 'Sweater', hoodie: 'Hoodie', thermal: 'Thermal wear', blanket: 'Blanket',
  shawl: 'Shawl', monkey_cap: 'Monkey cap', gloves: 'Gloves', socks: 'Socks', muffler: 'Muffler',
};
export const CATEGORY_PLURAL = {
  jacket: 'jackets', sweater: 'sweaters', hoodie: 'hoodies', thermal: 'thermal sets', blanket: 'blankets',
  shawl: 'shawls', monkey_cap: 'monkey caps', gloves: 'pairs of gloves', socks: 'pairs of socks', muffler: 'mufflers',
};

export const GROUP = { men: 'Men', women: 'Women', boys: 'Boys', girls: 'Girls', toddler: 'Toddlers', any: 'Anyone' };
const GROUP_POSSESSIVE = { men: "Men's", women: "Women's", boys: "Boys'", girls: "Girls'", toddler: "Toddlers'", any: '' };

export const CONDITION = { new: 'New', gently_used: 'Gently used' };
export const URGENCY = { high: 'Needed this week', medium: 'Needed soon', low: 'When you can' };

export function sizeLabel(size) {
  if (!size || size === 'Free') return 'any size';
  if (size.endsWith('y')) return `age ${size.slice(0, -1).replace('-', ' to ')}`;
  return `size ${size}`;
}

/** "Men's jackets, size L" / "Blankets" / "Girls' sweaters, age 8 to 10" */
export function itemLabel({ category, group, size }, { plural = true } = {}) {
  const noun = plural ? CATEGORY_PLURAL[category] || category : (CATEGORY[category] || category).toLowerCase();
  const who = GROUP_POSSESSIVE[group] || '';
  const head = who ? `${who} ${noun}` : noun.charAt(0).toUpperCase() + noun.slice(1);
  return size && size !== 'Free' ? `${head}, ${sizeLabel(size)}` : head;
}

export function km(d) {
  return d < 1 ? `${Math.round(d * 1000)} m away` : `${d.toFixed(1)} km away`;
}

export function slotLabel(start, end) {
  const s = new Date(start * 1000);
  const e = new Date(end * 1000);
  const day = s.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  const t = (d) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  return `${day}, ${t(s)} to ${t(e)}`;
}
