"""The scheduled job that releases pledges nobody delivered."""
import time

import pytest

import expire
from conftest import assert_invariant, make_need, make_pledge, make_receiver

GRACE = expire.GRACE_SECONDS


@pytest.fixture
def setup(store):
    store.put_receiver(make_receiver("home_a"))
    need = make_need("home_a", qty=20)
    store.put_need(need)
    return store, need


def test_grace_is_24_hours_by_default():
    assert GRACE == 24 * 3600


def test_releases_only_pledges_past_slot_end_plus_grace(setup):
    store, need = setup
    now = int(time.time())
    overdue, _ = store.create_pledge(make_pledge(need, qty=4, slot_end=now - GRACE - 60))
    in_grace, _ = store.create_pledge(make_pledge(need, qty=3, slot_end=now - GRACE + 600))
    upcoming, _ = store.create_pledge(make_pledge(need, qty=2, slot_end=now + 3600))
    before = store.get_need("home_a", need["needId"])
    assert (before["remaining"], before["pledged"]) == (11, 9)

    done = expire.run(store, now)

    assert done == [overdue["pledgeId"]]
    assert store.get_pledge("home_a", overdue["pledgeId"])["status"] == "expired"
    assert store.get_pledge("home_a", in_grace["pledgeId"])["status"] == "pledged"
    assert store.get_pledge("home_a", upcoming["pledgeId"])["status"] == "pledged"
    after = store.get_need("home_a", need["needId"])
    assert (after["remaining"], after["pledged"], after["received"]) == (15, 5, 0)
    assert_invariant(after)


def test_boundary_is_strict(setup):
    store, need = setup
    now = int(time.time())
    p, _ = store.create_pledge(make_pledge(need, qty=1, slot_end=now - GRACE))
    assert expire.run(store, now) == []           # exactly at slotEnd + grace: not yet
    assert expire.run(store, now + 1) == [p["pledgeId"]]


def test_received_and_released_pledges_are_left_alone(setup):
    store, need = setup
    old = int(time.time()) - 3 * 86400
    got, _ = store.create_pledge(make_pledge(need, qty=5, slot_end=old))
    gone, _ = store.create_pledge(make_pledge(need, qty=2, slot_end=old))
    store.settle_pledge("home_a", got["pledgeId"], "received")
    store.settle_pledge("home_a", gone["pledgeId"], "released")

    assert expire.run(store, int(time.time())) == []
    assert store.get_pledge("home_a", got["pledgeId"])["status"] == "received"
    assert store.get_pledge("home_a", gone["pledgeId"])["status"] == "released"
    n = store.get_need("home_a", need["needId"])
    assert (n["remaining"], n["pledged"], n["received"]) == (15, 0, 5)


def test_expired_pieces_can_be_pledged_again(setup):
    store, need = setup
    now = int(time.time())
    store.create_pledge(make_pledge(need, qty=20, slot_end=now - GRACE - 1))
    assert store.get_need("home_a", need["needId"])["remaining"] == 0
    expire.run(store, now)
    _, n = store.create_pledge(make_pledge(need, qty=20))
    assert n["remaining"] == 0 and n["pledged"] == 20
    assert_invariant(n)


def test_running_twice_is_idempotent(setup):
    store, need = setup
    now = int(time.time())
    store.create_pledge(make_pledge(need, qty=6, slot_end=now - GRACE - 1))
    assert len(expire.run(store, now)) == 1
    assert expire.run(store, now) == []
    n = store.get_need("home_a", need["needId"])
    assert (n["remaining"], n["pledged"]) == (20, 0)


def test_expires_across_homes(store):
    now = int(time.time())
    needs = []
    for rid, loc in (("home_a", "Nazarbad"), ("home_b", "Gokulam")):
        store.put_receiver(make_receiver(rid, locality=loc))
        n = make_need(rid, qty=5)
        store.put_need(n)
        needs.append(n)
        store.create_pledge(make_pledge(n, qty=5, slot_end=now - GRACE - 10))
    assert len(expire.run(store, now)) == 2
    for n in needs:
        assert store.get_need(n["receiverId"], n["needId"])["remaining"] == 5


def test_a_pledge_settled_meanwhile_is_skipped(memory_store):
    """If the home receives a pledge between the list and the settle, expire must not crash."""
    s = memory_store
    s.put_receiver(make_receiver("home_a"))
    need = make_need("home_a", qty=5)
    s.put_need(need)
    now = int(time.time())
    p, _ = s.create_pledge(make_pledge(need, qty=2, slot_end=now - GRACE - 1))
    stale = s.list_pledges(status="pledged")
    s.settle_pledge("home_a", p["pledgeId"], "received")
    s.list_pledges = lambda **kw: stale  # simulate the race
    assert expire.run(s, now) == []
    n = s.get_need("home_a", need["needId"])
    assert (n["remaining"], n["pledged"], n["received"]) == (3, 0, 2)


def test_handler_uses_app_store(monkeypatch, memory_store):
    import app

    memory_store.put_receiver(make_receiver("home_a"))
    need = make_need("home_a", qty=5)
    memory_store.put_need(need)
    p, _ = memory_store.create_pledge(make_pledge(need, qty=5, slot_end=int(time.time()) - GRACE - 100))
    monkeypatch.setattr(app, "_STORE", memory_store)
    out = expire.handler({}, None)
    assert out == {"expired": [p["pledgeId"]]}
