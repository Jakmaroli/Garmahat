// Port of the rule-based half of backend/src/ai.py (no Bedrock in the browser).
// Output shape: {items: [{category, group, size, qty, urgency?}], source: "rules", notes: [str]}
import * as catalog from './catalog.js';
import { capitalize, isPlainObject, isUpper } from './util.js';

export const MAX_QTY = 500;
export const MAX_ITEMS = 20;
const URGENCIES = ['high', 'medium', 'low'];

export const LABEL = {
  jacket: 'jackets', sweater: 'sweaters', hoodie: 'hoodies', thermal: 'thermals',
  blanket: 'blankets', shawl: 'shawls', monkey_cap: 'monkey caps', gloves: 'gloves',
  socks: 'socks', muffler: 'mufflers',
};
const GROUP_LABEL = { men: "men's ", women: "women's ", boys: "boys' ", girls: "girls' ", toddler: "toddlers' ", any: '' };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const label = (category, group = 'any') => `${has(GROUP_LABEL, group) ? GROUP_LABEL[group] : ''}${has(LABEL, category) ? LABEL[category] : category}`;

// --------------------------------------------------------------------------- vocabulary

const CATEGORY_WORDS = {
  jacket: ['jacket', 'jackets', 'coat', 'coats', 'puffer', 'puffers', 'windcheater', 'windcheaters', 'parka', 'parkas', 'blazer', 'blazers'],
  sweater: ['sweater', 'sweaters', 'swetar', 'swetars', 'sweter', 'sweters', 'swetter', 'swetters', 'jumper', 'jumpers',
    'pullover', 'pullovers', 'cardigan', 'cardigans', 'jersey', 'jerseys'],
  hoodie: ['hoodie', 'hoodies', 'hoody', 'sweatshirt', 'sweatshirts'],
  thermal: ['thermal', 'thermals', 'thermal wear', 'thermal inner', 'thermal inners', 'inner', 'inners', 'innerwear', 'long johns'],
  blanket: ['blanket', 'blankets', 'kambal', 'kambals', 'kambali', 'kambli', 'kambalis', 'razai', 'razais', 'rajai', 'quilt',
    'quilts', 'comforter', 'comforters'],
  shawl: ['shawl', 'shawls', 'shaal', 'shaals', 'shal', 'shaalu', 'stole', 'stoles'],
  monkey_cap: ['monkey cap', 'monkey caps', 'monkeycap', 'monkeycaps', 'woolen cap', 'woollen cap', 'woolen caps',
    'woollen caps', 'wool cap', 'wool caps', 'cap', 'caps', 'beanie', 'beanies', 'topi', 'topis', 'toppi', 'kantop',
    'balaclava', 'balaclavas'],
  gloves: ['gloves', 'glove', 'mittens', 'mitten', 'dastane', 'dastaane'],
  socks: ['socks', 'sock', 'moze', 'moje', 'mauje', 'mojey', 'woolen socks'],
  muffler: ['muffler', 'mufflers', 'mafler', 'maflar', 'scarf', 'scarves', 'scarfs'],
};
const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CAT_LOOKUP = {};
for (const [c, ws] of Object.entries(CATEGORY_WORDS)) for (const w of ws) CAT_LOOKUP[w] = c;
const altSorted = (words) => [...words].sort((a, b) => b.length - a.length).map(esc).join('|');
const CAT_SRC = `\\b(${altSorted(Object.keys(CAT_LOOKUP))})\\b`;

const GROUP_WORDS = {
  men: ['men', 'mens', 'man', 'male', 'males', 'gents', 'gent', 'gentlemen', 'aadmi'],
  women: ['women', 'womens', 'woman', 'ladies', 'lady', 'female', 'females', 'mahila', 'mahilayen', 'aurat', 'auraten'],
  boys: ['boys', 'boy', 'ladke', 'ladka', 'ladkon', 'hudugaru', 'huduga'],
  girls: ['girls', 'girl', 'ladki', 'ladkiyan', 'ladkiyon', 'hudugiyaru', 'hudugi'],
  kids: ['kids', 'kid', 'children', 'child', 'childrens', 'bachche', 'bacche', 'bachchon', 'bacchon', 'makkalu', 'makkala', 'teens', 'teenagers'],
  toddler: ['toddler', 'toddlers', 'baby', 'babies', 'infant', 'infants'],
  elderly: ['elderly', 'old', 'seniors', 'senior', 'grandparents', 'buzurg', 'aged people'],
  any: ['unisex', 'anyone', 'everyone', 'adults', 'adult'],
};
const GROUP_LOOKUP = {};
for (const [g, ws] of Object.entries(GROUP_WORDS)) for (const w of ws) GROUP_LOOKUP[w] = g;
const GROUP_SRC = `\\b(${altSorted(Object.keys(GROUP_LOOKUP))})\\b`;

