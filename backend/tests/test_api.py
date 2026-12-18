"""app.handler driven with API Gateway HTTP API (payload v2.0) events.

Each test gets a fresh MemoryStore loaded with seed data (see the `api` fixture in conftest).
Routes still being built elsewhere are probed through app.ROUTES and skipped until they land.
"""
import base64
import json
import time

import pytest

import app
import seed
from conftest import assert_invariant

CH = "home_chamundi"
KEY = {"x-home-key": f"demo-key-{CH}"}
SECRET_FIELDS = ("phone", "keyHash", "donorPhone", "pickupAddress")


def has_route(method, fragment):
    return any(m == method and fragment in p for m, p, _ in app.ROUTES)


def needs_route(method, fragment):
    return pytest.mark.skipif(not has_route(method, fragment), reason=f"{method} ...{fragment} not in app.ROUTES yet")


HAS_LOCAL_PHOTOS = hasattr(app, "_photo_handler") or "local-photos" in open(app.__file__).read()
HAS_RECEIPTS = hasattr(app, "receipt_for")


def walk(obj):
    """Every dict nested anywhere in obj."""
    if isinstance(obj, dict):
        yield obj
        for v in obj.values():
            yield from walk(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from walk(v)


def assert_no_secrets(body, allow=()):
    for d in walk(body):
        for f in SECRET_FIELDS:
            if f in allow:
                continue
            assert f not in d, f"public response leaks {f}: {d}"


def open_pledge(api, rid=CH, code=None):
    for p in api.store.list_pledges(receiver_id=rid, status="pledged"):
        if code is None or p["code"] == code:
            return p
    raise AssertionError("no open pledge")


# ------------------------------------------------------------------ plumbing


def test_cors_headers_on_success_and_error(api):
    for status_path in (("GET", "/api/meta"), ("GET", "/api/nope")):
        status, _, headers = api.call(*status_path)
        assert headers["access-control-allow-origin"] == "*"
        assert "x-home-key" in headers["access-control-allow-headers"]
        assert "POST" in headers["access-control-allow-methods"]
        assert "PATCH" in headers["access-control-allow-methods"]
        assert headers["content-type"] == "application/json"


def test_allow_origin_env(api, monkeypatch):
    monkeypatch.setenv("ALLOW_ORIGIN", "https://garmahat.example")
    _, _, headers = api.get("/api/meta")
    assert headers["access-control-allow-origin"] == "https://garmahat.example"


@pytest.mark.parametrize("path", ["/api/pledges", "/api/receivers/home_chamundi/needs", "/api/anything"])
def test_options_preflight_is_204(api, path):
    status, _, headers = api.call("OPTIONS", path)
    assert status == 204
    assert headers["access-control-allow-origin"] == "*"


@pytest.mark.parametrize("method,path", [
    ("GET", "/api/nope"), ("GET", "/"), ("DELETE", "/api/needs"), ("PATCH", "/api/meta"),
    ("GET", "/api/receivers/home_chamundi/needs/extra/segments"),
])
def test_unknown_route_is_404(api, method, path):
    status, body, _ = api.call(method, path)
    assert status == 404
    assert "No route" in body["error"]


def test_trailing_slash_is_accepted(api):
    assert api.get("/api/meta/")[0] == 200


def test_bad_json_body_is_400(api):
    status, body, _ = api.call("POST", "/api/pledges", raw_body="{not json")
    assert status == 400 and "JSON" in body["error"]
    status, body, _ = api.call("POST", "/api/pledges", raw_body="[1, 2]")
    assert status == 400 and "object" in body["error"]


def test_base64_body_is_decoded(api):
    raw = base64.b64encode(json.dumps({"receiverId": CH, "homeKey": f"demo-key-{CH}"}).encode()).decode()
    status, body, _ = api.call("POST", "/api/auth/home", raw_body=raw, b64=True)
    assert status == 200 and body["ok"] is True


def test_header_names_are_case_insensitive(api):
    status, _, _ = api.get(f"/api/receivers/{CH}/pledges", headers={"X-Home-Key": f"demo-key-{CH}"})
    assert status == 200


# ------------------------------------------------------------------ meta, stats, geocode


def test_meta(api):
    status, body, _ = api.get("/api/meta")
    assert status == 200
    assert body["categories"][0] == "jacket" and len(body["categories"]) == 10
    assert set(body["freeSizeCategories"]) == {"blanket", "shawl", "monkey_cap", "gloves", "socks", "muffler"}
    assert body["groups"] == ["men", "women", "boys", "girls", "toddler", "any"]
    assert body["groupSizes"]["men"] == ["S", "M", "L", "XL", "XXL"]
    assert body["groupSizes"]["toddler"] == ["1-2y", "2-4y"]
    assert body["receiverTypes"] == ["night_shelter", "orphanage", "old_age_home", "ngo"]
    assert set(body["conditions"]) == {"new", "gently_used"}
    assert "Mysuru" in body["cities"] and "Nazarbad" in body["cities"]["Mysuru"]


def test_meta_says_photos_are_off_without_bedrock(api, monkeypatch):
    monkeypatch.delenv("BEDROCK_MODEL_ID", raising=False)
    monkeypatch.delenv("BEDROCK_ENABLED", raising=False)
    status, body, _ = api.get("/api/meta")
    assert status == 200 and body["aiPhotos"] is False


def test_meta_says_photos_are_on_with_a_model(api, monkeypatch):
    monkeypatch.setenv("BEDROCK_MODEL_ID", "au.anthropic.claude-haiku-4-5-20251001-v1:0")
    monkeypatch.delenv("BEDROCK_ENABLED", raising=False)
    status, body, _ = api.get("/api/meta")
    assert status == 200 and body["aiPhotos"] is True


def test_meta_photos_off_when_bedrock_is_switched_off(api, monkeypatch):
    monkeypatch.setenv("BEDROCK_MODEL_ID", "au.anthropic.claude-haiku-4-5-20251001-v1:0")
    monkeypatch.setenv("BEDROCK_ENABLED", "0")
    status, body, _ = api.get("/api/meta")
    assert status == 200 and body["aiPhotos"] is False


def test_stats_match_store(api):
    status, body, _ = api.get("/api/stats", query={"city": "Mysuru"})
    assert status == 200
    needs = api.store.list_needs(city="Mysuru")
    assert body["homes"] == len(api.store.list_receivers(city="Mysuru"))
    assert body["piecesStillNeeded"] == sum(n["remaining"] for n in needs if n["status"] == "open")
    assert body["piecesPledged"] == sum(n["pledged"] for n in needs)
    assert body["piecesReceived"] == sum(n["received"] for n in needs)
    for k in ("homes", "openNeeds", "piecesNeeded", "piecesStillNeeded", "piecesPledged", "piecesReceived"):
        assert isinstance(body[k], int)
    _, all_cities, _ = api.get("/api/stats")
    assert all_cities["homes"] == len(seed.HOMES) >= body["homes"]


def test_stats_move_with_a_pledge(api):
    _, before, _ = api.get("/api/stats", query={"city": "Mysuru"})
    need = api.need(CH, "blanket")
    assert api.pledge(need, qty=4)[0] == 201
    _, after, _ = api.get("/api/stats", query={"city": "Mysuru"})
    assert after["piecesStillNeeded"] == before["piecesStillNeeded"] - 4
    assert after["piecesPledged"] == before["piecesPledged"] + 4


def test_geocode(api):
    status, body, _ = api.get("/api/geocode", query={"q": "near Gokulam 3rd stage", "city": "Mysuru"})
    assert status == 200
    assert body["source"] == "built-in"
    assert "Gokulam" in body["label"]
    assert isinstance(body["lat"], float) and isinstance(body["lng"], float)


def test_geocode_miss_and_empty_are_404(api):
    status, body, _ = api.get("/api/geocode", query={"q": "zzzz-nowhere", "city": "Mysuru"})
    assert status == 404 and body["error"]
    assert api.get("/api/geocode")[0] == 404


# ------------------------------------------------------------------ homes


def test_list_receivers_is_public(api):
    status, body, _ = api.get("/api/receivers")
    assert status == 200 and len(body) == len(seed.HOMES)
    assert_no_secrets(body)
    status, body, _ = api.get("/api/receivers", query={"city": "Bengaluru"})
    assert body and all(r["city"] == "Bengaluru" for r in body)
    for r in body:
        assert isinstance(r["verified"], bool)


def test_get_receiver_with_needs(api):
    status, body, _ = api.get(f"/api/receivers/{CH}")
    assert status == 200
    assert body["receiverId"] == CH and body["needs"]
    assert all(n["receiverId"] == CH for n in body["needs"])
    for n in body["needs"]:
        assert_invariant(n)
    assert_no_secrets(body)


def test_get_unknown_receiver_is_404(api):
    status, body, _ = api.get("/api/receivers/home_nobody")
    assert status == 404 and "not found" in body["error"]


REG = {
    "name": "Sneha Sadan", "type": "orphanage", "city": "Mysuru", "locality": "Hebbal",
    "address": "3rd Cross, Hebbal", "phone": "+91 98860 11111", "about": "Home for 30 girls.",
    "dropoffHours": {"days": ["Sat", "Sun"], "from": "09:00", "to": "13:00"},
}


def test_register_home_then_sign_in_and_post_a_need(api):
    status, body, _ = api.post("/api/receivers", REG)
    assert status == 201
    home, key = body["receiver"], body["homeKey"]
    assert key and len(key) >= 16
    assert home["verified"] is False
    assert home["dropoffHours"] == REG["dropoffHours"]
    assert home["lat"] and home["lng"]
    assert_no_secrets(body)
    stored = api.store.get_receiver(home["receiverId"])
    assert stored["phone"] == REG["phone"] and key not in json.dumps(stored)  # only the hash is kept

    status, login, _ = api.post("/api/auth/home", {"receiverId": home["receiverId"], "homeKey": key})
    assert status == 200 and login["ok"] is True
    assert_no_secrets(login)

    rid = home["receiverId"]
    status, need, _ = api.post(f"/api/receivers/{rid}/needs",
                               {"category": "sweater", "group": "girls", "size": "8-10y", "qty": 15},
                               headers={"x-home-key": key})
    assert status == 201 and need["remaining"] == 15


def test_register_defaults_and_optional_fields(api):
    body = {k: v for k, v in REG.items() if k not in ("about", "dropoffHours")}
    status, out, _ = api.post("/api/receivers", body)
    assert status == 201
    assert out["receiver"]["about"] == ""
    assert out["receiver"]["dropoffHours"]["from"] == "10:00"


def test_register_with_explicit_lat_lng(api):
    status, out, _ = api.post("/api/receivers", dict(REG, locality="Some new layout", lat=12.31, lng=76.65))
    assert status == 201
    assert (out["receiver"]["lat"], out["receiver"]["lng"]) == (12.31, 76.65)


@pytest.mark.parametrize("change,msg", [
    ({"name": ""}, "'name' is required"),
    ({"name": None}, "'name' is required"),
    ({"name": 42}, "'name' must be text"),
    ({"name": "x" * 81}, "'name' is too long"),
    ({"type": "hostel"}, "'type' must be one of"),
    ({"city": "Chennai"}, "'city' must be one of"),
    ({"phone": "12345"}, "10 digit phone"),
    ({"phone": "call me maybe"}, "10 digit phone"),
    ({"address": "   "}, "'address' is required"),
    ({"dropoffHours": {"days": ["Funday"]}}, "dropoffHours.days"),
    ({"dropoffHours": {"from": "18:00", "to": "10:00"}}, "Drop-off hours"),
    ({"dropoffHours": {"from": "25:00", "to": "26:00"}}, "Drop-off hours"),
    ({"lat": "north", "lng": 76.6}, "lat and lng must be numbers"),
    ({"locality": "Atlantis", "address": "Nowhere road"}, "couldn't place this address"),
])
def test_register_validation(api, change, msg):
    status, body, _ = api.post("/api/receivers", dict(REG, **change))
    assert status == 400, body
    assert msg in body["error"]


@pytest.mark.parametrize("given,stored", [
    ("KA/2019/0123456", "KA/2019/0123456"),
    ("ka-2019-0123456", "KA/2019/0123456"),
    (" KA / 2019 / 0123456 ", "KA/2019/0123456"),
])
def test_register_darpan_id_normalised(api, given, stored):
    if not hasattr(app, "clean_darpan"):
        pytest.skip("darpanId validation not in app yet")
    status, out, _ = api.post("/api/receivers", dict(REG, darpanId=given))
    assert status == 201
    assert out["receiver"]["darpanId"] == stored
    assert out["receiver"]["verified"] is False  # a Darpan ID alone never sets the mark


@pytest.mark.parametrize("bad", ["123", "KA/19/12", "KAR/2019/0123456", 2019])
def test_register_darpan_id_invalid(api, bad):
    if not hasattr(app, "clean_darpan"):
        pytest.skip("darpanId validation not in app yet")
    status, body, _ = api.post("/api/receivers", dict(REG, darpanId=bad))
    assert status == 400 and "Darpan" in body["error"]


@pytest.mark.parametrize("body", [
    {"receiverId": CH, "homeKey": "wrong"},
    {"receiverId": "home_nobody", "homeKey": "demo-key-home_nobody"},
    {"receiverId": "home_nammane", "homeKey": f"demo-key-{CH}"},
])
def test_sign_in_wrong_is_401(api, body):
    status, out, _ = api.post("/api/auth/home", body)
    assert status == 401
    assert "doesn't match" in out["error"]


def test_sign_in_missing_fields_is_400(api):
    assert api.post("/api/auth/home", {"receiverId": CH})[0] == 400
    assert api.post("/api/auth/home", {})[0] == 400


# ------------------------------------------------------------------ home auth


HOME_ROUTES = [
    ("POST", f"/api/receivers/{CH}/needs", {"category": "blanket", "group": "any", "qty": 3}),
    ("POST", f"/api/receivers/{CH}/needs/bulk", {"items": [{"category": "blanket", "group": "any", "qty": 3}]}),
    ("PATCH", f"/api/receivers/{CH}/needs/NEED", {"status": "closed"}),
    ("GET", f"/api/receivers/{CH}/pledges", None),
    ("POST", f"/api/receivers/{CH}/pledges/PLEDGE/receive", {}),
    ("POST", f"/api/receivers/{CH}/pledges/PLEDGE/release", {}),
    ("POST", f"/api/receivers/{CH}/receive-by-code", {"code": seed.DEMO_CODE if hasattr(seed, "DEMO_CODE") else "1"}),
    ("POST", f"/api/receivers/{CH}/pledges/PLEDGE/photo-url", {"contentType": "image/jpeg"}),
]


@pytest.mark.parametrize("method,path,body", HOME_ROUTES, ids=[f"{m} {p.split(CH)[1]}" for m, p, _ in HOME_ROUTES])
@pytest.mark.parametrize("headers", [None, {"x-home-key": ""}, {"x-home-key": "demo-key-wrong"},
                                     {"x-home-key": "demo-key-home_nammane"}],
                         ids=["missing", "empty", "wrong", "other-home"])
def test_home_routes_need_the_right_key(api, method, path, body, headers):
    if "photo-url" in path and not has_route("POST", "photo-url"):
        pytest.skip("photo-url not in app.ROUTES yet")
    need = api.need(CH, "blanket")
    pledge = open_pledge(api)
    path = path.replace("NEED", need["needId"]).replace("PLEDGE", pledge["pledgeId"])
    before_needs = api.store.list_needs(receiver_id=CH)
    before_pledges = api.store.list_pledges(receiver_id=CH)
    status, out, _ = api.call(method, path, body=body, headers=headers)
    assert status == 401, out
    assert "key" in out["error"]
    assert api.store.list_needs(receiver_id=CH) == before_needs
    assert api.store.list_pledges(receiver_id=CH) == before_pledges


def test_home_route_for_unknown_home_is_404(api):
    status, _, _ = api.get("/api/receivers/home_nobody/pledges", headers={"x-home-key": "demo-key-home_nobody"})
    assert status == 404


# ------------------------------------------------------------------ needs (home)


def test_create_need(api):
    status, n, _ = api.post(f"/api/receivers/{CH}/needs",
                            {"category": "jacket", "group": "men", "size": "XXL", "qty": 6, "urgency": "high",
                             "note": "For the night watchmen"}, headers=KEY)
    assert status == 201
    assert (n["needed"], n["remaining"], n["pledged"], n["received"]) == (6, 6, 0, 0)
    assert n["status"] == "open" and n["city"] == "Mysuru" and n["note"] == "For the night watchmen"
    assert api.store.get_need(CH, n["needId"])["size"] == "XXL"


def test_free_size_category_forces_free(api):
    status, n, _ = api.post(f"/api/receivers/{CH}/needs",
                            {"category": "shawl", "group": "women", "size": "XL", "qty": 4}, headers=KEY)
    assert status == 201 and n["size"] == "Free"
    assert n["urgency"] == "medium"  # default


@pytest.mark.parametrize("body,msg", [
    ({"group": "men", "size": "L", "qty": 3}, "'category' must be one of"),
    ({"category": "saree", "group": "men", "size": "L", "qty": 3}, "'category' must be one of"),
    ({"category": "jacket", "group": "aliens", "size": "L", "qty": 3}, "'group' must be one of"),
    ({"category": "jacket", "group": "men", "size": "8-10y", "qty": 3}, "'size' must be one of"),
    ({"category": "jacket", "group": "girls", "size": "XL", "qty": 3}, "'size' must be one of"),
    ({"category": "jacket", "group": "men", "size": "L"}, "'qty' must be a whole number"),
    ({"category": "jacket", "group": "men", "size": "L", "qty": "lots"}, "'qty' must be a whole number"),
    ({"category": "jacket", "group": "men", "size": "L", "qty": 0}, "'qty' must be between 1 and 500"),
    ({"category": "jacket", "group": "men", "size": "L", "qty": 501}, "'qty' must be between 1 and 500"),
    ({"category": "jacket", "group": "men", "size": "L", "qty": 3, "urgency": "asap"}, "'urgency' must be one of"),
    ({"category": "jacket", "group": "men", "size": "L", "qty": 3, "note": "n" * 201}, "'note' is too long"),
])
def test_create_need_validation(api, body, msg):
    status, out, _ = api.post(f"/api/receivers/{CH}/needs", body, headers=KEY)
    assert status == 400, out
    assert msg in out["error"]


def test_bulk_needs(api):
    items = [{"category": "blanket", "group": "any", "qty": 10, "urgency": "high"},
             {"category": "sweater", "group": "women", "size": "M", "qty": 5}]
    status, out, _ = api.post(f"/api/receivers/{CH}/needs/bulk", {"items": items}, headers=KEY)
    assert status == 201 and len(out) == 2
    assert [n["category"] for n in out] == ["blanket", "sweater"]


@pytest.mark.parametrize("items", [None, [], "blanket", [{"category": "blanket", "group": "any", "qty": 1}] * 21])
def test_bulk_needs_validation(api, items):
    status, out, _ = api.post(f"/api/receivers/{CH}/needs/bulk", {"items": items}, headers=KEY)
    assert status == 400 and "1 to 20" in out["error"]


def test_bulk_with_one_bad_item_is_400(api):
    items = [{"category": "blanket", "group": "any", "qty": 10}, {"category": "nope", "group": "any", "qty": 1}]
    status, out, _ = api.post(f"/api/receivers/{CH}/needs/bulk", {"items": items}, headers=KEY)
    assert status == 400


def test_close_and_reopen_need(api):
    need = api.need(CH, "socks")
    path = f"/api/receivers/{CH}/needs/{need['needId']}"
    status, n, _ = api.patch(path, {"status": "closed"}, headers=KEY)
    assert status == 200 and n["status"] == "closed"
    _, listed, _ = api.get("/api/needs", query={"city": "Mysuru"})
    assert need["needId"] not in {x["needId"] for x in listed}
    status, out, _ = api.pledge(need, qty=1)
    assert status == 409 and out["remaining"] == 0
    status, n, _ = api.patch(path, {"status": "open"}, headers=KEY)
    assert status == 200 and n["status"] == "open"
    assert n["remaining"] == need["remaining"]


def test_patch_need_validation_and_not_found(api):
    need = api.need(CH, "socks")
    status, out, _ = api.patch(f"/api/receivers/{CH}/needs/{need['needId']}", {"status": "fulfilled"}, headers=KEY)
    assert status == 400 and "'status' must be one of" in out["error"]
    status, _, _ = api.patch(f"/api/receivers/{CH}/needs/need_missing", {"status": "closed"}, headers=KEY)
    assert status == 404


def test_patch_fulfilled_need_is_409(api):
    status, n, _ = api.post(f"/api/receivers/{CH}/needs", {"category": "gloves", "group": "any", "qty": 2},
                            headers=KEY)
    _, out, _ = api.pledge(n, qty=2)
    pid = out["pledge"]["pledgeId"]
    assert api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": _code(api, pid)}, headers=KEY)[0] == 200
    status, out, _ = api.patch(f"/api/receivers/{CH}/needs/{n['needId']}", {"status": "open"}, headers=KEY)
    assert status == 409 and "fulfilled" in out["error"]


# ------------------------------------------------------------------ needs (public)


def test_list_needs_open_only_urgent_first_with_receiver_summary(api):
    status, body, _ = api.get("/api/needs")
    assert status == 200 and body
    rank = {"high": 0, "medium": 1, "low": 2}
    ranks = [rank[n["urgency"]] for n in body]
    assert ranks == sorted(ranks)
    for n in body:
        assert n["status"] == "open" and n["remaining"] > 0
        assert n["receiver"]["receiverId"] == n["receiverId"]
        assert {"name", "type", "city", "locality", "lat", "lng"} <= set(n["receiver"])
    assert_no_secrets(body)


@pytest.mark.parametrize("query,check", [
    ({"city": "Bengaluru"}, lambda n: n["city"] == "Bengaluru"),
    ({"category": "blanket"}, lambda n: n["category"] == "blanket"),
    ({"group": "girls"}, lambda n: n["group"] == "girls"),
    ({"type": "old_age_home"}, lambda n: n["receiver"]["type"] == "old_age_home"),
])
def test_list_needs_filters(api, query, check):
    status, body, _ = api.get("/api/needs", query=query)
    assert status == 200 and body
    assert all(check(n) for n in body)


def test_list_needs_status_all_includes_closed_and_full(api):
    need = api.need(CH, "jacket", "men", "L")
    api.pledge(need, qty=need["remaining"])
    _, open_only, _ = api.get("/api/needs", query={"city": "Mysuru"})
    _, everything, _ = api.get("/api/needs", query={"city": "Mysuru", "status": "all"})
    assert need["needId"] not in {n["needId"] for n in open_only}
    assert need["needId"] in {n["needId"] for n in everything}


# ------------------------------------------------------------------ match


def test_match_by_locality(api):
    body = {"items": [{"category": "jacket", "group": "men", "size": "L", "qty": 2}],
            "origin": {"city": "Mysuru", "locality": "Nazarbad"}, "radiusKm": 10}
    status, out, _ = api.post("/api/match", body)
    assert status == 200
    assert out["radiusKm"] == 10 and set(out["origin"]) == {"lat", "lng"}
    [group] = out["results"]
    assert group["itemIndex"] == 0
    assert group["matches"], "Chamundi needs men's L jackets"
    top = group["matches"][0]
    assert top["receiver"]["receiverId"] == CH and top["fit"] == "exact"
    assert top["suggestedQty"] == min(2, top["need"]["remaining"])
    for m in group["matches"]:
        assert m["distanceKm"] <= 10 and m["fit"] in ("exact", "close")
        assert m["receiver"]["city"] == "Mysuru"
    assert_no_secrets(out)


def test_match_by_lat_lng_and_radius_clamped(api):
    body = {"items": [{"category": "blanket", "group": "any", "qty": 5}],
            "origin": {"lat": 12.97, "lng": 77.59}, "radiusKm": 500}
    status, out, _ = api.post("/api/match", body)
    assert status == 200 and out["radiusKm"] == 50
    assert all(m["receiver"]["city"] == "Bengaluru" for m in out["results"][0]["matches"])
    body["radiusKm"] = 0.01
    assert api.post("/api/match", body)[1]["radiusKm"] == 1


@pytest.mark.parametrize("body,msg", [
    ({"origin": {"city": "Mysuru", "locality": "Nazarbad"}}, "'items' must be a list"),
    ({"items": [], "origin": {"city": "Mysuru", "locality": "Nazarbad"}}, "'items' must be a list"),
    ({"items": [{"category": "jacket", "group": "men", "size": "L", "qty": 1}]}, "Tell us where you are"),
    ({"items": [{"category": "jacket", "group": "men", "size": "L", "qty": 1}],
      "origin": {"city": "Mysuru", "locality": "Atlantis"}}, "Tell us where you are"),
    ({"items": [{"category": "jacket", "group": "men", "size": "L", "qty": 1}],
      "origin": {"lat": "x", "lng": 1}}, "lat/lng must be numbers"),
    ({"items": [{"category": "jacket", "group": "men", "size": "L", "qty": 201}],
      "origin": {"city": "Mysuru", "locality": "Nazarbad"}}, "between 1 and 200"),
])
def test_match_validation(api, body, msg):
    status, out, _ = api.post("/api/match", body)
    assert status == 400, out
    assert msg in out["error"]


def test_match_item_that_is_not_an_object_is_400(api):
    status, out, _ = api.post("/api/match", {"items": ["jacket"], "origin": {"city": "Mysuru", "locality": "Nazarbad"}})
    assert status == 400


def test_match_radius_not_a_number_is_400(api):
    body = {"items": [{"category": "blanket", "group": "any", "qty": 1}],
            "origin": {"city": "Mysuru", "locality": "Nazarbad"}, "radiusKm": "far"}
    assert api.post("/api/match", body)[0] == 400


def test_match_origin_not_an_object_is_400(api):
    body = {"items": [{"category": "blanket", "group": "any", "qty": 1}], "origin": "Mysuru"}
    assert api.post("/api/match", body)[0] == 400


def test_register_dropoff_hours_not_an_object_is_400(api):
    assert api.post("/api/receivers", dict(REG, dropoffHours="weekdays"))[0] == 400


def test_bulk_item_not_an_object_is_400(api):
    assert api.post(f"/api/receivers/{CH}/needs/bulk", {"items": [1]}, headers=KEY)[0] == 400


# ------------------------------------------------------------------ pledges (donor)


def test_create_pledge(api):
    need = api.need(CH, "blanket")
    status, out, _ = api.pledge(need, qty=5, handover="pickup", pickupAddress="12 Temple Road")
    assert status == 201
    p, n = out["pledge"], out["need"]
    assert p["code"].startswith("WM-") and len(p["code"]) == 7
    assert p["status"] == "pledged" and p["qty"] == 5 and p["homeName"] == "Chamundi Night Shelter"
    assert (p["category"], p["group"], p["size"]) == ("blanket", "any", "Free")
    assert n["remaining"] == need["remaining"] - 5 and n["pledged"] == need["pledged"] + 5
    assert_invariant(n)
    assert_no_secrets(out)
    stored = api.store.get_pledge(CH, p["pledgeId"])
    assert stored["donorPhone"] == "+91 98450 12345" and stored["pickupAddress"] == "12 Temple Road"


def test_over_pledge_is_409_with_remaining(api):
    need = api.need(CH, "jacket", "men", "L")
    left = need["remaining"]
    status, out, _ = api.pledge(need, qty=left + 1)
    assert status == 409
    assert out["remaining"] == left
    assert out["error"]
    assert api.store.get_need(CH, need["needId"])["remaining"] == left


def test_demo_race_for_the_last_jackets(api):
    need = api.need(CH, "jacket", "men", "L")
    left = need["remaining"]
    status, first, _ = api.pledge(need, qty=left)
    assert status == 201 and first["need"]["remaining"] == 0
    status, second, _ = api.pledge(need, qty=left, donorName="Second donor")
    assert status == 409
    assert second["remaining"] == 0
    assert "Someone pledged first" in second["error"]


def test_pledge_on_closed_need_is_409_zero(api):
    need = api.need(CH, "socks")
    api.patch(f"/api/receivers/{CH}/needs/{need['needId']}", {"status": "closed"}, headers=KEY)
    status, out, _ = api.pledge(need, qty=1)
    assert status == 409 and out["remaining"] == 0


def test_pledge_unknown_need_or_home_is_404(api):
    need = api.need(CH, "socks")
    assert api.post("/api/pledges", api.pledge_body(need, needId="need_missing"))[0] == 404
    assert api.post("/api/pledges", api.pledge_body(need, receiverId="home_nobody"))[0] == 404


def _slot(start, end):
    t = int(time.time())
    return {"slotStart": t + start, "slotEnd": t + end}


@pytest.mark.parametrize("change,msg", [
    ({"receiverId": None}, "'receiverId' is required"),
    ({"needId": ""}, "'needId' is required"),
    ({"qty": 0}, "'qty' must be between 1 and 200"),
    ({"qty": 201}, "'qty' must be between 1 and 200"),
    ({"qty": "two"}, "'qty' must be a whole number"),
    ({"condition": "torn"}, "'condition' must be one of"),
    ({"donorName": ""}, "'donorName' is required"),
    ({"donorPhone": None}, "'donorPhone' is required"),
    ({"donorPhone": "98450"}, "10 digit phone"),
    ({"handover": "courier"}, "'handover' must be one of"),
    ({"handover": "pickup"}, "'pickupAddress' is required"),
    ({"slotStart": "soon"}, "'slotStart' must be a whole number"),
    (_slot(-3 * 3600, -3600), "within the next 7 days"),
    (_slot(3600, 1800), "within the next 7 days"),
    (_slot(9 * 86400, 9 * 86400 + 3600), "within the next 7 days"),
])
def test_create_pledge_validation(api, change, msg):
    need = api.need(CH, "blanket")
    body = api.pledge_body(need, qty=1)
    body.update(change)
    status, out, _ = api.post("/api/pledges", body)
    assert status == 400, out
    assert msg in out["error"]
    assert api.store.get_need(CH, need["needId"])["remaining"] == need["remaining"]


def test_donor_reads_pledge_with_code(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=2)
    p = out["pledge"]
    path = f"/api/pledges/{CH}/{p['pledgeId']}"
    status, view, _ = api.get(path, query={"code": p["code"]})
    assert status == 200
    assert view["pledge"]["pledgeId"] == p["pledgeId"]
    assert view["receiver"]["receiverId"] == CH
    assert "receipt" not in view or view["receipt"] is None  # not delivered yet
    # The home's phone is the one deliberate exception: a donor with an open pledge may need to call
    # the home. Everything else secret stays out (test_home_phone.py covers the phone itself).
    assert view["receiver"]["phone"] == api.store.get_receiver(CH)["phone"]
    assert_no_secrets(view, allow=("phone",))
    # lower case and bare digits work too
    assert api.get(path, query={"code": p["code"].lower()})[0] == 200


@pytest.mark.parametrize("code", [None, "", "WM-0000x", "nope"])
def test_donor_wrong_code_is_403(api, code):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=1)
    q = {"code": code} if code is not None else None
    status, body, _ = api.get(f"/api/pledges/{CH}/{out['pledge']['pledgeId']}", query=q)
    assert status == 403 and "code" in body["error"]


