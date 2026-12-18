"""Store behaviour, run against MemoryStore and a moto-backed DynamoStore."""
import pytest

from conftest import assert_invariant, make_need, make_pledge, make_receiver
from store import Conflict, NotFound


@pytest.fixture
def home(store):
    r = make_receiver("home_a", city="Mysuru", locality="Nazarbad")
    store.put_receiver(r)
    return r


@pytest.fixture
def need(store, home):
    n = make_need("home_a", qty=12)
    store.put_need(n)
    return n


# ------------------------------------------------------------------ receivers


def test_receivers_put_get_list_by_city(store):
    store.put_receiver(make_receiver("home_a", city="Mysuru", locality="Nazarbad"))
    store.put_receiver(make_receiver("home_b", city="Mysuru", locality="Gokulam"))
    store.put_receiver(make_receiver("home_c", city="Bengaluru", locality="Jayanagar"))

    got = store.get_receiver("home_b")
    assert got["name"] == "Test home home_b"
    assert got["locality"] == "Gokulam"
    assert isinstance(got["lat"], float) and isinstance(got["createdAt"], int)
    assert got["dropoffHours"] == {"days": ["Mon", "Tue"], "from": "10:00", "to": "18:00"}

    assert {r["receiverId"] for r in store.list_receivers()} == {"home_a", "home_b", "home_c"}
    assert {r["receiverId"] for r in store.list_receivers(city="Mysuru")} == {"home_a", "home_b"}
    assert {r["receiverId"] for r in store.list_receivers(city="Bengaluru")} == {"home_c"}
    assert store.list_receivers(city="Chennai") == []


def test_receiver_keeps_its_type(store, request):
    if "dynamo" in request.node.callspec.id:
        pytest.xfail("BUG: DynamoStore._clean drops every 'type' attribute, so a home read back from "
                     "DynamoDB has no 'type' (night_shelter/orphanage/...); /api/needs?type= then raises KeyError")
    store.put_receiver(make_receiver("home_a", type="orphanage"))
    assert store.get_receiver("home_a")["type"] == "orphanage"
    assert store.list_receivers()[0]["type"] == "orphanage"


def test_receiver_not_found(store):
    with pytest.raises(NotFound):
        store.get_receiver("home_missing")


def test_returned_copies_are_not_live(store, home):
    got = store.get_receiver("home_a")
    got["name"] = "changed"
    assert store.get_receiver("home_a")["name"] == home["name"]


def test_update_receiver(store, home):
    got = store.update_receiver("home_a", {"verified": True, "verifiedAt": 1234})
    assert got["verified"] is True and got["verifiedAt"] == 1234
    again = store.get_receiver("home_a")
    assert again["verified"] is True and again["name"] == home["name"]
    with pytest.raises(NotFound):
        store.update_receiver("home_missing", {"verified": True})


# ------------------------------------------------------------------ needs


def test_needs_by_city_and_by_receiver(store):
    store.put_receiver(make_receiver("home_a", city="Mysuru", locality="Nazarbad"))
    store.put_receiver(make_receiver("home_b", city="Mysuru", locality="Gokulam"))
    store.put_receiver(make_receiver("home_c", city="Bengaluru", locality="Jayanagar"))
    a1 = make_need("home_a", created=1000)
    a2 = make_need("home_a", category="blanket", group="any", size="Free", created=3000)
    b1 = make_need("home_b", created=2000)
    c1 = make_need("home_c", city="Bengaluru", created=4000)
    for n in (a1, a2, b1, c1):
        store.put_need(n)

    by_a = store.list_needs(receiver_id="home_a")
    assert [n["needId"] for n in by_a] == [a2["needId"], a1["needId"]]  # newest first
    mysuru = store.list_needs(city="Mysuru")
    assert [n["needId"] for n in mysuru] == [a2["needId"], b1["needId"], a1["needId"]]
    assert [n["needId"] for n in store.list_needs(city="Bengaluru")] == [c1["needId"]]
    assert len(store.list_needs()) == 4
    assert store.list_needs(receiver_id="home_none") == []