const URGENT_RE = /\b(urgent|urgently|asap|immediately|immediate|emergency|right away|this week|today|tonight|tomorrow|jaldi|turant|critical|desperately)\b/;
const LOW_RE = /\b(no rush|not urgent|whenever|low priority|later|next month|any time)\b/;
const MEDIUM_RE = /\b(soon|medium priority|this month)\b/;

const NUM_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
};
const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const UNITS = 'one|two|three|four|five|six|seven|eight|nine';
const CHEST_SIZES = { 34: 'S', 36: 'S', 38: 'M', 40: 'L', 42: 'XL', 44: 'XXL', 46: 'XXL' };
const KID_BANDS = [['1-2y', 1, 2], ['2-4y', 2, 4], ['5-7y', 5, 7], ['8-10y', 8, 10], ['11-14y', 11, 14]];

// --------------------------------------------------------------------------- normalisers

function normCategory(value) {
  if (typeof value !== 'string') return null;
  let v = value.trim().toLowerCase().replace(/-/g, ' ').replace(/_/g, ' ');
  v = v.replace(/\s+/g, ' ');
  if (catalog.CATEGORIES.includes(v.replace(/ /g, '_'))) return v.replace(/ /g, '_');
  return has(CAT_LOOKUP, v) ? CAT_LOOKUP[v] : null;
}

function normGroup(value) {
  if (value === null || value === undefined || value === '') return ['any', false];
  if (typeof value !== 'string') return [null, false];
  const v = value.trim().toLowerCase().replace(/'/g, '').replace(/’/g, '');
  if (catalog.GROUPS.includes(v)) return [v, false];
  const g = has(GROUP_LOOKUP, v) ? GROUP_LOOKUP[v] : null;
  if (g === 'kids') return ['any', true];
  if (g === 'elderly' || g === 'any') return ['any', false];
  if (g) return [g, false];
  return [null, false];
}

function bandForAges(lo, hi = null) {
  hi = hi === null ? lo : hi;
  [lo, hi] = [Math.min(lo, hi), Math.max(lo, hi)];
  for (const [band, blo, bhi] of KID_BANDS) if (lo === blo && hi === bhi) return [band, true];
  for (const [band, blo, bhi] of KID_BANDS) if (blo <= lo && hi <= bhi) return [band, true];
  const mid = (lo + hi) / 2;
  let best = null;
  let bestKey = null;
  for (const b of KID_BANDS) {
    const key = [Math.abs(mid - (b[1] + b[2]) / 2), b[1]];
    if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) { best = b; bestKey = key; }
  }
  return [best[0], false];
}

function normSize(value) {
  if (value === null || value === undefined) return [null, null];
  if (typeof value === 'number') value = String(Math.trunc(value));
  if (typeof value !== 'string') return [null, null];
  const v = value.trim().toUpperCase().replace(/ /g, '');
  if (v === '') return [null, null];
  if (['FREE', 'FREESIZE', 'ONESIZE', 'FS'].includes(v)) return [catalog.FREE, null];
  if (catalog.ADULT_SIZES.includes(v)) return [v, null];
  const alias = { SMALL: 'S', MEDIUM: 'M', LARGE: 'L', EXTRALARGE: 'XL', '2XL': 'XXL', XXXL: 'XXL', '3XL': 'XXL', DOUBLEXL: 'XXL' };
  if (has(alias, v)) return [alias[v], null];
  if (v === 'XS') return ['S', 'Size XS is listed as S.'];
  let m = v.match(/^(\d{1,2})(?:-|TO)(\d{1,2})(?:Y|YR|YRS|YEARS?)?$/);
  if (m) return [bandForAges(+m[1], +m[2])[0], null];
  m = v.match(/^(\d{1,2})(?:Y|YR|YRS|YEARS?)$/);
  if (m) return [bandForAges(+m[1])[0], null];
  m = v.match(/^(\d{2})$/);
  if (m && has(CHEST_SIZES, +m[1])) return [CHEST_SIZES[+m[1]], null];
  return [null, null];
}