def test_donor_non_ascii_code_is_403(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=1)
    status, _, _ = api.get(f"/api/pledges/{CH}/{out['pledge']['pledgeId']}", query={"code": "WM-\u0967\u0968\u0969\u096a"})
    assert status == 403


def test_donor_unknown_pledge_is_404(api):
    assert api.get(f"/api/pledges/{CH}/pl_missing", query={"code": "WM-1234"})[0] == 404


def test_donor_cancel_puts_pieces_back(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=6)
    p = out["pledge"]
    path = f"/api/pledges/{CH}/{p['pledgeId']}/cancel"
    assert api.post(path, {"code": "WM-9999" if p["code"] != "WM-9999" else "WM-9998"})[0] == 403
    status, res, _ = api.post(path, {"code": p["code"]})
    assert status == 200
    assert res["pledge"]["status"] == "released"
    assert res["need"]["remaining"] == need["remaining"]
    assert_no_secrets(res)
    status, again, _ = api.post(path, {"code": p["code"]})
    assert status == 409 and "already released" in again["error"]


# ------------------------------------------------------------------ pledges (home)


def test_home_lists_pledges_with_donor_contact(api):
    need = api.need(CH, "blanket")
    api.pledge(need, qty=1)
    status, body, _ = api.get(f"/api/receivers/{CH}/pledges", headers=KEY)
    assert status == 200 and body
    assert all(p["receiverId"] == CH for p in body)
    assert all("donorPhone" in p and "donorName" in p for p in body)
    status, only, _ = api.get(f"/api/receivers/{CH}/pledges", query={"status": "received"}, headers=KEY)
    assert status == 200 and all(p["status"] == "received" for p in only)


