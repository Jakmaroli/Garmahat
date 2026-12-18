const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_NAME = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };

/** "16:00" -> "4 pm", "10:30" -> "10:30 am". Anything that isn't a time gives null. */
export function time12(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return min ? `${h % 12 || 12}:${m[2]} ${h >= 12 ? 'pm' : 'am'}` : `${h % 12 || 12} ${h >= 12 ? 'pm' : 'am'}`;
}

/** ["Mon","Tue","Wed"] -> "Monday to Wednesday"; ["Mon","Wed"] -> "Monday and Wednesday". */
function daysText(days) {
  const names = WEEK.filter((d) => days.includes(d));
  if (!names.length) return null;
  if (names.length === 7) return 'every day';
  const first = WEEK.indexOf(names[0]);
  const run = names.length >= 3 && names.every((d, i) => WEEK.indexOf(d) === first + i);
  if (run) return `${DAY_NAME[names[0]]} to ${DAY_NAME[names[names.length - 1]]}`;
  const full = names.map((d) => DAY_NAME[d]);
  return full.length === 1 ? full[0] : `${full.slice(0, -1).join(', ')} and ${full[full.length - 1]}`;
}

/**
 * "Monday to Saturday, 10 am to 6 pm" from a home's dropoffHours, or null when any part is missing
 * or unreadable. Nothing is filled in: a home that hasn't said its hours shows none.
 */
export function dropoffHoursText(hours) {
  if (!hours || !Array.isArray(hours.days)) return null;
  const days = daysText(hours.days);
  const from = time12(hours.from);
  const to = time12(hours.to);
  if (!days || !from || !to) return null;
  return `${days}, ${from} to ${to}`;
}