function normUrgency(value) {
  if (typeof value !== 'string') return 'medium';
  const v = value.trim().toLowerCase();
  if (URGENCIES.includes(v)) return v;
  if (URGENT_RE.test(v)) return 'high';
  if (LOW_RE.test(v)) return 'low';
  return 'medium';
}

function normQty(value) {
  if (typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : null;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (/^\d+$/.test(v)) return parseInt(v, 10);
    if (has(NUM_WORDS, v)) return NUM_WORDS[v];
    if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(v)) return Math.trunc(Number(v));
    return null;
  }
  return null;
}

function defaultSize(group) {
  if (group === 'toddler') return '1-2y';
  if (group === 'boys' || group === 'girls') return '8-10y';
  return 'M';
}

function cleanItem(raw, kind, kidHint = false) {
  const notes = [];
  if (!isPlainObject(raw)) return [null, ["Skipped an item that wasn't readable."]];
  const cat = normCategory(raw.category);
  if (!cat) {
    const what = String(raw.category || 'an item').slice(0, 40);
    return [null, [`Skipped "${what}": it isn't one of the winter items we list.`]];
  }
  let [group, hint] = normGroup(raw.group);
  kidHint = kidHint || hint;
  if (group === null) {
    notes.push(`Didn't recognise who the ${LABEL[cat]} are for, so set it to anyone.`);
    group = 'any';
  }
  let qty = normQty(raw.qty);
  if (qty === null || qty < 1) return [null, [`Skipped ${LABEL[cat]}: the number wasn't clear.`]];
  if (qty > MAX_QTY) {
    notes.push(`${capitalize(label(cat, group))}: ${qty} is more than one listing takes, so set it to ${MAX_QTY}.`);
    qty = MAX_QTY;
  }
  let size;
  if (catalog.FREE_SIZE_CATEGORIES.has(cat)) {
    size = catalog.FREE;
  } else {
    let sizeNote;
    [size, sizeNote] = normSize(raw.size);
    if (sizeNote) notes.push(sizeNote);
    if (size === catalog.FREE) size = null;
    if (size === null) {
      size = kidHint && group === 'any' ? '8-10y' : defaultSize(group);
      notes.push(`No size given for ${label(cat, group)}, so set it to ${size}. Change it if that's wrong.`);
    } else if (kidHint && group === 'any' && catalog.ADULT_SIZES.includes(size)) {
      notes.push(`Kids' sizes go by age, so ${LABEL[cat]} size ${size} was set to 8-10y. Change it if that's wrong.`);
      size = '8-10y';
    }
    if (!catalog.GROUP_SIZES[group].includes(size)) {
      if (size === '1-2y') {
        notes.push(`Size 1-2y is for toddlers, so ${LABEL[cat]} were put under toddlers.`);
        group = 'toddler';
      } else if (catalog.KID_SIZES.includes(size) && ['men', 'women', 'toddler'].includes(group)) {
        notes.push(`Size ${size} is a child's size, so ${LABEL[cat]} were set to any child.`);
        group = 'any';
      } else if (catalog.ADULT_SIZES.includes(size)) {
        const nw = defaultSize(group);
        notes.push(`${capitalize(label(cat, group))} go by age, not size ${size}, so set to ${nw}. Change it if that's wrong.`);
        size = nw;
      } else {
        return [null, [`Skipped ${LABEL[cat]}: size ${size} doesn't fit.`]];
      }
    }
  }
  const item = { category: cat, group, size, qty };
  if (kind === 'needs') item.urgency = normUrgency(raw.urgency);
  return [item, notes];
}

