"""Matching a donor's items to homes' open needs."""
import pytest

import geo
import matching
from conftest import make_need, make_receiver

NAZARBAD = geo.locality_point("Mysuru", "Nazarbad")
GOKULAM = geo.locality_point("Mysuru", "Gokulam")
KUVEMPUNAGAR = geo.locality_point("Mysuru", "Kuvempunagar")


def item(category="jacket", group="men", size="L", qty=5):
    return {"category": category, "group": group, "size": size, "qty": qty}


@pytest.fixture
def homes():
    return [
        make_receiver("home_near", city="Mysuru", locality="Nazarbad"),
        make_receiver("home_mid", city="Mysuru", locality="Gokulam"),
        make_receiver("home_blr", city="Bengaluru", locality="Jayanagar"),
    ]


def run(needs, homes, items, origin=NAZARBAD, radius=15.0, limit=10):
    return matching.match(needs, homes, items, origin, radius_km=radius, limit=limit)


def only_matches(needs, homes, it, **kw):
    return run(needs, homes, [it], **kw)[0]["matches"]


# ------------------------------------------------------------------ sizes


def test_exact_size_is_exact_fit(homes):
    n = make_need("home_near", size="L")
    [m] = only_matches([n], homes, item(size="L"))
    assert m["fit"] == "exact"
    assert m["need"]["needId"] == n["needId"]
    assert m["receiver"]["receiverId"] == "home_near"


@pytest.mark.parametrize("have,fit", [("M", "close"), ("XL", "close"), ("S", None), ("XXL", None)])
def test_one_size_away_is_close_further_is_no_match(homes, have, fit):
    n = make_need("home_near", size="L")
    got = only_matches([n], homes, item(size=have))
    if fit is None:
        assert got == []
    else:
        assert [m["fit"] for m in got] == [fit]


def test_kids_sizes_close_and_far(homes):
    n = make_need("home_near", category="sweater", group="girls", size="8-10y")
    assert [m["fit"] for m in only_matches([n], homes, item("sweater", "girls", "5-7y"))] == ["close"]
    assert [m["fit"] for m in only_matches([n], homes, item("sweater", "girls", "11-14y"))] == ["close"]
    assert only_matches([n], homes, item("sweater", "girls", "2-4y")) == []


def test_size_fit_values():
    need = {"category": "jacket", "group": "men", "size": "L"}
    assert matching.size_fit(need, item(size="L")) == 1.0
    assert matching.size_fit(need, item(size="XL")) == 0.6
    assert matching.size_fit(need, item(size="XXL")) == 0.0
    # sizes from another scale never fit
    assert matching.size_fit(need, item(size="8-10y")) == 0.0


@pytest.mark.parametrize("category", ["blanket", "shawl", "monkey_cap", "gloves", "socks", "muffler"])
def test_free_size_categories_always_fit_exactly(homes, category):
    n = make_need("home_near", category=category, group="any", size="Free")
    [m] = only_matches([n], homes, item(category, "any", "Free"))
    assert m["fit"] == "exact"
    # even if a size slipped in on either side
    assert matching.size_fit({"category": category, "group": "men", "size": "L"}, item(category, "men", "S")) == 1.0


def test_category_must_match(homes):
    n = make_need("home_near", category="sweater")
    assert only_matches([n], homes, item("jacket")) == []


@pytest.mark.xfail(reason="BUG: matching.size_fit uses GROUP_SIZES['any'] = ADULT_SIZES + KID_SIZES as one scale, "
                          "so for a need of group 'any' adult XXL and kids 2-4y are 'one size away' and match as close")
def test_any_group_does_not_bridge_adult_and_kid_sizes():
    need = {"category": "sweater", "group": "any", "size": "XXL"}
    assert matching.size_fit(need, item("sweater", "boys", "2-4y")) == 0.0


# ------------------------------------------------------------------ groups


@pytest.mark.parametrize("need_group,item_group,fits", [
    ("men", "men", True),
    ("men", "women", False),
    ("any", "men", True),
    ("any", "girls", True),
    ("men", "any", True),
    ("toddler", "boys", True),
    ("toddler", "girls", True),
    ("toddler", "toddler", True),
    ("toddler", "men", False),
    ("boys", "toddler", False),
    ("girls", "boys", False),
])
def test_group_fits(need_group, item_group, fits):
    assert matching.group_fits(need_group, item_group) is fits