def test_home_receive_then_donor_sees_receipt(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=3)
    p = out["pledge"]
    status, res, _ = api.post(f"/api/receivers/{CH}/pledges/{p['pledgeId']}/receive", {"code": p["code"]}, headers=KEY)
    assert status == 200
    assert res["pledge"]["status"] == "received"
    assert res["need"]["received"] == need["received"] + 3
    assert_invariant(res["need"])
    status, again, _ = api.post(f"/api/receivers/{CH}/pledges/{p['pledgeId']}/receive", {"code": p["code"]}, headers=KEY)
    assert status == 409 and "already received" in again["error"]
    _, view, _ = api.get(f"/api/pledges/{CH}/{p['pledgeId']}", query={"code": p["code"]})
    assert view["pledge"]["status"] == "received"


def test_home_release(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=3)
    pid = out["pledge"]["pledgeId"]
    status, res, _ = api.post(f"/api/receivers/{CH}/pledges/{pid}/release", {}, headers=KEY)
    assert status == 200 and res["pledge"]["status"] == "released"
    assert res["need"]["remaining"] == need["remaining"]
    assert api.post(f"/api/receivers/{CH}/pledges/{pid}/release", {}, headers=KEY)[0] == 409


def test_home_cannot_settle_another_homes_pledge(api):
    need = api.need("home_nammane", "monkey_cap")
    _, out, _ = api.pledge(need, qty=1)
    pid = out["pledge"]["pledgeId"]
    status, _, _ = api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": out["pledge"]["code"]}, headers=KEY)
    assert status == 404
    assert api.store.get_pledge("home_nammane", pid)["status"] == "pledged"