function finish(raws, kind, source, notes) {
  let items = [];
  const outNotes = [...notes];
  const index = new Map();
  for (const raw of raws) {
    let kidHint = false;
    if (isPlainObject(raw)) {
      kidHint = Boolean(raw._kid);
      delete raw._kid;
    }
    const [item, n] = cleanItem(raw, kind, kidHint);
    outNotes.push(...n);
    if (!item) continue;
    const key = `${item.category}|${item.group}|${item.size}`;
    if (index.has(key)) {
      const prev = index.get(key);
      let total = prev.qty + item.qty;
      if (total > MAX_QTY) {
        outNotes.push(`${capitalize(label(item.category, item.group))} added up to ${total}, so set it to ${MAX_QTY}.`);
        total = MAX_QTY;
      }
      prev.qty = total;
      if (kind === 'needs' && URGENCIES.indexOf(item.urgency) < URGENCIES.indexOf(prev.urgency)) prev.urgency = item.urgency;
      continue;
    }
    index.set(key, item);
    items.push(item);
  }
  if (items.length > MAX_ITEMS) {
    outNotes.push(`Kept the first ${MAX_ITEMS} items; add the rest separately.`);
    items = items.slice(0, MAX_ITEMS);
  }
  const seen = new Set();
  const uniq = [];
  for (let n of outNotes) {
    n = [...String(n).trim()].slice(0, 240).join('');
    if (n && !seen.has(n)) { seen.add(n); uniq.push(n); }
  }
  return { items, source, notes: uniq.slice(0, 12) };
}

// --------------------------------------------------------------------------- rules parser

function wordsToDigits(text) {
  const nw = (w) => NUM_WORDS[w.toLowerCase()];
  const alt = Object.keys(NUM_WORDS).join('|');
  let t = text;
  t = t.replace(new RegExp(`\\b(${TENS})[\\s-]+(${UNITS})\\b`, 'gi'), (_, a, b) => String(nw(a) + nw(b)));
  t = t.replace(/\b(?:a\s+)?half\s+(?:a\s+)?dozen\b/gi, '6');
  t = t.replace(/\b(\d+)\s+dozens?\b/gi, (_, a) => String(parseInt(a, 10) * 12));
  t = t.replace(new RegExp(`\\b(${alt})\\s+dozens?\\b`, 'gi'), (_, a) => String(nw(a) * 12));
  t = t.replace(/\b(?:a\s+)?dozens?\b/gi, '12');
  t = t.replace(/\b(\d+)\s+hundred\b/gi, (_, a) => String(parseInt(a, 10) * 100));
  t = t.replace(new RegExp(`\\b(${UNITS})\\s+hundred\\b`, 'gi'), (_, a) => String(nw(a) * 100));
  t = t.replace(/\b(?:a\s+)?hundred\b/gi, '100');
  t = t.replace(/\b(?:a\s+)?couple\s+of\b/gi, '2');
  t = t.replace(/\b(?:a\s+)?pair\s+of\b/gi, '1');
  t = t.replace(new RegExp(`\\b(${alt})\\b`, 'gi'), (_, a) => String(nw(a)));
  return t;
}

const SPLIT_RE = /[,;\n\r]+|\band\b|&|\bplus\b|\balso\b|\.(?=\s|$)|\+/;
const blank = (text, start, end) => text.slice(0, start) + ' '.repeat(end - start) + text.slice(end);
const search = (src, s) => { const m = new RegExp(src).exec(s); return m; };

