"""HTTP API for Garmahat. One Lambda behind an API Gateway HTTP API (payload v2.0).

Run locally with ../local_server.py (same handler, in-memory store).
Routes are listed in docs/API.md.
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


def resp(status, body):
    return {
        "statusCode": status,
        "headers": {
            "content-type": "application/json",
            "access-control-allow-origin": os.environ.get("ALLOW_ORIGIN", "*"),
            "access-control-allow-headers": "content-type,x-home-key",
            "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
        },
        "body": json.dumps(body),
    }


def hash_key(key):
    return hashlib.sha256(key.encode()).hexdigest()


def public_receiver(r):
    return {k: v for k, v in r.items() if k not in ("keyHash", "phone")}


def public_pledge(p):
    """What a donor (with the code) or a public page may see."""
    hidden = {"donorPhone", "pickupAddress"}
    return {k: v for k, v in p.items() if k not in hidden}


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


def validate_item(body, max_qty=500):
    """Shared by needs and donor items: category, group, size, qty."""
    category = _choice(body, "category", catalog.CATEGORIES)
    group = _choice(body, "group", catalog.GROUPS)
    if category in catalog.FREE_SIZE_CATEGORIES:
        size = catalog.FREE
    else:
        size = _choice(body, "size", catalog.GROUP_SIZES[group] + [catalog.FREE])
    qty = _int(body, "qty", 1, max_qty)
    return {"category": category, "group": group, "size": size, "qty": qty}


PHONE_RE = re.compile(r"^\+?[0-9 ]{10,15}$")


def check_home_key(event, store, rid):
    key = (event.get("headers") or {}).get("x-home-key", "")
    home = store.get_receiver(rid)
    if not key or not hmac.compare_digest(hash_key(key), home.get("keyHash", "")):
        raise HttpError(401, "This home's key is missing or wrong.")
    return home


def need_view(need, receivers_by_id):
    r = receivers_by_id.get(need["receiverId"])
    out = dict(need)
    if r:
        out["receiver"] = {k: r[k] for k in ("receiverId", "name", "type", "city", "locality", "lat", "lng",
                                               "verified") if k in r}
    return out


# ------------------------------------------------------------------ routes


def r_meta(store, event, body, params):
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
    }


def r_stats(store, event, body, params):
    city = (event.get("queryStringParameters") or {}).get("city")
    needs = store.list_needs(city=city)
    homes = store.list_receivers(city=city)
    return 200, {
        "homes": len(homes),
        "openNeeds": sum(1 for n in needs if n["status"] == "open" and n["remaining"] > 0),
        "piecesNeeded": sum(n["needed"] for n in needs if n["status"] != "closed"),
        "piecesStillNeeded": sum(n["remaining"] for n in needs if n["status"] == "open"),
        "piecesPledged": sum(n["pledged"] for n in needs),
        "piecesReceived": sum(n["received"] for n in needs),
    }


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
    hours = body.get("dropoffHours") or {}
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
        hit = geo.geocode(f"{address}, {locality}", city)
        if hit:
            point = (hit["lat"], hit["lng"])
    if not point:
        raise HttpError(400, "We couldn't place this address on the map. Pick a locality from the list.")
    key = secrets.token_urlsafe(18)
    r = {
        "receiverId": new_id("home"), "name": name, "type": rtype, "city": city, "locality": locality,
        "address": address, "phone": phone, "about": about, "lat": point[0], "lng": point[1],
        "dropoffHours": {"days": days, "from": start, "to": end},
        "verified": False, "createdAt": now_ts(), "keyHash": hash_key(key),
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
    created = []
    for it in items:
        created.append(r_create_need(store, event, it, params)[1])
    return 201, created


def r_update_need(store, event, body, params):
    check_home_key(event, store, params["rid"])
    need = store.get_need(params["rid"], params["nid"])
    status = _choice(body, "status", ["open", "closed"])
    if need["status"] == "fulfilled":
        raise HttpError(409, "This need is already fulfilled.")
    need["status"] = status
    need["updatedAt"] = now_ts()
    store.put_need(need)
    return 200, need


def r_match(store, event, body, params):
    items = body.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= 20:
        raise HttpError(400, "'items' must be a list of 1 to 20 things you have")
    clean = [validate_item(i, max_qty=200) for i in items]
    origin = body.get("origin") or {}
    if "lat" in origin and "lng" in origin:
        try:
            point = (float(origin["lat"]), float(origin["lng"]))
        except (TypeError, ValueError):
            raise HttpError(400, "origin lat/lng must be numbers")
    else:
        point = geo.locality_point(origin.get("city"), origin.get("locality"))
        if not point:
            raise HttpError(400, "Tell us where you are: pick a city and locality.")
    radius = float(body.get("radiusKm") or 15)
    radius = max(1.0, min(radius, 50.0))
    results = matching.match(store.list_needs(), store.list_receivers(), clean, point, radius_km=radius)
    for group in results:
        for m in group["matches"]:
            m["receiver"] = public_receiver(m["receiver"])
    return 200, {"origin": {"lat": point[0], "lng": point[1]}, "radiusKm": radius, "results": results}


def r_create_pledge(store, event, body, params):
    rid = _str(body, "receiverId")
    nid = _str(body, "needId")
    need = store.get_need(rid, nid)
    home = store.get_receiver(rid)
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


def _donor_pledge(store, params, code):
    p = store.get_pledge(params["rid"], params["pid"])
    if not code or not hmac.compare_digest(code.upper(), p["code"]):
        raise HttpError(403, "That pledge code doesn't match.")
    return p


def r_get_pledge(store, event, body, params):
    code = (event.get("queryStringParameters") or {}).get("code", "")
    p = _donor_pledge(store, params, code)
    home = store.get_receiver(params["rid"])
    return 200, {"pledge": public_pledge(p), "receiver": public_receiver(home)}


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
    return 200, store.list_pledges(receiver_id=params["rid"], status=status)


def _settle(store, rid, pid, status):
    try:
        p, need = store.settle_pledge(rid, pid, status)
    except Conflict as e:
        raise HttpError(409, str(e))
    return 200, {"pledge": p, "need": need}


def r_receive(store, event, body, params):
    check_home_key(event, store, params["rid"])
    return _settle(store, params["rid"], params["pid"], "received")


def r_release(store, event, body, params):
    check_home_key(event, store, params["rid"])
    return _settle(store, params["rid"], params["pid"], "released")


def r_receive_by_code(store, event, body, params):
    check_home_key(event, store, params["rid"])
    code = (_str(body, "code", max_len=12) or "").upper().replace(" ", "")
    if not code.startswith("WM-"):
        code = "WM-" + code
    for p in store.list_pledges(receiver_id=params["rid"], status="pledged"):
        if p["code"] == code:
            return _settle(store, params["rid"], p["pledgeId"], "received")
    raise HttpError(404, f"No open pledge with code {code} at this home.")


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
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/pledges/(?P<pid>[\w-]+)/receive", r_receive),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/pledges/(?P<pid>[\w-]+)/release", r_release),
    ("POST", r"/api/receivers/(?P<rid>[\w-]+)/receive-by-code", r_receive_by_code),
    ("GET", r"/api/needs", r_list_needs),
    ("POST", r"/api/match", r_match),
    ("POST", r"/api/pledges", r_create_pledge),
    ("GET", r"/api/pledges/(?P<rid>[\w-]+)/(?P<pid>[\w-]+)", r_get_pledge),
    ("POST", r"/api/pledges/(?P<rid>[\w-]+)/(?P<pid>[\w-]+)/cancel", r_donor_cancel),
    ("POST", r"/api/ai/parse-needs", r_ai_parse_needs),
    ("POST", r"/api/ai/parse-donation", r_ai_parse_donation),
]
_COMPILED = [(m, re.compile(f"^{p}/?$"), fn) for m, p, fn in ROUTES]


def handler(event, context=None):
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = event.get("rawPath", "/")
    if method == "OPTIONS":
        return resp(204, {})
    event["headers"] = {k.lower(): v for k, v in (event.get("headers") or {}).items()}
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
    return resp(404, {"error": f"No route for {method} {path}"})