@pytest.mark.parametrize("fmt", ["{code}", "{digits}", "{lower}", " {digits} "])
def test_receive_by_code(api, fmt):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=2)
    code = out["pledge"]["code"]
    digits = code[3:]
    given = fmt.format(code=code, digits=digits, lower=code.lower())
    status, res, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": given}, headers=KEY)
    if status == 200 and res["pledge"]["pledgeId"] != out["pledge"]["pledgeId"]:
        pytest.skip("random code collided with a seeded pledge")
    assert status == 200, res
    assert res["pledge"]["status"] == "received"


def test_receive_by_code_demo_code(api):
    if not hasattr(seed, "DEMO_CODE"):
        pytest.skip("seed has no demo code")
    status, res, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": seed.DEMO_CODE}, headers=KEY)
    assert status == 200 and "code" not in res["pledge"] and res["pledge"]["confirmedBy"] == "code"


def test_receive_by_code_unknown_and_missing(api):
    status, out, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": "WM-0000"}, headers=KEY)
    if status == 200:
        pytest.skip("WM-0000 happened to be a seeded code")
    assert status == 404 and "No open pledge with code WM-0000" in out["error"]
    assert api.post(f"/api/receivers/{CH}/receive-by-code", {}, headers=KEY)[0] == 400


def test_receive_by_code_only_matches_this_home(api):
    need = api.need("home_nammane", "monkey_cap")
    _, out, _ = api.pledge(need, qty=1)
    code = out["pledge"]["code"]
    if any(p["code"] == code for p in api.store.list_pledges(receiver_id=CH, status="pledged")):
        pytest.skip("random code collided")
    status, _, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": code}, headers=KEY)
    assert status == 404


