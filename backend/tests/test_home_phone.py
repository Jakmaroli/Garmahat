"""A home's phone number reaches a donor in one place only: their own open pledge, behind their code.

public_receiver() strips it from every list and public page on purpose. The single-pledge endpoint
adds it back for a donor standing at a locked gate, so these tests care as much about everywhere
else as about that one response.
"""
import json

CH = "home_chamundi"


def _make(api):
    need = api.need(CH, "jacket", "men", "L")
    status, out, _ = api.pledge(need)
    assert status == 201, out
    return need, out["pledge"]


def _home_phone(api):
    return api.store.get_receiver(CH)["phone"]


def _has_phone_key(value):
    """True if any dict anywhere in the response has a 'phone' key."""
    if isinstance(value, dict):
        return "phone" in value or any(_has_phone_key(v) for v in value.values())
    if isinstance(value, list):
        return any(_has_phone_key(v) for v in value)
    return False


def _assert_no_home_phone(api, data):
    assert not _has_phone_key(data), data
    assert _home_phone(api) not in json.dumps(data)


# ------------------------------------------------------------------ where it appears


def test_phone_is_on_the_pledge_with_the_right_code(api):
    _, p = _make(api)
    status, out, _ = api.get(f"/api/pledges/{p['receiverId']}/{p['pledgeId']}", query={"code": p["code"]})
    assert status == 200
    assert out["receiver"]["phone"] == _home_phone(api)


def test_phone_is_not_added_to_the_pledge_itself(api):
    _, p = _make(api)
    _, out, _ = api.get(f"/api/pledges/{p['receiverId']}/{p['pledgeId']}", query={"code": p["code"]})
    assert "phone" not in out["pledge"]
    assert "donorPhone" not in out["pledge"], "the donor's own number stays out of the donor view too"


def test_phone_is_not_given_for_a_finished_pledge(api):
    """Delivered, cancelled or expired: the number isn't needed any more, so it isn't handed out."""
    need, p = _make(api)
    assert api.post(f"/api/pledges/{p['receiverId']}/{p['pledgeId']}/cancel", {"code": p["code"]})[0] == 200
    _, out, _ = api.get(f"/api/pledges/{p['receiverId']}/{p['pledgeId']}", query={"code": p["code"]})
    _assert_no_home_phone(api, out)


# ------------------------------------------------------------------ where it must not


def test_wrong_code_gets_no_phone(api):
    _, p = _make(api)
    status, out, _ = api.get(f"/api/pledges/{p['receiverId']}/{p['pledgeId']}", query={"code": "WM-0000"})
    assert status == 403
    _assert_no_home_phone(api, out)


def test_missing_code_gets_no_phone(api):
    _, p = _make(api)
    status, out, _ = api.get(f"/api/pledges/{p['receiverId']}/{p['pledgeId']}")
    assert status == 403
    _assert_no_home_phone(api, out)


def test_a_code_for_another_pledge_gets_no_phone(api):
    need, first = _make(api)
    _, second_out, _ = api.pledge(need)
    second = second_out["pledge"]
    status, out, _ = api.get(f"/api/pledges/{first['receiverId']}/{first['pledgeId']}", query={"code": second["code"]})
    assert status == 403
    _assert_no_home_phone(api, out)


def test_public_lists_never_carry_the_phone(api):
    _make(api)
    for path in ("/api/receivers", f"/api/receivers/{CH}", "/api/needs", "/api/stats"):
        status, out, _ = api.get(path)
        assert status == 200, path
        _assert_no_home_phone(api, out)


def test_matching_never_carries_the_phone(api):
    status, out, _ = api.post("/api/match", {
        "origin": {"city": "Mysuru", "locality": "Nazarbad"}, "radiusKm": 25,
        "items": [{"category": "jacket", "group": "men", "size": "L", "qty": 2}],
    })
    assert status == 200
    assert out["results"], "the sample board should have a match to check"
    _assert_no_home_phone(api, out)


def test_creating_a_pledge_does_not_carry_the_phone(api):
    need = api.need(CH, "jacket", "men", "L")
    status, out, _ = api.pledge(need)
    assert status == 201
    _assert_no_home_phone(api, out)


def test_my_pledges_lookup_never_carries_the_phone(api):
    """My pledges sends several codes at once; it is a list, so the phone stays out of it."""
    _, p = _make(api)
    status, out, _ = api.post("/api/pledges/lookup", {"items": [
        {"receiverId": p["receiverId"], "pledgeId": p["pledgeId"], "code": p["code"]}]})
    assert status == 200 and len(out["items"]) == 1
    _assert_no_home_phone(api, out)


def test_the_homes_own_pledge_list_does_not_carry_the_phone(api):
    """The dashboard lists other donors' pledges; the home's number isn't in them."""
    _make(api)
    status, out, _ = api.get(f"/api/receivers/{CH}/pledges", headers=api.key(CH))
    assert status == 200 and out
    _assert_no_home_phone(api, out)


def test_a_delivered_receipt_does_not_carry_the_phone(api):
    _, p = _make(api)
    assert api.post(f"/api/receivers/{CH}/receive-by-code", {"code": p["code"]}, headers=api.key(CH))[0] == 200
    status, out, _ = api.get(f"/api/pledges/{p['receiverId']}/{p['pledgeId']}", query={"code": p["code"]})
    assert status == 200 and out["receipt"]
    _assert_no_home_phone(api, out)
