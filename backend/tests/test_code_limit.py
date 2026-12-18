"""A donor's code is 4 digits, so a home gets a limited number of tries per window.

Without this, anyone holding a home key (the sample homes' keys are public) could try all
10,000 codes and mark pledges received that were never handed over.
"""
import re
import time

import pytest

import seed
from conftest import make_receiver
from store import CODE_ATTEMPT_LIMIT, CODE_ATTEMPT_WINDOW, NotFound, pledge_code

CH = "home_chamundi"
KEY = {"x-home-key": f"demo-key-{CH}"}


# ------------------------------------------------------------------ store (memory and DynamoDB)


def test_pledge_code_shape():
    codes = {pledge_code() for _ in range(200)}
    assert all(re.fullmatch(r"WM-\d{4}", c) for c in codes)
    assert len(codes) > 100  # not stuck on a few values


def test_tries_are_limited_then_refused(store):
    store.put_receiver(make_receiver("home_a"))
    now = int(time.time())
    for _ in range(CODE_ATTEMPT_LIMIT):
        assert store.register_code_attempt("home_a", now) == (True, 0)
    allowed, retry = store.register_code_attempt("home_a", now + 5)
    assert allowed is False and 0 < retry <= CODE_ATTEMPT_WINDOW
    assert store.register_code_attempt("home_a", now + 6)[0] is False


def test_other_homes_are_not_affected(store):
    store.put_receiver(make_receiver("home_a"))
    store.put_receiver(make_receiver("home_b"))
    now = int(time.time())
    for _ in range(CODE_ATTEMPT_LIMIT + 3):
        store.register_code_attempt("home_a", now)
    assert store.register_code_attempt("home_b", now) == (True, 0)


def test_window_expiry_gives_fresh_tries(store):
    store.put_receiver(make_receiver("home_a"))
    now = int(time.time())
    for _ in range(CODE_ATTEMPT_LIMIT + 1):
        store.register_code_attempt("home_a", now)
    later = now + CODE_ATTEMPT_WINDOW + 1
    assert store.register_code_attempt("home_a", later) == (True, 0)
    for _ in range(CODE_ATTEMPT_LIMIT - 1):
        assert store.register_code_attempt("home_a", later)[0] is True
    assert store.register_code_attempt("home_a", later)[0] is False


def test_correct_code_clears_the_count(store):
    store.put_receiver(make_receiver("home_a"))
    now = int(time.time())
    for _ in range(CODE_ATTEMPT_LIMIT - 1):
        store.register_code_attempt("home_a", now)
    store.clear_code_attempts("home_a")
    for _ in range(CODE_ATTEMPT_LIMIT):
        assert store.register_code_attempt("home_a", now)[0] is True


def test_unknown_home(store):
    with pytest.raises(NotFound):
        store.register_code_attempt("nope")
    store.clear_code_attempts("nope")  # harmless


# ------------------------------------------------------------------ API


def _wrong_code(api):
    """A code no open pledge at this home uses."""
    used = {p["code"] for p in api.store.list_pledges(receiver_id=CH, status="pledged")}
    return next(f"WM-{n:04d}" for n in range(10_000) if f"WM-{n:04d}" not in used)


def test_wrong_codes_lock_the_home_out_even_for_the_right_code(api):
    wrong = _wrong_code(api)
    for _ in range(CODE_ATTEMPT_LIMIT):
        assert api.post(f"/api/receivers/{CH}/receive-by-code", {"code": wrong}, headers=KEY)[0] == 404
    status, out, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": wrong}, headers=KEY)
    assert status == 429 and out["retryAfter"] > 0 and "Too many wrong codes" in out["error"]
    # the real code is refused too: the point is that guessing stops paying off
    status, _, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": seed.DEMO_CODE}, headers=KEY)
    assert status == 429


def test_lock_covers_all_three_code_routes(api):
    wrong = _wrong_code(api)
    for _ in range(CODE_ATTEMPT_LIMIT):
        api.post(f"/api/receivers/{CH}/code-photo-url", {"code": wrong, "contentType": "image/jpeg"}, headers=KEY)
    pid = api.store.list_pledges(receiver_id=CH, status="pledged")[0]["pledgeId"]
    assert api.post(f"/api/receivers/{CH}/code-photo-url", {"code": wrong}, headers=KEY)[0] == 429
    assert api.post(f"/api/receivers/{CH}/receive-by-code", {"code": wrong}, headers=KEY)[0] == 429
    assert api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": wrong}, headers=KEY)[0] == 429


def test_guessing_by_pledge_id_is_limited_too(api):
    pid = api.store.list_pledges(receiver_id=CH, status="pledged")[0]["pledgeId"]
    real = api.store.get_pledge(CH, pid)["code"]
    wrong = next(f"WM-{n:04d}" for n in range(10_000) if f"WM-{n:04d}" != real)
    for _ in range(CODE_ATTEMPT_LIMIT):
        assert api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": wrong}, headers=KEY)[0] == 403
    assert api.post(f"/api/receivers/{CH}/pledges/{pid}/receive", {"code": real}, headers=KEY)[0] == 429


def test_honest_home_is_never_slowed_down(api):
    """Typos are fine: a correct code resets the count."""
    wrong = _wrong_code(api)
    for _ in range(CODE_ATTEMPT_LIMIT - 1):
        api.post(f"/api/receivers/{CH}/receive-by-code", {"code": wrong}, headers=KEY)
    status, res, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": seed.DEMO_CODE}, headers=KEY)
    assert status == 200 and res["pledge"]["status"] == "received"
    for _ in range(CODE_ATTEMPT_LIMIT):  # a full set of tries again
        assert api.post(f"/api/receivers/{CH}/receive-by-code", {"code": wrong}, headers=KEY)[0] == 404


def test_lock_ends_after_the_window(api):
    wrong = _wrong_code(api)
    for _ in range(CODE_ATTEMPT_LIMIT + 1):
        api.post(f"/api/receivers/{CH}/receive-by-code", {"code": wrong}, headers=KEY)
    api.store.update_receiver(CH, {"codeWindowStart": int(time.time()) - CODE_ATTEMPT_WINDOW - 5})
    status, res, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": seed.DEMO_CODE}, headers=KEY)
    assert status == 200 and res["pledge"]["status"] == "received"


def test_strangers_cannot_lock_a_home_out(api):
    wrong = _wrong_code(api)
    for _ in range(CODE_ATTEMPT_LIMIT * 3):
        assert api.post(f"/api/receivers/{CH}/receive-by-code", {"code": wrong},
                        headers={"x-home-key": "not-the-key"})[0] == 401
    status, res, _ = api.post(f"/api/receivers/{CH}/receive-by-code", {"code": seed.DEMO_CODE}, headers=KEY)
    assert status == 200


def test_attempt_counters_never_reach_clients(api):
    wrong = _wrong_code(api)
    api.post(f"/api/receivers/{CH}/receive-by-code", {"code": wrong}, headers=KEY)
    _, listing, _ = api.get("/api/receivers")
    _, one, _ = api.get(f"/api/receivers/{CH}")
    _, login, _ = api.post("/api/auth/home", {"receiverId": CH, "homeKey": f"demo-key-{CH}"})
    for blob in (str(listing), str(one), str(login)):
        assert "codeAttempts" not in blob and "codeWindowStart" not in blob
