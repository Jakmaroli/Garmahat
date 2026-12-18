"""Regression tests for the fixes made after the test engineer's bug list."""
from decimal import Decimal

import pytest

import app
import matching
import seed
import store as store_mod
from conftest import make_need, make_receiver
from test_api import CH, KEY, REG

ITEM = {"category": "blanket", "group": "any", "qty": 1}
ORIGIN = {"city": "Mysuru", "locality": "Nazarbad"}


# ------------------------------------------------------------------ bad input -> 400 with CORS


@pytest.mark.parametrize("body", [
    {"items": ["jacket"], "origin": ORIGIN},
    {"items": [ITEM], "origin": ORIGIN, "radiusKm": "far"},
    {"items": [ITEM], "origin": ORIGIN, "radiusKm": [5]},
    {"items": [ITEM], "origin": ORIGIN, "radiusKm": True},
    {"items": [ITEM], "origin": ORIGIN, "radiusKm": "nan"},
    {"items": [ITEM], "origin": "Mysuru"},
    {"items": [ITEM], "origin": ["Mysuru"]},
    {"items": [ITEM], "origin": {"lat": [1], "lng": 2}},
])
def test_match_bad_input_is_400_with_cors(api, body):
    status, out, headers = api.post("/api/match", body)
    assert status == 400 and out["error"]
    assert headers["access-control-allow-origin"] == "*"


def test_match_radius_numeric_string_still_works(api):
    status, out, _ = api.post("/api/match", {"items": [ITEM], "origin": ORIGIN, "radiusKm": "10"})
    assert status == 200 and out["radiusKm"] == 10.0


def test_register_dropoff_hours_string_message(api):
    status, out, _ = api.post("/api/receivers", dict(REG, dropoffHours="weekdays"))
    assert status == 400 and "dropoffHours" in out["error"]


def test_bulk_item_not_object_message(api):
    status, out, _ = api.post(f"/api/receivers/{CH}/needs/bulk", {"items": [1]}, headers=KEY)
    assert status == 400 and "object" in out["error"]
    # nothing half-created
    status, out, _ = api.post(f"/api/receivers/{CH}/needs/bulk", {"items": [dict(ITEM, qty=2), 1]}, headers=KEY)
    assert status == 400


def test_handler_safety_net_turns_type_errors_into_400(api, monkeypatch, capsys):
    def boom(*a, **k):
        raise TypeError("unexpected shape")

    monkeypatch.setattr(app, "r_meta", boom)
    monkeypatch.setattr(app, "_COMPILED", [(m, rx, boom if fn.__name__ == "r_meta" else fn)
                                           for m, rx, fn in app._COMPILED])
    status, out, headers = api.get("/api/meta")
    assert status == 400 and out["error"]
    assert headers["access-control-allow-origin"] == "*"
    assert "TypeError" in capsys.readouterr().out


def test_cors_allows_admin_key_and_put(api):
    _, _, headers = api.get("/api/meta")
    assert headers["access-control-allow-headers"] == "content-type,x-home-key,x-admin-key"
    assert headers["access-control-allow-methods"] == "GET,POST,PATCH,PUT,OPTIONS"


# ------------------------------------------------------------------ pledge codes


def test_lookup_with_non_ascii_code_is_skipped_not_500(api):
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=1)
    p = out["pledge"]
    items = [{"receiverId": CH, "pledgeId": p["pledgeId"], "code": "WM-१२३४"},
             {"receiverId": CH, "pledgeId": p["pledgeId"], "code": p["code"]}]
    status, res, _ = api.post("/api/pledges/lookup", {"items": items})
    assert status == 200 and len(res["items"]) == 1
    assert api.post(f"/api/pledges/{CH}/{p['pledgeId']}/cancel", {"code": "WM-१२३४"})[0] == 403


# ------------------------------------------------------------------ Free size for sized categories


@pytest.mark.parametrize("category,plural", [("jacket", "jackets"), ("sweater", "sweaters"),
                                             ("hoodie", "hoodies"), ("thermal", "thermals")])
def test_free_size_rejected_for_sized_categories(api, category, plural):
    body = {"items": [{"category": category, "group": "men", "size": "Free", "qty": 1}], "origin": ORIGIN}
    status, out, _ = api.post("/api/match", body)
    assert status == 400 and out["error"] == f"Pick a size for {plural}."
    status, out, _ = api.post(f"/api/receivers/{CH}/needs",
                              {"category": category, "group": "men", "qty": 1}, headers=KEY)
    assert status == 400 and out["error"] == f"Pick a size for {plural}."


def test_free_size_categories_still_accept_free(api):
    status, n, _ = api.post(f"/api/receivers/{CH}/needs",
                            {"category": "blanket", "group": "any", "size": "Free", "qty": 1}, headers=KEY)
    assert status == 201 and n["size"] == "Free"