function scan(segOrig) {
  const orig = segOrig;
  const low = orig.toLowerCase();
  let work = low;
  const info = { cats: [], nums: [], groups: new Set(), age: null, size: null, urgency: null, urgencyPos: null, text: orig.trim(), notes: [] };

  // Urgency (before sizes, so "medium priority" isn't a size).
  let m = URGENT_RE.exec(work);
  if (m) {
    info.urgency = 'high'; info.urgencyPos = m.index;
  } else {
    m = LOW_RE.exec(work) || MEDIUM_RE.exec(work);
    if (m) {
      info.urgency = LOW_RE.test(work) ? 'low' : 'medium';
      info.urgencyPos = m.index;
    }
  }
  for (const mm of [...work.matchAll(/\b(medium|high|low)\s+(priority|urgency)\b|\bthis week\b|\bthis month\b|\bnext month\b/g)]) {
    work = blank(work, mm.index, mm.index + mm[0].length);
  }

  // Ages.
  const agePatterns = [
    '\\b(?:age[sd]?|aged)\\s*(\\d{1,2})\\s*(?:-|to)\\s*(\\d{1,2})(?:\\s*(?:y|yrs?|years?)\\b(?:\\s*old)?)?',
    '\\b(\\d{1,2})\\s*(?:-|to)\\s*(\\d{1,2})\\s*(?:y|yrs?|years?|yo)\\b(?:\\s*old)?',
    '\\bsize\\s*(\\d{1,2})\\s*(?:-|to)\\s*(\\d{1,2})\\b',
    '\\b(?:age[sd]?|aged)\\s*(\\d{1,2})\\b(?:\\s*(?:y|yrs?|years?)\\b(?:\\s*old)?)?',
    '\\b(\\d{1,2})\\s*(?:y|yrs?|years?|yo)\\b(?:\\s*old)?',
  ];
  for (const pat of agePatterns) {
    m = search(pat, work);
    if (m) {
      const lo = parseInt(m[1], 10);
      const hi = m[2] ? parseInt(m[2], 10) : null;
      info.age = [lo, hi];
      work = blank(work, m.index, m.index + m[0].length);
      break;
    }
  }
  if (info.age === null && /\b(boys?|girls?|kids?|child|children|childrens|bachche|makkalu)\b/.test(work)) {
    m = /(?<![\w.])(\d{1,2})\s*-\s*(\d{1,2})(?![\w.])/.exec(work);
    if (m && parseInt(m[1], 10) < parseInt(m[2], 10) && parseInt(m[2], 10) <= 14) {
      info.age = [parseInt(m[1], 10), parseInt(m[2], 10)];
      work = blank(work, m.index, m.index + m[0].length);
    }
  }
  if (info.age === null) {
    m = /\b(\d{1,2})\s*(?:months?|mos?)\b(?:\s*old)?/.exec(work);
    if (m) {
      info.age = ['months', parseInt(m[1], 10)];
      work = blank(work, m.index, m.index + m[0].length);
    }
  }

  // Adult sizes.
  const sizePatterns = [
    ['\\bsize\\s*[:\\-]?\\s*(xxxl|3xl|xxl|2xl|xl|xs|s|m|l)\\b', null],
    ['\\(\\s*(xxxl|3xl|xxl|2xl|xl|xs|s|m|l)\\s*\\)', null],
    ['\\b(xxxl|3xl|xxl|2xl|xl)\\b', null],
    ['\\b(extra[\\s-]?large|double\\s*xl)\\b', null],
    ['\\b(large|small)\\b', null],
    ['\\bmedium\\b(?!\\s*(?:priority|urgency))', 'M'],
    ['\\bsize\\s*[:\\-]?\\s*(\\d{2})\\b', 'chest'],
  ];
  for (const [pat, kind] of sizePatterns) {
    m = search(pat, work);
    if (m) {
      if (kind === 'M') {
        info.size = 'M';
      } else if (kind === 'chest') {
        const n = parseInt(m[1], 10);
        if (has(CHEST_SIZES, n)) info.size = CHEST_SIZES[n];
        else m = null;
      } else {
        const [s] = normSize(m[1].replace(/-/g, '').replace(/ /g, ''));
        if (m[1] === 'xs') info.notes.push('Size XS is listed as S.');
        info.size = s;
      }
      if (m) {
        work = blank(work, m.index, m.index + m[0].length);
        break;
      }
    }
  }
  if (info.size === null) {
    // Upper-case S/M/L standing alone in the original text ("3 jackets L").
    m = /(?<![A-Za-z'])(XS|S|M|L)(?![A-Za-z'])/.exec(orig);
    if (m && !isUpper(orig)) {
      info.size = normSize(m[1])[0];
      work = blank(work, m.index, m.index + m[0].length);
    } else if (m && isUpper(orig) && /\bSIZE\b/.test(orig)) {
      info.size = normSize(m[1])[0];
      work = blank(work, m.index, m.index + m[0].length);
    }
  }
  m = /\bfree\s*size\b|\bone\s*size\b/.exec(work);
  if (m) work = blank(work, m.index, m.index + m[0].length);

  // Categories: drop a category word directly followed by another ("thermal socks").
  const found = [...work.matchAll(new RegExp(CAT_SRC, 'g'))].map((x) => [x.index, x.index + x[0].length, CAT_LOOKUP[x[1]]]);
  const cats = [];
  found.forEach(([s, e, c], i) => {
    const nxt = i + 1 < found.length ? found[i + 1] : null;
    if (nxt && /^\s*$/.test(work.slice(e, nxt[0]))) return;
    cats.push([s, e, c]);
  });
  info.cats = cats;
  for (const [s, e] of found) work = blank(work, s, e);

  // Groups.
  for (const g of [...work.matchAll(new RegExp(GROUP_SRC, 'g'))]) {
    info.groups.add(GROUP_LOOKUP[g[1]]);
    work = blank(work, g.index, g.index + g[0].length);
  }

  // Quantities: plain numbers, "x 3", and "a/an" before an item.
  for (const q of work.matchAll(/(?<![\w.])(\d{1,5})(?![\w.])|\bx\s*(\d{1,4})\b|\b(\d{1,4})\s*x\b/g)) {
    const n = q[1] || q[2] || q[3];
    info.nums.push([q.index, parseInt(n, 10)]);
  }
  if (!info.nums.length) {
    m = /\b(a|an|ek|single)\b/.exec(work);
    if (m && cats.length) info.nums.push([m.index, 1]);
  }
  return info;
}

