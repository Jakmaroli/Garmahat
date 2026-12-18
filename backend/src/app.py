"""HTTP API for Garmahat. One Lambda behind an API Gateway HTTP API (payload v2.0).

Run locally with ../local_server.py (same handler, in-memory store).
Routes are listed in docs/SPEC.md.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time

import catalog
import geo
import matching
import photos
import weather
from store import Conflict, MemoryStore, NotFound, new_id, now_ts, pledge_code

_STORE = None


def get_store():
    global _STORE
    if _STORE is None:
        table = os.environ.get("TABLE_NAME")
        if table:
            from store import DynamoStore

            _STORE = DynamoStore(table)
        else:
            _STORE = MemoryStore()
            if os.environ.get("SEED", "1") == "1":
                import seed

                seed.load(_STORE)
    return _STORE


def set_store(store):
    global _STORE
    _STORE = store


# ------------------------------------------------------------------ helpers


class HttpError(Exception):
    def __init__(self, status, message, **extra):
        super().__init__(message)
        self.status, self.message, self.extra = status, message, extra


def _cors():
    return {
        "access-control-allow-origin": os.environ.get("ALLOW_ORIGIN", "*"),
        "access-control-allow-headers": "content-type,x-home-key,x-admin-key",
        "access-control-allow-methods": "GET,POST,PATCH,PUT,OPTIONS",
    }


def resp(status, body):
    return {
        "statusCode": status,
        "headers": {"content-type": "application/json", **_cors()},
        "body": json.dumps(body),
    }


def resp_binary(status, data, content_type, cache="private, max-age=3600"):
    """Binary body for API Gateway HTTP API / local_server: base64 + isBase64Encoded."""
    return {
        "statusCode": status,
        "headers": {"content-type": content_type, "cache-control": cache, **_cors()},
        "body": base64.b64encode(data).decode("ascii"),
        "isBase64Encoded": True,
    }


def hash_key(key):
    return hashlib.sha256(key.encode()).hexdigest()


PRIVATE_RECEIVER_FIELDS = ("keyHash", "phone", "codeAttempts", "codeWindowStart")


def public_receiver(r):
    out = {k: v for k, v in r.items() if k not in PRIVATE_RECEIVER_FIELDS}
    out["verified"] = bool(r.get("verified"))
    out["darpanId"] = r.get("darpanId") or None
    return out


def public_pledge(p):
    """What a donor (with the code) or a public page may see."""
    hidden = {"donorPhone", "pickupAddress", "photoKey"}
    out = {k: v for k, v in p.items() if k not in hidden}
    out["hasPhoto"] = bool(p.get("photoKey"))
    return out


def home_pledge(p):
    """A pledge as the home sees it (everything, plus a photo link when there is one)."""
    out = dict(p)
    out.pop("code", None)  # only the donor holds the code, so a code at handover proves the donor was there
    if p.get("photoKey"):
        out["photoUrl"] = photos.read_url(p["photoKey"])
    return out


def receipt_for(p, home):
    """Proof of delivery. Only for pledges the home has confirmed as received."""
    if p.get("status") != "received":
        return None
    out = {
        "pledgeId": p["pledgeId"], "code": p["code"], "donorName": p.get("donorName"),
        "receivedAt": p.get("receivedAt") or p.get("settledAt"),
        "homeName": home.get("name") or p.get("homeName"), "homeVerified": bool(home.get("verified")),
        "city": home.get("city"), "locality": home.get("locality"),
        "qty": p["qty"], "category": p["category"], "group": p["group"], "size": p["size"],
        "condition": p.get("condition"), "confirmedBy": p.get("confirmedBy", "code"),
    }
    if home.get("darpanId"):
        out["darpanId"] = home["darpanId"]
    if p.get("photoKey"):
        url = photos.read_url(p["photoKey"])
        if url:
            out["photoUrl"] = url
    return out


DARPAN_RE = re.compile(r"^[A-Z]{2}/\d{4}/\d{7}$")


def clean_darpan(v):
    """NGO Darpan unique ID, e.g. KA/2019/0123456. Accepts spaces, '-' or '\\' as separators."""
    if v is None or (isinstance(v, str) and not v.strip()):
        return None
    if not isinstance(v, str) or len(v) > 40:
        raise HttpError(400, "Enter the NGO Darpan ID like KA/2019/0123456.")
    norm = re.sub(r"\s*[/\\-]\s*", "/", v.strip().upper())
    norm = re.sub(r"\s+", "", norm)
    if not DARPAN_RE.match(norm):
        raise HttpError(400, "Enter the NGO Darpan ID like KA/2019/0123456.")
    return norm


def _str(body, key, required=True, max_len=200):
    v = body.get(key)
    if v is None or (isinstance(v, str) and not v.strip()):
        if required:
            raise HttpError(400, f"'{key}' is required")
        return None
    if not isinstance(v, str):
        raise HttpError(400, f"'{key}' must be text")
    v = v.strip()
    if len(v) > max_len:
        raise HttpError(400, f"'{key}' is too long")
    return v


def _int(body, key, lo, hi):
    v = body.get(key)
    try:
        v = int(v)
    except (TypeError, ValueError):
        raise HttpError(400, f"'{key}' must be a whole number")
    if not lo <= v <= hi:
        raise HttpError(400, f"'{key}' must be between {lo} and {hi}")
    return v


def _choice(body, key, options, default=None):
    v = body.get(key, default)
    if v not in options:
        raise HttpError(400, f"'{key}' must be one of: {', '.join(options)}")
    return v


SIZED_PLURAL = {"jacket": "jackets", "sweater": "sweaters", "hoodie": "hoodies", "thermal": "thermals"}


def validate_item(body, max_qty=500, label="item"):
    """Shared by needs and donor items: category, group, size, qty."""
    if not isinstance(body, dict):
        raise HttpError(400, f"Each {label} must be an object like "
                             '{"category": "jacket", "group": "men", "size": "L", "qty": 2}')
    category = _choice(body, "category", catalog.CATEGORIES)
    group = _choice(body, "group", catalog.GROUPS)
    if category in catalog.FREE_SIZE_CATEGORIES:
        size = catalog.FREE
    else:
        # "Free" is not a size for jackets, sweaters, hoodies or thermals: it would match every size.
        if body.get("size") in (None, "", catalog.FREE):
            raise HttpError(400, f"Pick a size for {SIZED_PLURAL.get(category, category)}.")
        size = _choice(body, "size", catalog.GROUP_SIZES[group])
    qty = _int(body, "qty", 1, max_qty)
    return {"category": category, "group": group, "size": size, "qty": qty}


PHONE_RE = re.compile(r"^\+?[0-9 ]{10,15}$")


def check_home_key(event, store, rid):
    key = (event.get("headers") or {}).get("x-home-key", "")
    home = store.get_receiver(rid)
    if not key or not hmac.compare_digest(hash_key(key), home.get("keyHash", "")):
        raise HttpError(401, "This home's key is missing or wrong.")
    return home


def throttle_code_attempts(store, rid):
    """Count one try at a donor's code and refuse once a home has used its tries.

    Pledge codes are 4 digits, so without this a home (or anyone holding its key) could try
    all 10,000 and confirm handovers that never happened. Call after check_home_key, so
    strangers can't lock a home out. The try is counted before the code is compared.
    """
    allowed, retry_after = store.register_code_attempt(rid)
    if not allowed:
        minutes = max(1, -(-retry_after // 60))
        raise HttpError(429, f"Too many wrong codes. Wait about {minutes} minute{'s' if minutes != 1 else ''} "
                             "and ask the donor to read the code again.", retryAfter=retry_after)


def need_view(need, receivers_by_id):
    r = receivers_by_id.get(need["receiverId"])
    out = dict(need)
    if r:
        out["receiver"] = {k: r[k] for k in ("receiverId", "name", "type", "city", "locality", "lat", "lng",
                                               "verified") if k in r}
    return out


# ------------------------------------------------------------------ routes


def r_meta(store, event, body, params):
    import ai
    return 200, {
        "receiverTypes": catalog.RECEIVER_TYPES,
        "categories": catalog.CATEGORIES,
        "freeSizeCategories": sorted(catalog.FREE_SIZE_CATEGORIES),
        "groups": catalog.GROUPS,
        "groupSizes": catalog.GROUP_SIZES,
        "conditions": catalog.CONDITIONS,
        "urgency": list(catalog.URGENCY),
        "cities": {c: sorted(locs) for c, locs in geo.LOCALITIES.items()},
        "locationProvider": "amazon-location" if os.environ.get("USE_AMAZON_LOCATION") == "1" else "built-in",
        # Reading a photo of a pile needs Bedrock; the simple parser only reads text.
        "aiPhotos": ai.bedrock_enabled(),
    }


def _impact(homes, needs, pledges):
    """Honest counts straight from the store: nothing estimated or padded."""
    return {
        "homes": len(homes),
        "openNeeds": sum(1 for n in needs if n["status"] == "open" and n["remaining"] > 0),
        "piecesNeeded": sum(n["needed"] for n in needs if n["status"] != "closed"),
        "stillNeeded": sum(n["remaining"] for n in needs if n["status"] == "open"),
        "pledged": sum(n["pledged"] for n in needs),
        "received": sum(n["received"] for n in needs),
        "deliveredPledges": sum(1 for p in pledges if p.get("status") == "received"),
    }


def r_stats(store, event, body, params):
    """Overall counts (for ?city=, that city's) plus a per-city breakdown in `cities`.

    Old key names (piecesStillNeeded, piecesPledged, piecesReceived) are kept as aliases.
    """
    city = (event.get("queryStringParameters") or {}).get("city")
    needs = store.list_needs(city=city)
    homes = store.list_receivers(city=city)
    home_city = {r["receiverId"]: r.get("city") for r in homes}
    pledges = [p for p in store.list_pledges(status="received") if p["receiverId"] in home_city]
    out = _impact(homes, needs, pledges)
    out["cities"] = {
        c: _impact([r for r in homes if r.get("city") == c],
                   [n for n in needs if n.get("city") == c],
                   [p for p in pledges if home_city.get(p["receiverId"]) == c])
        for c in sorted({r.get("city") for r in homes if r.get("city")})
    }
    out.update(piecesStillNeeded=out["stillNeeded"], piecesPledged=out["pledged"],
               piecesReceived=out["received"])
    out["tonight"] = _tonight(store)
    return 200, out


def _tonight(store):
    """Tonight's forecast lows, as stored by the nightly job. Never blocks a request."""
    try:
        return weather.public_view(store.list_weather())
    except Exception as exc:  # an old table without the records, or a read problem
        print({"weather": "could not read stored forecast", "error": type(exc).__name__})
        return {"coldAtOrBelowC": weather.cold_threshold(), "cities": {}}


def r_geocode(store, event, body, params):
    q = event.get("queryStringParameters") or {}
    hit = geo.geocode(q.get("q", ""), q.get("city"))
    if not hit:
        raise HttpError(404, "We couldn't find that place. Try a nearby locality name.")
    return 200, hit


def r_list_receivers(store, event, body, params):
    city = (event.get("queryStringParameters") or {}).get("city")
    return 200, [public_receiver(r) for r in store.list_receivers(city=city)]


def r_create_receiver(store, event, body, params):
    name = _str(body, "name", max_len=80)
    rtype = _choice(body, "type", catalog.RECEIVER_TYPES)
    city = _choice(body, "city", list(geo.LOCALITIES))
    locality = _str(body, "locality", max_len=60)
    address = _str(body, "address", max_len=200)
    phone = _str(body, "phone", max_len=20)
    if not PHONE_RE.match(phone):
        raise HttpError(400, "Enter a 10 digit phone number.")
    about = _str(body, "about", required=False, max_len=300) or ""
    darpan_id = clean_darpan(body.get("darpanId"))
    hours = body.get("dropoffHours") or {}
    if not isinstance(hours, dict):
        raise HttpError(400, 'dropoffHours must be an object like {"days": ["Mon"], "from": "10:00", "to": "18:00"}')
    days = hours.get("days") or ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
    if not isinstance(days, list) or not all(d in DAYS for d in days):
        raise HttpError(400, "dropoffHours.days must be day names like Mon, Tue")
    start, end = hours.get("from", "10:00"), hours.get("to", "18:00")
    if not (TIME_RE.match(str(start)) and TIME_RE.match(str(end)) and start < end):
        raise HttpError(400, "Drop-off hours must look like 10:00 to 18:00")
    point = None
    if body.get("lat") is not None and body.get("lng") is not None:
        try:
            point = (float(body["lat"]), float(body["lng"]))
        except (TypeError, ValueError):
            raise HttpError(400, "lat and lng must be numbers")
    if not point:
        point = geo.locality_point(city, locality)
    if not point:
        # The point is saved on the home, so Amazon Location needs IntendedUse=Storage.
        hit = geo.geocode(f"{address}, {locality}", city, persist=True)
        if hit:
            point = (hit["lat"], hit["lng"])
    if not point:
        raise HttpError(400, "We couldn't place this address on the map. Pick a locality from the list.")
    key = secrets.token_urlsafe(18)
    r = {
        "receiverId": new_id("home"), "name": name, "type": rtype, "city": city, "locality": locality,
        "address": address, "phone": phone, "about": about, "lat": point[0], "lng": point[1],
        "dropoffHours": {"days": days, "from": start, "to": end},
        "darpanId": darpan_id, "verified": False, "createdAt": now_ts(), "keyHash": hash_key(key),
    }
    store.put_receiver(r)
    return 201, {"receiver": public_receiver(r), "homeKey": key}


def r_get_receiver(store, event, body, params):
    r = store.get_receiver(params["rid"])
    needs = store.list_needs(receiver_id=r["receiverId"])
    return 200, {**public_receiver(r), "needs": needs}


def r_home_login(store, event, body, params):
    rid = _str(body, "receiverId")
    key = _str(body, "homeKey")
    try:
        home = store.get_receiver(rid)
    except NotFound:
        raise HttpError(401, "That home ID or key doesn't match.")
    if not hmac.compare_digest(hash_key(key), home.get("keyHash", "")):
        raise HttpError(401, "That home ID or key doesn't match.")
    return 200, {"ok": True, "receiver": public_receiver(home)}


def r_list_needs(store, event, body, params):
    q = event.get("queryStringParameters") or {}
    receivers = {r["receiverId"]: r for r in store.list_receivers()}
    out = []
    for n in store.list_needs(city=q.get("city")):
        if q.get("status", "open") != "all" and (n["status"] != "open" or n["remaining"] <= 0):
            continue
        if q.get("category") and n["category"] != q["category"]:
            continue
        if q.get("group") and n["group"] != q["group"]:
            continue
        r = receivers.get(n["receiverId"])
        if q.get("type") and (not r or r["type"] != q["type"]):
            continue
        out.append(need_view(n, receivers))
    urgency_rank = {"high": 0, "medium": 1, "low": 2}
    out.sort(key=lambda n: (urgency_rank.get(n.get("urgency"), 3), -n["createdAt"]))
    return 200, out


def r_create_need(store, event, body, params):
    home = check_home_key(event, store, params["rid"])
    item = validate_item(body)
    urgency = _choice(body, "urgency", list(catalog.URGENCY), "medium")
    note = _str(body, "note", required=False, max_len=200) or ""
    t = now_ts()
    need = {
        "needId": new_id("need"), "receiverId": home["receiverId"], "city": home["city"],
        "category": item["category"], "group": item["group"], "size": item["size"],
        "needed": item["qty"], "remaining": item["qty"], "pledged": 0, "received": 0,
        "urgency": urgency, "note": note, "status": "open", "createdAt": t, "updatedAt": t,
    }
    store.put_need(need)
    return 201, need


def r_create_needs_bulk(store, event, body, params):
    """Post several needs at once (used after the AI note parser)."""
    check_home_key(event, store, params["rid"])
    items = body.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 20:
        raise HttpError(400, "'items' must be a list of 1 to 20 needs")
    if not all(isinstance(it, dict) for it in items):
        raise HttpError(400, "Each need in 'items' must be an object with category, group, size and qty")
    created = []
    for it in items:
        created.append(r_create_need(store, event, it, params)[1])
    return 201, created


def r_update_need(store, event, body, params):
    check_home_key(event, store, params["rid"])
    status = _choice(body, "status", ["open", "closed"])
    try:
        need = store.set_need_status(params["rid"], params["nid"], status)
    except Conflict as e:
        raise HttpError(409, str(e))
    return 200, need


def r_match(store, event, body, params):
    items = body.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 20:
        raise HttpError(400, "'items' must be a list of 1 to 20 things you have")
    clean = [validate_item(i, max_qty=200, label="thing in 'items'") for i in items]
    origin = body.get("origin") or {}
    if not isinstance(origin, dict):
        raise HttpError(400, "'origin' must be an object: {city, locality} or {lat, lng}")
    if "lat" in origin and "lng" in origin:
        try:
            point = (float(origin["lat"]), float(origin["lng"]))
        except (TypeError, ValueError):
            raise HttpError(400, "origin lat/lng must be numbers")
    else:
        point = geo.locality_point(origin.get("city"), origin.get("locality"))
        if not point:
            raise HttpError(400, "Tell us where you are: pick a city and locality.")
    raw_radius = body.get("radiusKm")
    if raw_radius in (None, ""):
        radius = 15.0
    else:
        try:
            if isinstance(raw_radius, bool):
                raise ValueError
            radius = float(raw_radius)
        except (TypeError, ValueError):
            raise HttpError(400, "'radiusKm' must be a number of kilometres")
        if radius != radius or radius in (float("inf"), float("-inf")):
            raise HttpError(400, "'radiusKm' must be a number of kilometres")
    radius = max(1.0, min(radius, 50.0))
    results = matching.match(store.list_needs(), store.list_receivers(), clean, point, radius_km=radius)
    for group in results:
        for m in group["matches"]:
            m["receiver"] = public_receiver(m["receiver"])
    return 200, {"origin": {"lat": point[0], "lng": point[1]}, "radiusKm": radius, "results": results}


# One donor can hold only part of a need open at a time. Without this, a single person could
# pledge a need down to zero again and again and keep real donors off it until the slots expire.
# Generous on purpose: it stops repeat claiming, not a donor who genuinely has a boot full of
# jackets. Someone determined can still use another phone number, and the app doesn't pretend
# otherwise: this raises the cost, it doesn't remove it.
MAX_OPEN_PLEDGES_PER_NEED = 3
MIN_OPEN_PIECES_PER_NEED = 5


def open_piece_limit(needed):
    """The most pieces one phone number may hold open on a need of this size."""
    return max(-(-int(needed) // 2), MIN_OPEN_PIECES_PER_NEED)


def check_donor_hold(store, rid, nid, phone, qty, needed):
    """Refuse a pledge that would put this phone number over its share of one need."""
    mine = [p for p in store.list_pledges(receiver_id=rid, status="pledged")
            if p.get("needId") == nid and p.get("donorPhone") == phone]
    if len(mine) >= MAX_OPEN_PLEDGES_PER_NEED:
        raise HttpError(409, f"You already have {len(mine)} pledges on the way for this need. "
                             "Hand those over first, or cancel one from My pledges.",
                        openPledges=len(mine))
    limit = open_piece_limit(needed)
    held = sum(int(p.get("qty", 0)) for p in mine)
    if held + qty > limit:
        left = max(limit - held, 0)
        raise HttpError(409, f"One donor can have {limit} of this need on the way at a time, and you "
                             f"already have {held}. Pledge {left} or fewer, or hand over what you have first."
                        if held else
                        f"One donor can have {limit} of this need on the way at a time, so other people "
                        "can help too. Pledge fewer, or come back once these are handed over.",
                        openPieces=held, openPieceLimit=limit)


def r_create_pledge(store, event, body, params):
    rid = _str(body, "receiverId")
    nid = _str(body, "needId")
    need = store.get_need(rid, nid)
    home = store.get_receiver(rid)
    if need["status"] != "open":
        raise HttpError(409, "This home has closed this need. 0 left.", remaining=0)
    qty = _int(body, "qty", 1, 200)
    condition = _choice(body, "condition", catalog.CONDITIONS, "gently_used")
    donor_name = _str(body, "donorName", max_len=60)
    donor_phone = _str(body, "donorPhone", max_len=20)
    if not PHONE_RE.match(donor_phone):
        raise HttpError(400, "Enter a 10 digit phone number so the home can reach you.")
    handover = _choice(body, "handover", ["dropoff", "pickup"], "dropoff")
    pickup_address = None
    if handover == "pickup":
        pickup_address = _str(body, "pickupAddress", max_len=200)
    slot_start = _int(body, "slotStart", 0, 2 ** 40)
    slot_end = _int(body, "slotEnd", 0, 2 ** 40)
    t = now_ts()
    if not (t - 3600 <= slot_start < slot_end <= t + 8 * 86400):
        raise HttpError(400, "Pick a time slot within the next 7 days.")
    check_donor_hold(store, rid, nid, donor_phone, qty, need["needed"])
    p = {
        "pledgeId": new_id("pl"), "code": pledge_code(), "receiverId": rid, "needId": nid,
        "homeName": home["name"], "category": need["category"], "group": need["group"], "size": need["size"],
        "qty": qty, "condition": condition, "donorName": donor_name, "donorPhone": donor_phone,
        "handover": handover, "pickupAddress": pickup_address, "slotStart": slot_start, "slotEnd": slot_end,
        "status": "pledged", "createdAt": t,
    }
    try:
        pledge, need = store.create_pledge(p)
    except Conflict as e:
        raise HttpError(409, str(e), remaining=e.remaining)
    return 201, {"pledge": public_pledge(pledge), "need": need}


def _norm_code(code):
    code = (code or "").strip().upper().replace(" ", "") if isinstance(code, str) else ""
    if code and not code.startswith("WM-"):
        code = "WM-" + code
    return code


def _donor_pledge(store, params, code):
    p = store.get_pledge(params["rid"], params["pid"])
    code = _norm_code(code)
    # Compare bytes: compare_digest raises TypeError on non-ASCII str.
    if not code or not hmac.compare_digest(code.encode("utf-8"), str(p["code"]).encode("utf-8")):
        raise HttpError(403, "That pledge code doesn't match.")
    return p


def _donor_view(p, home):
    out = {"pledge": public_pledge(p), "receiver": public_receiver(home)}
    receipt = receipt_for(p, home)
    if receipt:
        out["receipt"] = receipt
    return out


def r_get_pledge(store, event, body, params):
    code = (event.get("queryStringParameters") or {}).get("code", "")
    p = _donor_pledge(store, params, code)
    home = store.get_receiver(params["rid"])
    view = _donor_view(p, home)
    # The home's number goes only here, behind the donor's code, and only while the pledge is open: a
    # donor at a locked gate needs it, and nobody needs it once the pledge is delivered or over.
    # public_receiver() strips it everywhere else on purpose (lists, needs, matches, My pledges).
    if p.get("status") == "pledged" and home.get("phone"):
        view["receiver"]["phone"] = home["phone"]
    return 200, view


def r_lookup_pledges(store, event, body, params):
    """Donor's "My pledges" without an account: the browser keeps (rid, pid, code)
    triples in localStorage and sends them here. Invalid ones are skipped silently."""
    items = body.get("items")
    if not isinstance(items, list):
        raise HttpError(400, "'items' must be a list of {receiverId, pledgeId, code}")
    if len(items) > 50:
        raise HttpError(400, "Send at most 50 pledges at a time.")
    homes, seen, out = {}, set(), []
    for it in items:
        if not isinstance(it, dict):
            continue
        rid, pid = it.get("receiverId"), it.get("pledgeId")
        if not (isinstance(rid, str) and isinstance(pid, str) and ID_RE.match(rid) and ID_RE.match(pid)):
            continue
        if (rid, pid) in seen:
            continue
        try:
            p = _donor_pledge(store, {"rid": rid, "pid": pid}, it.get("code"))
            if rid not in homes:
                homes[rid] = store.get_receiver(rid)
        except (HttpError, NotFound):
            continue
        seen.add((rid, pid))  # only after a match, so a stale wrong code can't hide a good one
        out.append(_donor_view(p, homes[rid]))
    return 200, {"items": out}


def r_donor_cancel(store, event, body, params):
    _donor_pledge(store, params, body.get("code", ""))
    try:
        p, need = store.settle_pledge(params["rid"], params["pid"], "released")
    except Conflict as e:
        raise HttpError(409, str(e))
    return 200, {"pledge": public_pledge(p), "need": need}


def r_home_pledges(store, event, body, params):
    check_home_key(event, store, params["rid"])
    status = (event.get("queryStringParameters") or {}).get("status")
    return 200, [home_pledge(p) for p in store.list_pledges(receiver_id=params["rid"], status=status)]


def _settle(store, rid, pid, status, extra=None):
    try:
        p, need = store.settle_pledge(rid, pid, status, extra)
    except Conflict as e:
        raise HttpError(409, str(e))
    return 200, {"pledge": home_pledge(p), "need": need}


def _photo_extra(body, rid, pid):
    """Optional handover photo for a receive: must be this pledge's key and actually uploaded."""
    key = body.get("photoKey")
    if key in (None, ""):
        return None
    if not photos.key_matches(key, rid, pid):
        raise HttpError(400, "That photo doesn't belong to this pledge. Upload it again.")
    if not photos.exists(key):
        raise HttpError(400, "The photo upload didn't finish. Upload it again, or confirm without a photo.")
    return {"photoKey": key}


def r_photo_url(store, event, body, params):
    check_home_key(event, store, params["rid"])
    p = store.get_pledge(params["rid"], params["pid"])
    if p["status"] != "pledged":
        raise HttpError(409, f"This pledge is already {p['status']}.")
    try:
        return 200, photos.make_upload(params["rid"], params["pid"], body.get("contentType"))
    except photos.PhotoError as e:
        raise HttpError(e.status, str(e))


CODE_MISMATCH = "That code doesn't match this pledge. Ask the donor for the code on their pledge."


def r_receive(store, event, body, params):
    """Confirm one pledge as received. Needs the donor's code: the home never sees it."""
    check_home_key(event, store, params["rid"])
    code = _norm_code(_str(body, "code", max_len=12))
    throttle_code_attempts(store, params["rid"])
    p = store.get_pledge(params["rid"], params["pid"])
    if not hmac.compare_digest(str(p["code"]).encode("utf-8"), code.encode("utf-8")):
        raise HttpError(403, CODE_MISMATCH)
    store.clear_code_attempts(params["rid"])
    extra = {**(_photo_extra(body, params["rid"], params["pid"]) or {}), "confirmedBy": "code"}
    return _settle(store, params["rid"], params["pid"], "received", extra)


def _open_pledge_by_code(store, rid, code):
    for p in store.list_pledges(receiver_id=rid, status="pledged"):
        if hmac.compare_digest(str(p["code"]).encode("utf-8"), code.encode("utf-8")):
            return p
    raise HttpError(404, f"No open pledge with code {code} at this home.")


def r_code_photo_url(store, event, body, params):
    """Upload URL for a handover photo, found by the donor's code (the home doesn't see codes)."""
    check_home_key(event, store, params["rid"])
    code = _norm_code(_str(body, "code", max_len=12))
    throttle_code_attempts(store, params["rid"])
    p = _open_pledge_by_code(store, params["rid"], code)
    store.clear_code_attempts(params["rid"])
    try:
        out = photos.make_upload(params["rid"], p["pledgeId"], body.get("contentType"))
    except photos.PhotoError as e:
        raise HttpError(e.status, str(e))
    return 200, {**out, "pledgeId": p["pledgeId"]}


def r_release(store, event, body, params):
    check_home_key(event, store, params["rid"])
    return _settle(store, params["rid"], params["pid"], "released")


def r_receive_by_code(store, event, body, params):
    check_home_key(event, store, params["rid"])
    code = _norm_code(_str(body, "code", max_len=12))
    throttle_code_attempts(store, params["rid"])
    p = _open_pledge_by_code(store, params["rid"], code)
    store.clear_code_attempts(params["rid"])
    extra = {**(_photo_extra(body, params["rid"], p["pledgeId"]) or {}), "confirmedBy": "code"}
    return _settle(store, params["rid"], p["pledgeId"], "received", extra)


def r_admin_verify(store, event, body, params):
    """Set or clear a home's verified mark. Admin only; the route doesn't exist without ADMIN_KEY."""
    admin_key = os.environ.get("ADMIN_KEY")
    if not admin_key:
        raise HttpError(404, f"No route for POST {event.get('rawPath', '')}")
    given = (event.get("headers") or {}).get("x-admin-key", "")
    if not given or not hmac.compare_digest(hash_key(given), hash_key(admin_key)):
        raise HttpError(401, "Admin key is missing or wrong.")
    verified = body.get("verified", True)
    if not isinstance(verified, bool):
        raise HttpError(400, "'verified' must be true or false")
    store.get_receiver(params["rid"])
    fields = {"verified": verified, "verifiedAt": now_ts() if verified else None}
    return 200, {"receiver": public_receiver(store.update_receiver(params["rid"], fields))}


def r_local_photo_put(store, event, raw, params):
    if photos.bucket():
        raise HttpError(404, f"No route for PUT {event.get('rawPath', '')}")
    ctype = (event.get("headers") or {}).get("content-type")
    try:
        photos.put_local(params["key"], raw, ctype)
    except photos.PhotoError as e:
        raise HttpError(e.status, str(e))
    return 200, {"ok": True, "photoKey": params["key"]}


def r_local_photo_get(key):
    hit = photos.get_local(key)
    if not hit:
        return resp(404, {"error": "Photo not found"})
    return resp_binary(200, hit[1], hit[0])


def r_ai_parse_needs(store, event, body, params):
    import ai

    text = _str(body, "text", max_len=2000)
    return 200, ai.parse_needs(text)


def r_ai_parse_donation(store, event, body, params):
    import ai

    text = _str(body, "text", required=False, max_len=2000)
    image = body.get("imageBase64")
    media = body.get("mediaType", "image/jpeg")
    if not text and not image:
        raise HttpError(400, "Send a description or a photo.")
    if image and (not isinstance(image, str) or len(image) > 5_000_000):
        raise HttpError(400, "Photo is too large. Keep it under about 3 MB.")
    if media not in ("image/jpeg", "image/png", "image/webp"):
        raise HttpError(400, "Photo must be JPEG, PNG or WebP.")
    return 200, ai.parse_donation(text=text, image_b64=image, media_type=media)


ID_RE = re.compile(r"^[\w-]{1,64}$")
DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")

ROUTES = [
    ("GET", r"/api/meta", r_meta),
    ("GET", r"/api/stats", r_stats),
    ("GET", r"/api/geocode", r_geocode),
    ("GET", r"/api/receivers", r_list_receivers),
    ("POST", r"/api/receivers", r_create_receiver),
    ("POST", r"/api/auth/home", r_home_login),
    ("GET", r"/api/receivers/(?P<rid>[\w-]+)", r_get_receiver),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/needs", r_create_need),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/needs/bulk", r_create_needs_bulk),
    ("PATCH", r"/api/receivers/(?P<rid>[\w-]+)/needs/(?P<nid>[\w-]+)", r_update_need),
    ("GET", r"/api/receivers/(?P<rid>[\w-]+)/pledges", r_home_pledges),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/pledges/(?P<pid>[\w-]+)/photo-url", r_photo_url),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/pledges/(?P<pid>[\w-]+)/receive", r_receive),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/pledges/(?P<pid>[\w-]+)/release", r_release),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/receive-by-code", r_receive_by_code),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/code-photo-url", r_code_photo_url),
    ("GET", r"/api/needs", r_list_needs),
    ("POST", r"/api/match", r_match),
    ("POST", r"/api/pledges", r_create_pledge),
    ("POST", r"/api/pledges/lookup", r_lookup_pledges),
    ("GET", r"/api/pledges/(?P<rid>[\w-]+)/(?P<pid>[\w-]+)", r_get_pledge),
    ("POST", r"/api/pledges/(?P<rid>[\w-]+)/(?P<pid>[\w-]+)/cancel", r_donor_cancel),
    ("POST", r"/api/ai/parse-needs", r_ai_parse_needs),
    ("POST", r"/api/ai/parse-donation", r_ai_parse_donation),
    ("POST", r"/api/admin/receivers/(?P<rid>[\w-]+)/verify", r_admin_verify),
]
_PHOTO_PATH = re.compile(r"^/api/local-photos/(?P<key>photos/[\w-]+/[\w-]+/[0-9a-f]{32}\.(?:jpg|png|webp))$")
_COMPILED = [(m, re.compile(f"^{p}/?$"), fn) for m, p, fn in ROUTES]