def test_size_fit_free_is_not_a_wildcard_for_sized_categories():
    need = {"category": "jacket", "group": "men", "size": "L"}
    assert matching.size_fit(need, {"category": "jacket", "group": "men", "size": "Free"}) == 0.0
    free_need = {"category": "jacket", "group": "men", "size": "Free"}
    assert matching.size_fit(free_need, {"category": "jacket", "group": "men", "size": "M"}) == 0.0


def test_size_fit_any_group_keeps_neighbours_within_each_ladder():
    adult = {"category": "sweater", "group": "any", "size": "XL"}
    assert matching.size_fit(adult, {"category": "sweater", "group": "men", "size": "XXL"}) == 0.6
    kid = {"category": "sweater", "group": "any", "size": "2-4y"}
    assert matching.size_fit(kid, {"category": "sweater", "group": "boys", "size": "5-7y"}) == 0.6
    assert matching.size_fit({"category": "sweater", "group": "any", "size": "11-14y"},
                             {"category": "sweater", "group": "men", "size": "S"}) == 0.0


# ------------------------------------------------------------------ geocode persist


def test_registration_geocodes_with_persist(api, monkeypatch):
    calls = []

    def fake(text, city=None, persist=False):
        calls.append(persist)
        return {"label": text, "lat": 12.3, "lng": 76.6, "source": "test"}

    monkeypatch.setattr(app.geo, "geocode", fake)
    status, _, _ = api.post("/api/receivers", dict(REG, locality="Somewhere new"))
    assert status == 201 and calls == [True]


# ------------------------------------------------------------------ stats / impact

IMPACT_KEYS = ("homes", "openNeeds", "piecesNeeded", "stillNeeded", "pledged", "received", "deliveredPledges")


def test_stats_overall_and_per_city(api):
    status, body, _ = api.get("/api/stats")
    assert status == 200
    for k in IMPACT_KEYS:
        assert isinstance(body[k], int), k
    assert set(body["cities"]) == {r["city"] for r in api.store.list_receivers()}
    assert body["homes"] == len(seed.HOMES)
    for k in IMPACT_KEYS:
        assert body[k] == sum(c[k] for c in body["cities"].values()), k
    needs = api.store.list_needs()
    assert body["stillNeeded"] == sum(n["remaining"] for n in needs if n["status"] == "open")
    assert body["deliveredPledges"] == len(api.store.list_pledges(status="received"))
    # old names stay as aliases
    assert body["piecesStillNeeded"] == body["stillNeeded"]
    assert body["piecesPledged"] == body["pledged"] and body["piecesReceived"] == body["received"]


def test_stats_city_filter_and_delivery_count(api):
    _, before, _ = api.get("/api/stats", query={"city": "Mysuru"})
    assert set(before["cities"]) == {"Mysuru"}
    need = api.need(CH, "blanket")
    _, out, _ = api.pledge(need, qty=2)
    pid = out["pledge"]["pledgeId"]
    assert api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": _code(api, pid)}, headers=KEY)[0] == 200
    _, after, _ = api.get("/api/stats", query={"city": "Mysuru"})
    assert after["deliveredPledges"] == before["deliveredPledges"] + 1
    assert after["received"] == before["received"] + 2
    assert after["cities"]["Mysuru"]["deliveredPledges"] == after["deliveredPledges"]


# ------------------------------------------------------------------ DynamoDB record marker


def test_dynamo_items_use_itemtype_marker_and_keep_home_type(dynamo_store):
    dynamo_store.put_receiver(make_receiver("home_a", type="night_shelter"))
    n = make_need("home_a")
    dynamo_store.put_need(n)
    raw = dynamo_store.table.get_item(Key={"PK": "RECEIVER#home_a", "SK": "META"})["Item"]
    assert raw["itemType"] == "receiver" and raw["type"] == "night_shelter"
    raw_need = dynamo_store.table.get_item(Key={"PK": "RECEIVER#home_a", "SK": f"NEED#{n['needId']}"})["Item"]
    assert raw_need["itemType"] == "need" and "type" not in raw_need
    assert dynamo_store.get_receiver("home_a")["type"] == "night_shelter"
    assert "itemType" not in dynamo_store.get_receiver("home_a")
    assert "itemType" not in dynamo_store.get_need("home_a", n["needId"])


def test_clean_drops_legacy_need_and_pledge_markers_only():
    clean = store_mod._clean
    assert "type" not in clean({"PK": "RECEIVER#a", "SK": "NEED#n1", "type": "need", "qty": Decimal(3)})
    assert "type" not in clean({"PK": "RECEIVER#a", "SK": "PLEDGE#p1", "type": "pledge"})
    assert clean({"PK": "RECEIVER#a", "SK": "META", "type": "orphanage"})["type"] == "orphanage"
    assert clean({"SK": "NEED#n1", "qty": Decimal(3), "lat": Decimal("12.5")}) == {"qty": 3, "lat": 12.5}


def test_settle_pledge_cannot_overwrite_marker(memory_store):
    with pytest.raises(ValueError):
        store_mod._check_extra({"itemType": "x"})


def _code(api, pid):
    """The donor's code for a pledge at the test home (homes never see it in the API)."""
    return api.store.get_pledge(CH, pid)["code"]