function resolveGroup(groups, age) {
  let note = null;
  let size = null;
  let kid = ['boys', 'girls', 'kids', 'toddler'].some((g) => groups.has(g));
  if (age !== null) {
    if (age[0] === 'months') {
      const months = age[1];
      size = months <= 24 ? '1-2y' : months <= 48 ? '2-4y' : null;
      if (size === null) size = bandForAges(Math.floor(months / 12))[0];
      kid = true;
    } else {
      const [lo, hi] = age;
      const top = hi !== null ? hi : lo;
      if (top > 14) {
        note = 'Ages over 14 take adult sizes; pick S to XXL.';
      } else {
        let exact;
        [size, exact] = bandForAges(lo, hi);
        kid = true;
        if (!exact) {
          const shown = hi !== null ? `${lo}-${hi}` : `${lo}`;
          note = `Age ${shown} was put in the nearest band, ${size}.`;
        }
      }
    }
  }
  let group;
  const boyOrGirl = groups.has('boys') || groups.has('girls');
  if (groups.has('toddler') && !boyOrGirl) {
    group = 'toddler';
    if (size && !catalog.GROUP_SIZES.toddler.includes(size)) group = 'any';
  } else if (groups.has('boys') && !groups.has('girls')) group = 'boys';
  else if (groups.has('girls') && !groups.has('boys')) group = 'girls';
  else if (boyOrGirl || groups.has('kids')) group = 'any';
  else if (groups.has('men') && !groups.has('women') && !kid) group = 'men';
  else if (groups.has('women') && !groups.has('men') && !kid) group = 'women';
  else group = 'any';
  if (size === '1-2y' && ['boys', 'girls', 'any'].includes(group)) group = 'toddler';
  return [group, kid, size, note];
}

function pySplit(text) {
  // re.split without capture groups: same as String.split, then drop blanks.
  return text.split(new RegExp(SPLIT_RE.source, 'g')).filter((p) => p && p.trim());
}

