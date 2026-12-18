// Port of backend/src/store.py MemoryStore. JavaScript runs one handler step at a time, so every
// method below is atomic by itself (the Python version uses a lock for the same guarantee).
// State is plain JSON so it can be saved to localStorage as is.
import { deepCopy, nowTs } from './util.js';

export class Conflict extends Error {
  constructor(message, remaining = null) {
    super(message);
    this.remaining = remaining;
  }
}

export class NotFound extends Error {}

export const SETTLED = ['received', 'released', 'expired'];
export const CLOSED_MSG = 'This home has closed this need. 0 left.';
export const RACE_MSG = 'Someone pledged first. Fewer pieces are still needed.';
const PROTECTED = new Set(['pledgeId', 'code', 'receiverId', 'needId', 'qty', 'status', 'settledAt', 'receivedAt',
  'createdAt', 'PK', 'SK', 'GSI1PK', 'GSI1SK', 'type', 'itemType']);

function checkExtra(extra) {
  extra = { ...(extra || {}) };
  const bad = Object.keys(extra).filter((k) => PROTECTED.has(k)).sort();
  if (bad.length) throw new Error(`settle_pledge cannot set ${JSON.stringify(bad)}`);
  return extra;
}

function needStatus(need) {
  if (need.received >= need.needed) return 'fulfilled';
  return need.status === 'closed' ? 'closed' : 'open';
}

const byCreatedDesc = (a, b) => b.createdAt - a.createdAt;

export class MemoryStore {
  constructor(state) {
    const s = state || {};
    this.receivers = s.receivers || {};
    this.needs = s.needs || {};
    this.pledges = s.pledges || {};
    this.onChange = null;
  }

  toJSON() {
    return { receivers: this.receivers, needs: this.needs, pledges: this.pledges };
  }

  _changed() {
    if (this.onChange) this.onChange();
  }

  // homes
  putReceiver(r) {
    this.receivers[r.receiverId] = deepCopy(r);
    this._changed();
    return r;
  }

  listReceivers(city) {
    return Object.values(this.receivers).filter((r) => !city || r.city === city).map(deepCopy);
  }

  getReceiver(rid) {
    if (!Object.prototype.hasOwnProperty.call(this.receivers, rid)) throw new NotFound('home not found');
    return deepCopy(this.receivers[rid]);
  }

  updateReceiver(rid, fields) {
    if (!Object.prototype.hasOwnProperty.call(this.receivers, rid)) throw new NotFound('home not found');
    Object.assign(this.receivers[rid], deepCopy(fields));
    this._changed();
    return deepCopy(this.receivers[rid]);
  }

  // needs
  putNeed(n) {
    this.needs[n.needId] = deepCopy(n);
    this._changed();
    return n;
  }

  listNeeds({ city, receiverId } = {}) {
    const out = [];
    for (const n of Object.values(this.needs)) {
      if (receiverId && n.receiverId !== receiverId) continue;
      if (city && n.city !== city) continue;
      out.push(deepCopy(n));
    }
    return out.sort(byCreatedDesc);
  }

  _need(rid, nid) {
    const n = Object.prototype.hasOwnProperty.call(this.needs, nid) ? this.needs[nid] : null;
    if (!n || n.receiverId !== rid) throw new NotFound('need not found');
    return n;
  }

  getNeed(rid, nid) {
    return deepCopy(this._need(rid, nid));
  }

  setNeedStatus(rid, nid, status) {
    const n = this._need(rid, nid);
    if (n.status === 'fulfilled') throw new Conflict('This need is already fulfilled.');
    n.status = status;
    n.updatedAt = nowTs();
    this._changed();
    return deepCopy(n);
  }

  // pledges
  createPledge(p) {
    const n = this._need(p.receiverId, p.needId);
    if (n.status !== 'open') throw new Conflict(CLOSED_MSG, 0);
    if (n.remaining < p.qty) throw new Conflict(RACE_MSG, n.remaining);
    n.remaining -= p.qty;
    n.pledged += p.qty;
    n.updatedAt = nowTs();
    this.pledges[p.pledgeId] = deepCopy(p);
    this._changed();
    return [deepCopy(p), deepCopy(n)];
  }

  listPledges({ receiverId, status } = {}) {
    return Object.values(this.pledges)
      .filter((p) => (!receiverId || p.receiverId === receiverId) && (!status || p.status === status))
      .map(deepCopy)
      .sort(byCreatedDesc);
  }

  getPledge(rid, pid) {
    const p = Object.prototype.hasOwnProperty.call(this.pledges, pid) ? this.pledges[pid] : null;
    if (!p || p.receiverId !== rid) throw new NotFound('pledge not found');
    return deepCopy(p);
  }

  /** pledged -> received | released | expired, updating the need's counts. */
  settlePledge(rid, pid, newStatus, extra) {
    if (!SETTLED.includes(newStatus)) throw new Error(newStatus);
    extra = checkExtra(extra);
    const p = Object.prototype.hasOwnProperty.call(this.pledges, pid) ? this.pledges[pid] : null;
    if (!p || p.receiverId !== rid) throw new NotFound('pledge not found');
    if (p.status !== 'pledged') throw new Conflict(`This pledge is already ${p.status}.`);
    const n = this.needs[p.needId];
    n.pledged -= p.qty;
    if (newStatus === 'received') n.received += p.qty;
    else n.remaining += p.qty;
    n.status = needStatus(n);
    n.updatedAt = nowTs();
    const t = nowTs();
    Object.assign(p, deepCopy(extra));
    p.status = newStatus;
    p.settledAt = t;
    if (newStatus === 'received') p.receivedAt = t;
    this._changed();
    return [deepCopy(p), deepCopy(n)];
  }
}
