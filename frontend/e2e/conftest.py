"""Fixtures for the end-to-end suite: real API + Vite dev server + headless Chromium.

Run from frontend/:  npm run e2e   (or: python3 -m pytest e2e -q)
"""
import re
import sys
from pathlib import Path

import pytest
from playwright.sync_api import expect, sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import servers  # noqa: E402

expect.set_options(timeout=10_000)

PHONE = {"width": 390, "height": 844}
DESKTOP = {"width": 1280, "height": 800}


@pytest.fixture(scope="session")
def app(tmp_path_factory):
    """Fresh API (seeded) and web server for the whole run. Logs land in pytest's tmp dir."""
    log_dir = tmp_path_factory.mktemp("servers")
    with servers.running_app(log_dir) as urls:
        urls["log_dir"] = log_dir
        yield urls


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch(**servers.chromium_launch_kwargs())
        yield b
        b.close()


@pytest.fixture
def new_context(browser, app):
    """Factory for isolated browser contexts (each has its own localStorage, like a separate phone)."""
    made = []

    def make(viewport=PHONE, reduced_motion="reduce", **kw):
        ctx = browser.new_context(viewport=viewport, reduced_motion=reduced_motion, timezone_id="Asia/Kolkata",
                                  locale="en-IN", base_url=app["web"], **kw)
        ctx.set_default_timeout(10_000)
        made.append(ctx)
        return ctx

    yield make
    if not servers.SINGLE_PROCESS:
        for ctx in made:
            ctx.close()


@pytest.fixture
def page(new_context):
    return new_context().new_page()


# ------------------------------------------------------------------ helpers shared by the tests

def spoken_text(locator):
    """The text a screen reader gets: aria-hidden parts dropped, whitespace collapsed.
    Count figures render the rolling digits aria-hidden plus an sr-only copy, so this reads each number once."""
    return locator.evaluate(
        """el => {
            const c = el.cloneNode(true);
            c.querySelectorAll('[aria-hidden="true"]').forEach(n => n.remove());
            return c.textContent.replace(/\\s+/g, ' ').trim();
        }"""
    )


def expect_spoken(locator, pattern, timeout=10_000):
    """Wait until spoken_text(locator) matches pattern (str = substring, or compiled regex)."""
    import time

    deadline = time.time() + timeout / 1000
    text = ""
    while time.time() < deadline:
        text = spoken_text(locator)
        if (pattern.search(text) if isinstance(pattern, re.Pattern) else pattern in text):
            return text
        time.sleep(0.1)
    raise AssertionError(f"Expected {pattern!r} in spoken text, got: {text!r}")


def en_in(n):
    """Format like toLocaleString('en-IN'): 12,34,567."""
    s = str(int(n))
    if len(s) <= 3:
        return s
    head, tail = s[:-3], s[-3:]
    parts = []
    while len(head) > 2:
        parts.insert(0, head[-2:])
        head = head[:-2]
    if head:
        parts.insert(0, head)
    return ",".join(parts) + "," + tail


def sign_in_demo_home(page):
    page.goto("/#/sign-in")
    page.get_by_role("button", name="Use the demo home").click()
    expect(page).to_have_url(re.compile(r"#/dashboard"))
    expect(page.get_by_role("heading", level=1, name="Chamundi Night Shelter")).to_be_visible()


def home_pledges(rid, key=None):
    status, data = servers.http_json("GET", f"{servers.API}/api/receivers/{rid}/pledges",
                                     headers={"x-home-key": key or f"demo-key-{rid}"})
    assert status == 200, data
    return data


_PIDS = {}  # code -> pledgeId, so a pledge stays findable after it is received


def new_pledge(rid, qty=1):
    """Pledge one piece to the first open need at this home, straight through the API. Returns the
    donor's view of the pledge (with its code)."""
    import time
    status, home = servers.http_json("GET", f"{servers.API}/api/receivers/{rid}")
    assert status == 200, home
    need = next(n for n in home["needs"] if n["status"] == "open" and n["remaining"] >= qty)
    now = int(time.time())
    status, out = servers.http_json("POST", f"{servers.API}/api/pledges", body={
        "receiverId": rid, "needId": need["needId"], "qty": qty, "donorName": "Test Donor",
        "donorPhone": "9876543210", "slotStart": now + 3600, "slotEnd": now + 7200})
    assert status in (200, 201), out
    return out["pledge"]


def pledge_by_code(rid, code):
    """The home's view of the pledge with this code. Homes never see codes, so ask the server to
    resolve the code (the same call the dashboard makes before a handover photo)."""
    status, ticket = servers.http_json("POST", f"{servers.API}/api/receivers/{rid}/code-photo-url",
                                       body={"code": code, "contentType": "image/jpeg"},
                                       headers={"x-home-key": f"demo-key-{rid}"})
    if status == 200:
        _PIDS[code] = ticket["pledgeId"]
    assert code in _PIDS, f"No open pledge {code} at {rid}: {ticket}"
    hit = [p for p in home_pledges(rid) if p["pledgeId"] == _PIDS[code]]
    assert hit, f"No pledge {code} at {rid}"
    return {**hit[0], "code": code}