def handler(event, context=None):
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = event.get("rawPath", "/")
    if method == "OPTIONS":
        return resp(204, {})
    event["headers"] = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
    if path.startswith("/api/local-photos/"):
        return _photo_handler(event, method, path)
    body = {}
    if event.get("body"):
        raw = event["body"]
        if event.get("isBase64Encoded"):
            raw = base64.b64decode(raw).decode()
        try:
            body = json.loads(raw)
        except ValueError:
            return resp(400, {"error": "Body must be JSON"})
        if not isinstance(body, dict):
            return resp(400, {"error": "Body must be a JSON object"})
    for m, rx, fn in _COMPILED:
        hit = rx.match(path)
        if hit and m == method:
            try:
                status, out = fn(get_store(), event, body, hit.groupdict())
                return resp(status, out)
            except HttpError as e:
                return resp(e.status, {"error": e.message, **e.extra})
            except NotFound as e:
                return resp(404, {"error": str(e)})
            except (TypeError, ValueError, AttributeError) as e:
                # Bad input that slipped past validation: answer 400 (with CORS), not a 500.
                print(json.dumps({"level": "error", "route": f"{method} {path}",
                                  "error": type(e).__name__, "detail": str(e)[:300]}))
                return resp(400, {"error": "Some of the details sent aren't in the right form. "
                                           "Check them and try again."})
    return resp(404, {"error": f"No route for {method} {path}"})



def _raw_body(event):
    raw = event.get("body")
    if not raw:
        return b""
    if event.get("isBase64Encoded"):
        try:
            return base64.b64decode(raw, validate=False)
        except (ValueError, TypeError):
            return b""
    if isinstance(raw, bytes):
        return raw
    # A text body can only carry bytes losslessly as latin-1; send base64 for real uploads.
    return raw.encode("latin-1", errors="replace")


def _photo_handler(event, method, path):
    """Local-only photo store (no PHOTO_BUCKET): PUT raw bytes, GET them back."""
    hit = _PHOTO_PATH.match(path)
    if not hit or photos.bucket() or method not in ("GET", "PUT"):
        return resp(404, {"error": f"No route for {method} {path}"})
    key = hit.group("key")
    if method == "GET":
        return r_local_photo_get(key)
    raw = _raw_body(event)
    if len(raw) > photos.MAX_BYTES:
        return resp(413, {"error": "Photo is too large. Keep it under 3 MB."})
    try:
        status, out = r_local_photo_put(None, event, raw, {"key": key})
        return resp(status, out)
    except HttpError as e:
        return resp(e.status, {"error": e.message, **e.extra})