def test_get_need_and_not_found(store, need):
    got = store.get_need("home_a", need["needId"])
    assert got == need
    with pytest.raises(NotFound):
        store.get_need("home_a", "need_missing")
    with pytest.raises(NotFound):
        store.get_need("home_other", need["needId"])


def test_put_need_overwrites(store, need):
    changed = dict(need, status="closed")
    store.put_need(changed)
    assert store.get_need("home_a", need["needId"])["status"] == "closed"
    assert len(store.list_needs(receiver_id="home_a")) == 1


def test_set_need_status_keeps_counts(store, need):
    p, _ = store.create_pledge(make_pledge(need, qty=4))
    n = store.set_need_status("home_a", need["needId"], "closed")
    assert n["status"] == "closed"
    assert (n["remaining"], n["pledged"]) == (8, 4)
    with pytest.raises(Conflict):
        store.create_pledge(make_pledge(need, qty=1))
    n = store.set_need_status("home_a", need["needId"], "open")
    assert n["status"] == "open" and (n["remaining"], n["pledged"]) == (8, 4)
    assert_invariant(n)
    with pytest.raises(NotFound):
        store.set_need_status("home_a", "need_missing", "closed")


def test_set_need_status_refuses_fulfilled(store, need):
    p, _ = store.create_pledge(make_pledge(need, qty=12))
    store.settle_pledge("home_a", p["pledgeId"], "received")
    with pytest.raises(Conflict):
        store.set_need_status("home_a", need["needId"], "open")
    assert store.get_need("home_a", need["needId"])["status"] == "fulfilled"


# ------------------------------------------------------------------ pledges


def test_pledge_decrements_remaining_and_increments_pledged(store, need):
    p, n = store.create_pledge(make_pledge(need, qty=5))
    assert p["status"] == "pledged" and p["qty"] == 5
    assert (n["remaining"], n["pledged"], n["received"]) == (7, 5, 0)
    assert_invariant(n)
    stored = store.get_need("home_a", need["needId"])
    assert (stored["remaining"], stored["pledged"]) == (7, 5)
    assert store.get_pledge("home_a", p["pledgeId"])["code"] == p["code"]


def test_pledge_exact_remaining_then_zero(store, need):
    _, n = store.create_pledge(make_pledge(need, qty=12))
    assert n["remaining"] == 0 and n["pledged"] == 12
    assert_invariant(n)
    with pytest.raises(Conflict) as e:
        store.create_pledge(make_pledge(need, qty=1))
    assert e.value.remaining == 0


def test_over_pledge_raises_conflict_with_remaining(store, need):
    store.create_pledge(make_pledge(need, qty=9))
    with pytest.raises(Conflict) as e:
        store.create_pledge(make_pledge(need, qty=4))
    assert e.value.remaining == 3
    n = store.get_need("home_a", need["needId"])
    assert (n["remaining"], n["pledged"]) == (3, 9)  # failed pledge changed nothing
    assert_invariant(n)
    assert len(store.list_pledges(receiver_id="home_a")) == 1


@pytest.mark.parametrize("status", ["closed", "fulfilled"])
def test_pledge_on_closed_need_fails(store, home, status):
    n = make_need("home_a", qty=10, status=status)
    store.put_need(n)
    with pytest.raises(Conflict) as e:
        store.create_pledge(make_pledge(n, qty=1))
    assert e.value.remaining == 0
    got = store.get_need("home_a", n["needId"])
    assert (got["remaining"], got["pledged"]) == (10, 0)
    assert store.list_pledges(receiver_id="home_a") == []


def test_pledge_on_missing_need_is_not_found(store, home):
    ghost = make_need("home_a", qty=5)  # never stored
    with pytest.raises(NotFound):
        store.create_pledge(make_pledge(ghost, qty=1))