# ------------------------------------------------------------------ AI routes (validation only; see test_ai.py)


def test_ai_parse_needs_route(api):
    status, out, _ = api.post("/api/ai/parse-needs", {"text": "12 jackets size L for men"})
    assert status == 200
    assert isinstance(out["items"], list) and out["source"] in ("bedrock", "rules")
    status, out, _ = api.post("/api/ai/parse-needs", {})
    assert status == 400 and "'text' is required" in out["error"]
    assert api.post("/api/ai/parse-needs", {"text": "x" * 2001})[0] == 400


@pytest.mark.parametrize("body,msg", [
    ({}, "Send a description or a photo"),
    ({"imageBase64": "aGVsbG8=", "mediaType": "image/gif"}, "JPEG, PNG or WebP"),
    ({"imageBase64": "a" * 5_000_001}, "too large"),
])
def test_ai_parse_donation_validation(api, body, msg):
    status, out, _ = api.post("/api/ai/parse-donation", body)
    assert status == 400 and msg in out["error"]


def test_ai_parse_donation_text(api):
    status, out, _ = api.post("/api/ai/parse-donation", {"text": "2 blankets and 3 sweaters"})
    assert status == 200 and isinstance(out["items"], list)


# ------------------------------------------------------------------ public views never leak


def test_no_public_route_leaks_contact_details(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=1, handover="pickup", pickupAddress="12 Temple Road")
    p = out["pledge"]
    responses = [
        api.get("/api/receivers")[1],
        api.get(f"/api/receivers/{CH}")[1],
        api.get("/api/needs", query={"status": "all"})[1],
        api.post("/api/match", {"items": [{"category": "blanket", "group": "any", "qty": 1}],
                                "origin": {"city": "Mysuru", "locality": "Nazarbad"}})[1],
        out,
        api.post("/api/auth/home", {"receiverId": CH, "homeKey": f"demo-key-{CH}"})[1],
    ]
    for body in responses:
        assert_no_secrets(body)
        text = json.dumps(body)
        assert "+91 98450 12345" not in text and "12 Temple Road" not in text
        assert "+91 90000" not in text  # seeded home phones

    # The donor's own pledge view, behind their code, is the one place the home's phone may appear.
    # It still must not show the donor's number or pickup address.
    own = api.get(f"/api/pledges/{CH}/{p['pledgeId']}", query={"code": p["code"]})[1]
    assert_no_secrets(own, allow=("phone",))
    text = json.dumps(own)
    assert "+91 98450 12345" not in text and "12 Temple Road" not in text