def test_toddler_need_takes_kids_items(homes):
    n = make_need("home_near", category="sweater", group="toddler", size="2-4y")
    [m] = only_matches([n], homes, item("sweater", "girls", "2-4y"))
    assert m["fit"] == "exact"
    [m] = only_matches([n], homes, item("sweater", "boys", "1-2y"))
    assert m["fit"] == "close"


def test_any_group_need_takes_any_donor_group(homes):
    n = make_need("home_near", category="blanket", group="any", size="Free")
    for g in ("men", "women", "boys", "girls", "toddler", "any"):
        assert len(only_matches([n], homes, item("blanket", g, "Free"))) == 1, g


# ------------------------------------------------------------------ filters


def test_radius_filter(homes):
    near = make_need("home_near")
    mid = make_need("home_mid")
    blr = make_need("home_blr", city="Bengaluru")
    d_mid = geo.haversine_km(NAZARBAD, GOKULAM)
    assert 1 < d_mid < 10
    wide = only_matches([near, mid, blr], homes, item(), radius=15)
    assert {m["receiver"]["receiverId"] for m in wide} == {"home_near", "home_mid"}
    tight = only_matches([near, mid, blr], homes, item(), radius=d_mid - 0.5)
    assert {m["receiver"]["receiverId"] for m in tight} == {"home_near"}
    for m in wide:
        assert m["distanceKm"] <= 15


def test_closed_fulfilled_and_fully_pledged_needs_excluded(homes):
    closed = make_need("home_near", status="closed")
    fulfilled = make_need("home_near", status="fulfilled", remaining=0, received=12)
    pledged = make_need("home_near", remaining=0, pledged=12)
    open_ = make_need("home_near")
    got = only_matches([closed, fulfilled, pledged, open_], homes, item())
    assert [m["need"]["needId"] for m in got] == [open_["needId"]]


def test_need_whose_home_is_unknown_is_skipped(homes):
    orphan = make_need("home_ghost")
    assert only_matches([orphan], homes, item()) == []


def test_suggested_qty_is_capped_by_remaining(homes):
    n = make_need("home_near", qty=12, remaining=3, pledged=9)
    [m] = only_matches([n], homes, item(qty=10))
    assert m["suggestedQty"] == 3
    [m] = only_matches([n], homes, item(qty=2))
    assert m["suggestedQty"] == 2


# ------------------------------------------------------------------ order


def test_sort_exact_before_close_and_urgent_before_calm(homes):
    exact_low = make_need("home_near", size="L", urgency="low")
    close_high = make_need("home_near", size="XL", urgency="high")
    exact_high = make_need("home_near", size="L", urgency="high")
    got = only_matches([exact_low, close_high, exact_high], homes, item(size="L"))
    assert [m["need"]["needId"] for m in got] == [exact_high["needId"], exact_low["needId"], close_high["needId"]]
    scores = [m["score"] for m in got]
    assert scores == sorted(scores, reverse=True)


def test_sort_nearer_wins_when_everything_else_ties(homes):
    far = make_need("home_mid")
    near = make_need("home_near")
    got = only_matches([far, near], homes, item())
    assert [m["receiver"]["receiverId"] for m in got] == ["home_near", "home_mid"]
    assert got[0]["distanceKm"] < got[1]["distanceKm"]


def test_score_formula(homes):
    n = make_need("home_near", urgency="medium")
    [m] = only_matches([n], homes, item(size="XL"), origin=NAZARBAD, radius=10)
    # fit 0.6, distance 0 -> nearness 1, urgency medium 0.6
    assert m["score"] == pytest.approx(0.5 * 0.6 + 0.3 * 1.0 + 0.2 * 0.6, abs=1e-3)
    assert m["distanceKm"] == 0.0


def test_limit_and_one_result_group_per_item(homes):
    needs = [make_need("home_near") for _ in range(15)]
    out = run(needs, homes, [item(), item("blanket", "any", "Free")], limit=10)
    assert [g["itemIndex"] for g in out] == [0, 1]
    assert len(out[0]["matches"]) == 10
    assert out[1]["matches"] == []
    assert out[1]["item"]["category"] == "blanket"
