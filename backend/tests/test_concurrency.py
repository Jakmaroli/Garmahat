"""Pledges are atomic: many donors racing for the same pieces can never over-fill a need."""
import http.client
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import pytest

from conftest import BACKEND, assert_invariant, make_need, make_pledge, make_receiver
from store import Conflict, MemoryStore

PORT = 3105
BASE = f"http://127.0.0.1:{PORT}"


def test_memory_store_40_threads_race_for_12_pieces():
    s = MemoryStore()
    s.put_receiver(make_receiver("home_a"))
    need = make_need("home_a", qty=12)
    s.put_need(need)

    start = threading.Barrier(40)
    wins, losses, errors = [], [], []
    lock = threading.Lock()

    def donor():
        start.wait()
        try:
            p, _ = s.create_pledge(make_pledge(need, qty=1))
            with lock:
                wins.append(p["pledgeId"])
        except Conflict as e:
            with lock:
                losses.append(e.remaining)
        except Exception as e:  # pragma: no cover - would be a bug
            with lock:
                errors.append(repr(e))

    threads = [threading.Thread(target=donor) for _ in range(40)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)

    assert errors == []
    assert len(wins) == 12
    assert len(losses) == 28
    assert all(r == 0 for r in losses)
    n = s.get_need("home_a", need["needId"])
    assert (n["remaining"], n["pledged"]) == (0, 12)
    assert_invariant(n)
    assert len(s.list_pledges(receiver_id="home_a")) == 12


def test_memory_store_mixed_quantities_never_overfill():
    s = MemoryStore()
    s.put_receiver(make_receiver("home_a"))
    need = make_need("home_a", qty=20)
    s.put_need(need)
    qtys = [1, 2, 3, 4, 5] * 8

    def donor(q):
        try:
            s.create_pledge(make_pledge(need, qty=q))
            return q
        except Conflict:
            return 0

    with ThreadPoolExecutor(max_workers=16) as ex:
        got = list(ex.map(donor, qtys))
    n = s.get_need("home_a", need["needId"])
    assert sum(got) == n["pledged"] <= 20
    assert_invariant(n)


# ------------------------------------------------------------------ HTTP race


def _port_free(port):
    with socket.socket() as sock:
        return sock.connect_ex(("127.0.0.1", port)) != 0


def _request(method, path, body=None, headers=None, retries=0):
    """One HTTP call. With retries, a connection the server never accepted is tried again.

    local_server.py uses ThreadingHTTPServer's default listen backlog of 5, so a burst of 30
    connections can be reset before the server reads them. Such a request never reached the
    handler, so retrying it is safe; the test cross-checks the home's pledge list to prove
    no pledge was lost or doubled.
    """
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(retries + 1):
        req = urllib.request.Request(BASE + path, data=data, method=method,
                                     headers={"content-type": "application/json", **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"null")
        except (ConnectionResetError, http.client.RemoteDisconnected, urllib.error.URLError):
            if attempt == retries:
                raise
            time.sleep(0.05 * (attempt + 1))


@pytest.fixture
def server():
    if not _port_free(PORT):
        pytest.skip(f"port {PORT} is busy")
    env = dict(os.environ, SEED="1", QUIET="1")
    env.pop("TABLE_NAME", None)
    proc = subprocess.Popen([sys.executable, os.path.join(BACKEND, "local_server.py"), "--port", str(PORT)],
                            cwd=BACKEND, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    try:
        deadline = time.time() + 15
        while time.time() < deadline:
            if proc.poll() is not None:
                pytest.fail("local_server.py exited: " + proc.stderr.read().decode()[-2000:])
            try:
                if _request("GET", "/api/meta")[0] == 200:
                    break
            except (urllib.error.URLError, ConnectionError, OSError):
                time.sleep(0.1)
        else:
            pytest.fail("local_server.py did not start")
        yield proc
    finally:
        proc.kill()
        proc.wait(5)


@pytest.mark.http
def test_http_race_for_chamundi_mens_l_jackets(server):
    status, home = _request("GET", "/api/receivers/home_chamundi")
    assert status == 200
    need = next(n for n in home["needs"]
                if n["category"] == "jacket" and n["group"] == "men" and n["size"] == "L")
    before = need["remaining"]
    assert before > 0

    t = int(time.time())

    def body_for(i):
        # A different donor each time: one phone number pledging 30 times is the pledge cap's
        # business, and would hide whether the transaction itself holds.
        return {
            "receiverId": "home_chamundi", "needId": need["needId"], "qty": 1, "condition": "new",
            "donorName": "Racer", "donorPhone": f"+91 98450 {12000 + i:05d}", "handover": "dropoff",
            "slotStart": t + 600, "slotEnd": t + 4200,
        }

    attempts = 30
    assert attempts > before
    barrier = threading.Barrier(attempts)

    def fire(i):
        barrier.wait()
        return _request("POST", "/api/pledges", body_for(i), retries=8)

    with ThreadPoolExecutor(max_workers=attempts) as ex:
        results = list(ex.map(fire, range(attempts)))

    codes = [s for s, _ in results]
    wins = [b for s, b in results if s == 201]
    losses = [b for s, b in results if s == 409]
    assert len(wins) == before, codes
    assert len(losses) == attempts - before, codes
    assert all(b["remaining"] == 0 for b in losses)
    assert all("error" in b for b in losses)
    assert len({b["pledge"]["pledgeId"] for b in wins}) == before
    assert all("donorPhone" not in b["pledge"] for b in wins)

    status, home = _request("GET", "/api/receivers/home_chamundi")
    after = next(n for n in home["needs"] if n["needId"] == need["needId"])
    assert after["remaining"] == 0
    assert after["pledged"] == need["pledged"] + before
    assert_invariant(after)

    # The home sees exactly the winning pledges for this need, no more.
    status, pledges = _request("GET", "/api/receivers/home_chamundi/pledges",
                               headers={"x-home-key": "demo-key-home_chamundi"})
    assert status == 200
    racers = [p for p in pledges if p["needId"] == need["needId"] and p["donorName"] == "Racer"]
    assert sorted(p["pledgeId"] for p in racers) == sorted(b["pledge"]["pledgeId"] for b in wins)