# ------------------------------------------------------------------ routes landing now


@needs_route("POST", "/api/pledges/lookup")
def test_lookup_my_pledges(api):
    need = api.need(CH, "blanket")
    mine = [api.pledge(need, qty=1)[1]["pledge"] for _ in range(2)]
    items = [{"receiverId": p["receiverId"], "pledgeId": p["pledgeId"], "code": p["code"]} for p in mine]
    items += [
        {"receiverId": CH, "pledgeId": mine[0]["pledgeId"], "code": "WM-0000"},   # wrong code
        {"receiverId": CH, "pledgeId": "pl_missing", "code": "WM-1234"},          # unknown
        {"receiverId": "../etc", "pledgeId": "x", "code": "WM-1"},                # bad id
        "junk",
        items[0],                                                                 # duplicate
    ]
    status, out, _ = api.post("/api/pledges/lookup", {"items": items})
    assert status == 200
    got = [v["pledge"]["pledgeId"] for v in out["items"]]
    assert sorted(got) == sorted(p["pledgeId"] for p in mine)
    assert_no_secrets(out)


@needs_route("POST", "/api/pledges/lookup")
@pytest.mark.parametrize("body", [{}, {"items": "x"}, {"items": [{}] * 51}])
def test_lookup_validation(api, body):
    assert api.post("/api/pledges/lookup", body)[0] == 400