function rulesParse(text, kind) {
  const notes = [];
  if (!text || !text.trim()) return [[], ['There was no text to read.']];
  let norm = text.replaceAll('’', "'").replaceAll('–', '-').replaceAll('—', '-');
  norm = norm.replace(/(\w)'s\b/g, '$1s');
  norm = norm.replace(/(\w)s'(?=\s|$)/g, '$1s');
  norm = norm.replace(/(?<=\d),(?=\d{3}\b)/g, '');
  const base = wordsToDigits(norm);

  const pieces = pySplit(base);
  let scans = pieces.map(scan);

  // Merge segments with no item.
  const merged = [];
  let i = 0;
  let carry = '';
  while (i < scans.length) {
    let s = scans[i];
    const textI = carry ? `${carry} ${pieces[i]}`.trim() : pieces[i];
    if (carry) {
      s = scan(textI);
      carry = '';
    }
    if (!s.cats.length) {
      const nxt = i + 1 < scans.length ? scans[i + 1] : null;
      if (s.nums.length) {
        if (nxt && nxt.cats.length && !nxt.nums.length) carry = textI;
        else notes.push(`Skipped "${[...s.text].slice(0, 40).join('')}": it isn't one of the winter items we list.`);
      } else if (merged.length) {
        merged[merged.length - 1] = `${merged[merged.length - 1]} ${textI}`;
      } else if (nxt) {
        carry = textI;
      }
      i += 1;
      continue;
    }
    merged.push(textI);
    i += 1;
  }
  if (!merged.length) return [[], [...notes, 'Couldn\'t find any warm clothes in that text. Try "12 jackets size L".']];

  // Split segments that name two items ("12 jackets 15 sweaters").
  const final = [];
  for (const seg of merged) {
    const s = scan(seg);
    if (s.cats.length <= 1) { final.push(seg); continue; }
    const cuts = [0];
    for (let j = 1; j < s.cats.length; j++) {
      const prevEnd = s.cats[j - 1][1];
      const thisStart = s.cats[j][0];
      const between = s.nums.filter(([p]) => prevEnd <= p && p < thisStart).map(([p]) => p);
      cuts.push(between.length ? between[0] : thisStart);
    }
    cuts.push(seg.length);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const part = seg.slice(cuts[k], cuts[k + 1]);
      if (part.trim()) final.push(part);
    }
  }
  scans = final.map(scan);

  let globalUrgency = null;
  const first = scans[0];
  if (first.urgency && first.cats.length && first.urgencyPos < first.cats[0][0]) globalUrgency = first.urgency;
  if (/\b(all|everything|these|everything is|all of them)\b[^.]*\b(urgent|urgently|asap)\b/.test(text.toLowerCase())) globalUrgency = 'high';

  const raws = [];
  for (const s of scans) {
    if (!s.cats.length) continue;
    notes.push(...s.notes);
    const [catStart, , cat] = s.cats[0];
    const before = s.nums.filter(([p]) => p < catStart).map(([, n]) => n);
    const after = s.nums.filter(([p]) => p >= catStart).map(([, n]) => n);
    let qty;
    if (before.length) qty = before[before.length - 1];
    else if (after.length) qty = after[0];
    else {
      qty = 1;
      notes.push(`No number given for ${LABEL[cat]}, so set it to 1. Change it if that's wrong.`);
    }
    const [group, kid, ageSize, note] = resolveGroup(s.groups, s.age);
    if (note && !catalog.FREE_SIZE_CATEGORIES.has(cat)) notes.push(note);
    let size = ageSize || s.size;
    if (catalog.FREE_SIZE_CATEGORIES.has(cat)) size = catalog.FREE;
    const raw = { category: cat, group, size, qty, _kid: kid };
    if (kind === 'needs') raw.urgency = s.urgency || globalUrgency || 'medium';
    raws.push(raw);
  }
  return [raws, notes];
}

export function rulesParseNeeds(text) {
  const [raws, notes] = rulesParse(text, 'needs');
  return finish(raws, 'needs', 'rules', notes);
}

export function rulesParseDonation(text) {
  const [raws, notes] = rulesParse(text, 'donation');
  return finish(raws, 'donation', 'rules', notes);
}

/** ai.parse_needs with no model configured. */
export const parseNeeds = (text) => rulesParseNeeds(text);

/** ai.parse_donation with no model configured (photos can't be read here). */
export function parseDonation({ text, imageBase64 } = {}) {
  text = typeof text === 'string' && text.trim() ? text : null;
  const preNotes = [];
  let imageOk = false;
  if (imageBase64) {
    imageOk = typeof imageBase64 === 'string' && decodeImage(imageBase64);
    if (!imageOk) preNotes.push("Couldn't read that photo. Try another one, or describe what you have.");
  }
  if (!text) {
    if (imageOk) {
      preNotes.push('Reading photos needs the AI, which is off here. Describe what you have, like "3 jackets size L, 2 blankets".');
    }
    return { items: [], source: 'rules', notes: preNotes.length ? preNotes : ['Describe what you have, like "3 jackets size L, 2 blankets".'] };
  }
  const out = rulesParseDonation(text);
  out.notes = [...preNotes, ...out.notes];
  return out;
}

function decodeImage(b64) {
  let data = b64.trim();
  if (data.startsWith('data:') && data.includes(',')) data = data.slice(data.indexOf(',') + 1);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 !== 0) return false;
  try {
    return atob(data).length > 0;
  } catch {
    return false;
  }
}