def test_list_pledges_filters(store, home):
    n1, n2 = make_need("home_a"), make_need("home_a", size="XL")
    store.put_need(n1)
    store.put_need(n2)
    store.put_receiver(make_receiver("home_b", locality="Gokulam"))
    nb = make_need("home_b")
    store.put_need(nb)
    p1, _ = store.create_pledge(make_pledge(n1, qty=1))
    p2, _ = store.create_pledge(make_pledge(n2, qty=2))
    p3, _ = store.create_pledge(make_pledge(nb, qty=3))
    store.settle_pledge("home_a", p2["pledgeId"], "received")

    assert {p["pledgeId"] for p in store.list_pledges(receiver_id="home_a")} == {p1["pledgeId"], p2["pledgeId"]}
    assert [p["pledgeId"] for p in store.list_pledges(receiver_id="home_a", status="pledged")] == [p1["pledgeId"]]
    assert [p["pledgeId"] for p in store.list_pledges(receiver_id="home_a", status="received")] == [p2["pledgeId"]]
    assert {p["pledgeId"] for p in store.list_pledges(status="pledged")} == {p1["pledgeId"], p3["pledgeId"]}
    with pytest.raises(NotFound):
        store.get_pledge("home_b", p1["pledgeId"])


# ------------------------------------------------------------------ settling


@pytest.mark.parametrize("final,expect", [
    ("received", (7, 0, 5)),
    ("released", (12, 0, 0)),
    ("expired", (12, 0, 0)),
])
def test_settle_updates_counts(store, need, final, expect):
    p, _ = store.create_pledge(make_pledge(need, qty=5))
    sp, n = store.settle_pledge("home_a", p["pledgeId"], final)
    assert sp["status"] == final
    assert (n["remaining"], n["pledged"], n["received"]) == expect
    assert_invariant(n)
    stored = store.get_need("home_a", need["needId"])
    assert (stored["remaining"], stored["pledged"], stored["received"]) == expect
    assert store.get_pledge("home_a", p["pledgeId"])["status"] == final
    assert store.get_pledge("home_a", p["pledgeId"]).get("settledAt")


def test_settle_returns_settled_at_and_received_at(store, need):
    p, _ = store.create_pledge(make_pledge(need, qty=1))
    sp, _ = store.settle_pledge("home_a", p["pledgeId"], "received")
    assert sp.get("settledAt") and sp.get("receivedAt") == sp["settledAt"]
    stored = store.get_pledge("home_a", p["pledgeId"])
    assert stored["settledAt"] == sp["settledAt"] and stored["receivedAt"] == sp["receivedAt"]

    p2, _ = store.create_pledge(make_pledge(need, qty=1))
    sp2, _ = store.settle_pledge("home_a", p2["pledgeId"], "released")
    assert sp2.get("settledAt") and not sp2.get("receivedAt")


def test_settle_saves_extra_fields(store, need):
    p, _ = store.create_pledge(make_pledge(need, qty=2))
    key = f"photos/home_a/{p['pledgeId']}/{'a' * 32}.jpg"
    sp, _ = store.settle_pledge("home_a", p["pledgeId"], "received", {"photoKey": key})
    assert sp["photoKey"] == key
    assert store.get_pledge("home_a", p["pledgeId"])["photoKey"] == key


@pytest.mark.parametrize("field", ["status", "qty", "code", "receivedAt", "needId"])
def test_settle_extra_cannot_overwrite_protected_fields(store, need, field):
    p, _ = store.create_pledge(make_pledge(need, qty=2))
    with pytest.raises(ValueError):
        store.settle_pledge("home_a", p["pledgeId"], "received", {field: "x"})
    assert store.get_pledge("home_a", p["pledgeId"])["status"] == "pledged"
    assert_invariant(store.get_need("home_a", need["needId"]))


def test_settle_to_unknown_status_is_rejected(store, need):
    p, _ = store.create_pledge(make_pledge(need, qty=1))
    with pytest.raises(ValueError):
        store.settle_pledge("home_a", p["pledgeId"], "pledged")


@pytest.mark.parametrize("first", ["received", "released", "expired"])
@pytest.mark.parametrize("second", ["received", "released", "expired"])
def test_settling_twice_raises_conflict(store, need, first, second):
    p, _ = store.create_pledge(make_pledge(need, qty=4))
    store.settle_pledge("home_a", p["pledgeId"], first)
    before = store.get_need("home_a", need["needId"])
    with pytest.raises(Conflict):
        store.settle_pledge("home_a", p["pledgeId"], second)
    after = store.get_need("home_a", need["needId"])
    assert (after["remaining"], after["pledged"], after["received"]) == \
        (before["remaining"], before["pledged"], before["received"])
    assert store.get_pledge("home_a", p["pledgeId"])["status"] == first