@needs_route("POST", "/api/pledges/lookup")
def test_lookup_empty_list(api):
    status, out, _ = api.post("/api/pledges/lookup", {"items": []})
    assert status == 200 and out["items"] == []


@pytest.mark.skipif(not HAS_RECEIPTS, reason="receipts not in app yet")
def test_receipt_appears_only_after_receive(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=4, condition="new")
    p = out["pledge"]
    path = f"/api/pledges/{CH}/{p['pledgeId']}"
    _, before, _ = api.get(path, query={"code": p["code"]})
    assert not before.get("receipt")
    api.post(f"/api/receivers/{CH}/pledges/{p['pledgeId']}/receive", {"code": p["code"]}, headers=KEY)
    _, after, _ = api.get(path, query={"code": p["code"]})
    r = after["receipt"]
    assert r["receivedAt"] and r["code"] == p["code"] and r["qty"] == 4
    assert r["homeName"] == "Chamundi Night Shelter"
    assert isinstance(r["homeVerified"], bool)
    assert "photoUrl" not in r
    assert_no_secrets(after)


@pytest.mark.skipif(not HAS_RECEIPTS, reason="receipts not in app yet")
def test_no_receipt_for_released_pledge(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=1)
    p = out["pledge"]
    api.post(f"/api/receivers/{CH}/pledges/{p['pledgeId']}/release", {}, headers=KEY)
    _, view, _ = api.get(f"/api/pledges/{CH}/{p['pledgeId']}", query={"code": p["code"]})
    assert not view.get("receipt")


JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def _put_photo(api, url, data, ctype):
    return api.call("PUT", url, raw_body=base64.b64encode(data).decode(), b64=True,
                    headers={"content-type": ctype})


@needs_route("POST", "photo-url")
def test_photo_url_validation(api, monkeypatch):
    monkeypatch.delenv("PHOTO_BUCKET", raising=False)
    pid = open_pledge(api)["pledgeId"]
    path = f"/api/receivers/{CH}/pledges/{pid}/photo-url"
    status, out, _ = api.post(path, {"contentType": "image/gif"}, headers=KEY)
    assert status == 400 and "JPEG, PNG or WebP" in out["error"]
    assert api.post(path, {}, headers=KEY)[0] == 400
    assert api.post(f"/api/receivers/{CH}/pledges/pl_missing/photo-url", {"contentType": "image/jpeg"},
                    headers=KEY)[0] == 404


@needs_route("POST", "photo-url")
def test_photo_url_for_settled_pledge_is_409(api, monkeypatch):
    monkeypatch.delenv("PHOTO_BUCKET", raising=False)
    pid = open_pledge(api)["pledgeId"]
    api.post(f"/api/receivers/{CH}/pledges/{pid}/release", {}, headers=KEY)
    status, _, _ = api.post(f"/api/receivers/{CH}/pledges/{pid}/photo-url", {"contentType": "image/jpeg"},
                            headers=KEY)
    assert status == 409


@needs_route("POST", "photo-url")
@pytest.mark.skipif(not HAS_LOCAL_PHOTOS, reason="local-photos not in app yet")
def test_handover_photo_flow_local(api, monkeypatch):
    monkeypatch.delenv("PHOTO_BUCKET", raising=False)
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=2)
    p = out["pledge"]
    pid = p["pledgeId"]

    status, up, _ = api.post(f"/api/receivers/{CH}/pledges/{pid}/photo-url", {"contentType": "image/jpeg"},
                             headers=KEY)
    assert status == 200
    assert up["method"] == "PUT" and up["headers"]["content-type"] == "image/jpeg"
    assert up["photoKey"].startswith(f"photos/{CH}/{pid}/") and up["photoKey"].endswith(".jpg")
    assert up["uploadUrl"] == f"/api/local-photos/{up['photoKey']}"

    # receiving with a key that was issued but never uploaded is refused
    status, err, _ = api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": _code(api, pid), "photoKey": up["photoKey"]},
                              headers=KEY)
    assert status == 400 and "upload" in err["error"]

    # wrong bytes for the content type
    status, _, _ = _put_photo(api, up["uploadUrl"], PNG, "image/jpeg")
    assert status == 400
    status, ok, _ = _put_photo(api, up["uploadUrl"], JPEG, "image/jpeg")
    assert status == 200 and ok["photoKey"] == up["photoKey"]
    # the upload link is single use
    assert _put_photo(api, up["uploadUrl"], JPEG, "image/jpeg")[0] == 403

    raw = app.handler({"rawPath": up["uploadUrl"], "requestContext": {"http": {"method": "GET"}}, "headers": {}})
    assert raw["statusCode"] == 200 and raw["isBase64Encoded"] is True
    assert base64.b64decode(raw["body"]) == JPEG
    assert raw["headers"]["content-type"] == "image/jpeg"

    status, res, _ = api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": _code(api, pid), "photoKey": up["photoKey"]},
                              headers=KEY)
    assert status == 200
    assert res["pledge"]["photoKey"] == up["photoKey"] and res["pledge"]["photoUrl"]

    _, view, _ = api.get(f"/api/pledges/{CH}/{pid}", query={"code": p["code"]})
    assert view["pledge"]["hasPhoto"] is True
    assert "photoKey" not in view["pledge"]
    assert view["receipt"]["photoUrl"] == up["uploadUrl"]
    assert_no_secrets(view)

    _, listed, _ = api.get(f"/api/receivers/{CH}/pledges", query={"status": "received"}, headers=KEY)
    mine = next(x for x in listed if x["pledgeId"] == pid)
    assert mine["photoUrl"] == up["uploadUrl"]


@needs_route("POST", "photo-url")
def test_receive_with_someone_elses_photo_key_is_400(api, monkeypatch):
    monkeypatch.delenv("PHOTO_BUCKET", raising=False)
    pid = open_pledge(api)["pledgeId"]
    for key in ("photos/home_nammane/pl_x/" + "a" * 32 + ".jpg", f"photos/{CH}/pl_other/" + "a" * 32 + ".jpg",
                "../../etc/passwd", 7):
        status, out, _ = api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": _code(api, pid), "photoKey": key}, headers=KEY)
        assert status == 400, key
        assert "photo" in out["error"].lower()
    assert api.store.get_pledge(CH, pid)["status"] == "pledged"


