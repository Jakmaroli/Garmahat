"""One donor can only hold part of a need open at a time.

Without this, one person could pledge a need down to zero over and over and keep real donors
off it until the slots expired. The cap is deliberately generous, so these tests care as much
about the donors it must not get in the way of as about the one it stops.
"""
import pytest

import app
from app import MAX_OPEN_PLEDGES_PER_NEED, open_piece_limit

CH = "home_chamundi"
KEY = {"x-home-key": f"demo-key-{CH}"}
OTHER_PHONE = "+91 90000 11111"


def _pledge(api, need, qty, phone=None):
    body = api.pledge_body(need, qty)
    if phone:
        body["donorPhone"] = phone
    return api.post("/api/pledges", body)


def _big_need(api):
    """The biggest open need on the board, so the limits have room to bite."""
    open_needs = [n for n in api.store.list_needs() if n["status"] == "open" and n["remaining"] > 0]
    return max(open_needs, key=lambda n: n["remaining"])


# ------------------------------------------------------------------ the limit itself


def test_limit_is_half_the_need():
    assert open_piece_limit(120) == 60
    assert open_piece_limit(13) == 7       # rounds up, so an odd need isn't quietly reduced
    assert open_piece_limit(12) == 6


def test_small_needs_keep_a_floor():
    """Halving a need of 4 would leave 2, which helps nobody: one donor can still take most of it."""
    assert open_piece_limit(4) == 5
    assert open_piece_limit(1) == 5


# ------------------------------------------------------------------ the donor it stops


def test_one_donor_cannot_take_a_whole_need(api):
    need = _big_need(api)
    limit = open_piece_limit(need["needed"])
    status, out, _ = _pledge(api, need, need["remaining"])
    assert status == 409
    assert out["openPieceLimit"] == limit and out["openPieces"] == 0
    assert api.store.get_need(need["receiverId"], need["needId"])["remaining"] == need["remaining"]


def test_pledging_again_counts_what_is_already_held(api):
    need = _big_need(api)
    limit = open_piece_limit(need["needed"])
    assert _pledge(api, need, limit - 2)[0] == 201
    status, out, _ = _pledge(api, need, 3)
    assert status == 409 and out["openPieces"] == limit - 2
    assert _pledge(api, need, 2)[0] == 201        # exactly up to the limit is fine
    assert _pledge(api, need, 1)[0] == 409        # one more is not


def test_repeat_pledges_are_capped_even_when_small(api):
    need = _big_need(api)
    for _ in range(MAX_OPEN_PLEDGES_PER_NEED):
        assert _pledge(api, need, 1)[0] == 201
    status, out, _ = _pledge(api, need, 1)
    assert status == 409 and out["openPledges"] == MAX_OPEN_PLEDGES_PER_NEED
    assert "cancel one" in out["error"]


# ------------------------------------------------------------------ donors it must not stop


def test_another_donor_is_unaffected(api):
    """One donor reaching their cap must not slow anybody else down."""
    need = _big_need(api)
    limit = open_piece_limit(need["needed"])
    assert _pledge(api, need, limit)[0] == 201
    assert _pledge(api, need, 1)[0] == 409, "the first donor is now at their cap"
    assert _pledge(api, need, 1, phone=OTHER_PHONE)[0] == 201


def test_the_same_donor_may_help_other_needs(api):
    """The cap is per need: a generous donor is not locked out of the rest of the board."""
    first = _big_need(api)
    assert _pledge(api, first, open_piece_limit(first["needed"]))[0] == 201
    others = [n for n in api.store.list_needs() if n["needId"] != first["needId"] and n["remaining"] > 0]
    assert _pledge(api, others[0], 1)[0] == 201


def test_handing_over_frees_the_donor_to_pledge_again(api):
    need = _big_need(api)
    limit = open_piece_limit(need["needed"])
    _, out, _ = _pledge(api, need, limit)
    assert _pledge(api, need, 1)[0] == 409
    api.post(f"/api/receivers/{need['receiverId']}/receive-by-code",
             {"code": out["pledge"]["code"]}, headers={"x-home-key": f"demo-key-{need['receiverId']}"})
    assert _pledge(api, need, 1)[0] == 201, "a delivered pledge is no longer held open"


def test_cancelling_frees_the_donor_too(api):
    need = _big_need(api)
    limit = open_piece_limit(need["needed"])
    _, out, _ = _pledge(api, need, limit)
    p = out["pledge"]
    assert _pledge(api, need, 1)[0] == 409
    assert api.post(f"/api/pledges/{p['receiverId']}/{p['pledgeId']}/cancel", {"code": p["code"]})[0] == 200
    assert _pledge(api, need, 1)[0] == 201


def test_a_whole_small_need_is_still_one_donor_s_to_fill(api):
    """The floor matters: nobody should be told to come back for a need of four blankets."""
    small = next((n for n in api.store.list_needs() if 0 < n["remaining"] <= 4), None)
    if small is None:
        pytest.skip("the sample board has no need of four or fewer")
    assert _pledge(api, small, small["remaining"])[0] == 201


# ------------------------------------------------------------------ what it does not claim


def test_a_second_phone_number_gets_its_own_allowance(api):
    """Honest about the limit: it raises the cost of blocking a need, it doesn't remove it.

    Someone set on emptying the board can still do it with more phone numbers, and the README
    says so rather than calling this a fix.
    """
    need = _big_need(api)
    limit = open_piece_limit(need["needed"])
    assert _pledge(api, need, limit)[0] == 201
    blocked, _, _ = _pledge(api, need, 1)
    fresh, _, _ = _pledge(api, need, 1, phone=OTHER_PHONE)
    assert (blocked, fresh) == (409, 201)