def test_settle_unknown_pledge_is_not_found(store, need):
    with pytest.raises(NotFound):
        store.settle_pledge("home_a", "pl_missing", "received")


def test_fully_received_need_becomes_fulfilled(store, need):
    p1, _ = store.create_pledge(make_pledge(need, qty=7))
    p2, _ = store.create_pledge(make_pledge(need, qty=5))
    _, n = store.settle_pledge("home_a", p1["pledgeId"], "received")
    assert n["status"] == "open"
    _, n = store.settle_pledge("home_a", p2["pledgeId"], "received")
    assert n["status"] == "fulfilled"
    assert store.get_need("home_a", need["needId"])["status"] == "fulfilled"
    assert_invariant(n)
    with pytest.raises(Conflict):
        store.create_pledge(make_pledge(need, qty=1))


def test_release_puts_pieces_back_for_other_donors(store, need):
    p1, _ = store.create_pledge(make_pledge(need, qty=12))
    with pytest.raises(Conflict):
        store.create_pledge(make_pledge(need, qty=1))
    store.settle_pledge("home_a", p1["pledgeId"], "released")
    _, n = store.create_pledge(make_pledge(need, qty=12))
    assert n["remaining"] == 0 and n["pledged"] == 12
    assert_invariant(n)


def test_release_on_closed_need_keeps_it_closed(store, need):
    p, _ = store.create_pledge(make_pledge(need, qty=3))
    store.set_need_status("home_a", need["needId"], "closed")
    _, n = store.settle_pledge("home_a", p["pledgeId"], "released")
    assert n["status"] == "closed"
    assert_invariant(n)


def test_invariant_holds_through_a_mixed_sequence(store, need):
    nid = need["needId"]

    def check():
        assert_invariant(store.get_need("home_a", nid))

    check()
    a, _ = store.create_pledge(make_pledge(need, qty=3)); check()
    b, _ = store.create_pledge(make_pledge(need, qty=4)); check()
    c, _ = store.create_pledge(make_pledge(need, qty=5)); check()
    with pytest.raises(Conflict):
        store.create_pledge(make_pledge(need, qty=1))
    check()
    store.settle_pledge("home_a", a["pledgeId"], "received"); check()
    store.settle_pledge("home_a", b["pledgeId"], "released"); check()
    d, _ = store.create_pledge(make_pledge(need, qty=4)); check()
    store.settle_pledge("home_a", c["pledgeId"], "expired"); check()
    with pytest.raises(Conflict):
        store.settle_pledge("home_a", c["pledgeId"], "received")
    check()
    store.settle_pledge("home_a", d["pledgeId"], "received"); check()
    n = store.get_need("home_a", nid)
    assert (n["remaining"], n["pledged"], n["received"]) == (5, 0, 7)


def test_seed_loads_into_store(store):
    import seed

    seed.load(store)
    homes = store.list_receivers()
    assert len(homes) == len(seed.HOMES)
    assert len(store.list_needs()) == sum(len(v) for v in seed.NEEDS.values())
    for n in store.list_needs():
        assert_invariant(n)
        assert n["status"] == "open"


# ------------------------------------------------------------------ dynamo construction


def test_dynamo_store_built_like_get_store_can_pledge():
    """Regression: transactions need a low-level client; the resource's client double-serialises."""
    import boto3
    from moto import mock_aws

    from conftest import TABLE, create_table
    from store import DynamoStore

    with mock_aws():
        create_table(boto3.client("dynamodb", region_name="us-east-1"))
        s = DynamoStore(TABLE)  # what app.get_store() does when TABLE_NAME is set
        s.put_receiver(make_receiver("home_a"))
        n = make_need("home_a", qty=3)
        s.put_need(n)
        p, got = s.create_pledge(make_pledge(n, qty=2))
        assert got["remaining"] == 1
        _, got = s.settle_pledge("home_a", p["pledgeId"], "received")
        assert got["received"] == 2