@pytest.mark.skipif(not HAS_LOCAL_PHOTOS, reason="local-photos not in app yet")
def test_local_photos_unknown_paths_are_404(api, monkeypatch):
    monkeypatch.delenv("PHOTO_BUCKET", raising=False)
    for method, path in [("GET", "/api/local-photos/photos/a/b/" + "0" * 32 + ".jpg"),
                         ("GET", "/api/local-photos/../../secret"),
                         ("POST", "/api/local-photos/photos/a/b/" + "0" * 32 + ".jpg")]:
        out = app.handler({"rawPath": path, "requestContext": {"http": {"method": method}}, "headers": {}})
        assert out["statusCode"] == 404, path


@pytest.mark.skipif(not HAS_LOCAL_PHOTOS, reason="local-photos not in app yet")
def test_local_photo_put_without_issued_link_is_403(api, monkeypatch):
    monkeypatch.delenv("PHOTO_BUCKET", raising=False)
    status, _, _ = _put_photo(api, f"/api/local-photos/photos/{CH}/pl_x/" + "b" * 32 + ".jpg", JPEG, "image/jpeg")
    assert status == 403


@needs_route("POST", "/verify")
def test_admin_verify_absent_without_admin_key(api, monkeypatch):
    monkeypatch.delenv("ADMIN_KEY", raising=False)
    status, _, _ = api.post(f"/api/admin/receivers/{CH}/verify", {"verified": True}, headers={"x-admin-key": "x"})
    assert status == 404


@needs_route("POST", "/verify")
def test_admin_verify(api, monkeypatch):
    monkeypatch.setenv("ADMIN_KEY", "s3cret-admin")
    status, out, _ = api.post("/api/receivers", REG)
    rid = out["receiver"]["receiverId"]
    path = f"/api/admin/receivers/{rid}/verify"

    assert api.post(path, {"verified": True})[0] == 401
    assert api.post(path, {"verified": True}, headers={"x-admin-key": "wrong"})[0] == 401
    # a home's own key is not an admin key
    assert api.post(path, {"verified": True}, headers={"x-home-key": out["homeKey"]})[0] == 401
    assert api.store.get_receiver(rid)["verified"] is False

    status, res, _ = api.post(path, {"verified": True}, headers={"x-admin-key": "s3cret-admin"})
    assert status == 200 and res["receiver"]["verified"] is True
    assert_no_secrets(res)
    assert api.get(f"/api/receivers/{rid}")[1]["verified"] is True

    status, res, _ = api.post(path, {"verified": False}, headers={"x-admin-key": "s3cret-admin"})
    assert status == 200 and res["receiver"]["verified"] is False

    status, res, _ = api.post(path, {"verified": "yes"}, headers={"x-admin-key": "s3cret-admin"})
    assert status == 400
    status, _, _ = api.post("/api/admin/receivers/home_nobody/verify", {}, headers={"x-admin-key": "s3cret-admin"})
    assert status == 404


def test_registration_cannot_self_verify(api):
    status, out, _ = api.post("/api/receivers", dict(REG, verified=True))
    assert status == 201 and out["receiver"]["verified"] is False


# ------------------------------------------------------------------ same handler on DynamoDB (moto)


@pytest.fixture
def dynamo_api(dynamo_store):
    from conftest import Api

    seed.load(dynamo_store)
    app.set_store(dynamo_store)
    yield Api(app, dynamo_store)
    app.set_store(None)


def test_dynamo_backed_pledge_race_and_handover(dynamo_api):
    api = dynamo_api
    need = api.need(CH, "jacket", "men", "L")
    left = need["remaining"]
    assert left > 0
    status, first, _ = api.pledge(need, qty=left)
    assert status == 201 and first["need"]["remaining"] == 0
    status, second, _ = api.pledge(need, qty=1)
    assert status == 409 and second["remaining"] == 0
    p = first["pledge"]
    status, res, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": p["code"]}, headers=KEY)
    assert status == 200 and res["pledge"]["status"] == "received"
    assert_invariant(res["need"])
    _, view, _ = api.get(f"/api/pledges/{CH}/{p['pledgeId']}", query={"code": p["code"]})
    assert view["pledge"]["status"] == "received"
    assert_no_secrets(view)


def test_dynamo_backed_needs_and_stats(dynamo_api):
    api = dynamo_api
    status, needs, _ = api.get("/api/needs", query={"city": "Mysuru"})
    assert status == 200 and needs
    assert all(n["city"] == "Mysuru" for n in needs)
    status, stats, _ = api.get("/api/stats")
    assert status == 200 and stats["homes"] == len(seed.HOMES)


def test_dynamo_backed_needs_filter_by_home_type(dynamo_api):
    status, needs, _ = dynamo_api.get("/api/needs", query={"type": "old_age_home"})
    assert status == 200 and needs
    assert all(n["receiver"]["type"] == "old_age_home" for n in needs)


def _code(api, pid):
    """The donor's code for a pledge at the test home (homes never see it in the API)."""
    return api.store.get_pledge(CH, pid)["code"]



def test_receive_needs_the_donors_code(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=1)
    p = out["pledge"]
    path = f"/api/receivers/{CH}/pledges/{p['pledgeId']}/receive"
    assert api.post(path, {}, headers=KEY)[0] == 400
    status, err, _ = api.post(path, {"code": "WM-0000" if p["code"] != "WM-0000" else "WM-0001"}, headers=KEY)
    assert status == 403 and "doesn't match" in err["error"]
    assert api.store.get_pledge(CH, p["pledgeId"])["status"] == "pledged"
    _, listed, _ = api.get(f"/api/receivers/{CH}/pledges", headers=KEY)
    assert all("code" not in x for x in listed)
    status, res, _ = api.post(path, {"code": p["code"].lower()}, headers=KEY)
    assert status == 200 and res["pledge"]["confirmedBy"] == "code" and "code" not in res["pledge"]
    _, view, _ = api.get(f"/api/pledges/{CH}/{p['pledgeId']}", query={"code": p["code"]})
    assert view["receipt"]["confirmedBy"] == "code"


def test_photo_url_by_code(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=1)
    p = out["pledge"]
    status, up, _ = api.post(f"/api/receivers/{CH}/code-photo-url", {"code": p["code"], "contentType": "image/jpeg"},
                             headers=KEY)
    assert status == 200 and up["pledgeId"] == p["pledgeId"] and up["photoKey"].startswith(f"photos/{CH}/{p['pledgeId']}/")
    assert api.post(f"/api/receivers/{CH}/code-photo-url", {"code": "WM-9999x", "contentType": "image/jpeg"},
                    headers=KEY)[0] in (400, 404)
    assert api.post(f"/api/receivers/{CH}/code-photo-url", {"code": p["code"]})[0] == 401
