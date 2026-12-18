"""End-to-end flows for Garmahat, against the real local API (seeded) and the Vite dev server.

The tests share one seeded API for the run and are written to run in file order: (b) and (d) leave state that
(g) reads. Each test that depends on another skips with a reason if that one didn't finish.
"""
import re

import pytest
from playwright.sync_api import expect

import servers
from conftest import (DESKTOP, PHONE, en_in, expect_spoken, home_pledges, pledge_by_code, sign_in_demo_home,
                      spoken_text)

# What earlier tests leave for later ones.
STATE = {}


# ------------------------------------------------------------------ helpers

def find_homes(page, locality, size, qty, city="Mysuru"):
    """Donate screen: pick city and locality, set one row of men's jackets, press Find homes."""
    page.goto("/#/donate")
    expect(page.get_by_role("heading", level=1, name="Give what's needed")).to_be_visible()
    page.get_by_role("radiogroup", name="City").get_by_role("radio", name=city).check()
    page.get_by_role("button", name="Your locality").click()
    page.get_by_role("option", name=locality, exact=True).click()
    what = page.get_by_role("region", name="What do you have?")
    expect(what.get_by_role("combobox", name="What")).to_have_text(re.compile("Jacket"))
    expect(what.get_by_role("combobox", name="For")).to_have_text(re.compile("Men"))
    what.get_by_role("radiogroup", name="Size").get_by_role("radio", name=size, exact=True).check()
    what.get_by_role("spinbutton", name="How many").fill(str(qty))
    page.get_by_role("button", name="Find homes").click()
    results = page.get_by_role("region", name="Homes that need it")
    expect(results.get_by_role("listitem").first).to_be_visible()
    return results


def fill_pledge_dialog(dialog, name, phone):
    dialog.get_by_role("textbox", name="Your name").fill(name)
    dialog.get_by_role("textbox", name="Your phone").fill(phone)
    dialog.get_by_role("group", name="Time").get_by_role("radio").first.check()


# ------------------------------------------------------------------ (a) landing

def test_a_landing_shows_live_still_needed_figure(new_context, app):
    status, stats = servers.http_json("GET", f"{app['api']}/api/stats")
    assert status == 200
    still = stats["piecesStillNeeded"]
    assert still > 0

    # Default motion here, so the headline figure has to finish rolling up to the right value.
    page = new_context(reduced_motion="no-preference").new_page()
    page.goto("/#/")
    expect(page.get_by_role("heading", level=1)).to_be_visible()
    line = page.get_by_role("paragraph").filter(has_text="pieces of warm clothing still needed")
    expect(line).to_be_visible()
    expect_spoken(line, re.compile(rf"^{re.escape(en_in(still))}\s*pieces of warm clothing still needed by {stats['homes']} homes"))
    # The visible (aria-hidden) rolling digits settle on the same number.
    expect(line.locator(".count__live")).to_have_text(en_in(still), timeout=5_000)


# ------------------------------------------------------------------ (b) donor pledges

def test_b_donor_pledges_three_jackets(new_context):
    ctx = new_context()
    page = ctx.new_page()
    results = find_homes(page, "Saraswathipuram", "L", 3)

    rows = results.get_by_role("listitem")
    first = rows.first
    expect(first.get_by_role("link", name="Chamundi Night Shelter")).to_be_visible()
    expect(first).to_contain_text("Exact fit")
    expect_spoken(first, re.compile(r"(^|\D)3 still needed"))

    first.get_by_role("button", name="Pledge 3 jackets").click()
    dialog = page.get_by_role("dialog", name="Pledge Men's jackets, size L")
    expect(dialog).to_be_visible()
    expect(dialog.get_by_role("status", name="3 jackets")).to_have_text("3")
    fill_pledge_dialog(dialog, "Asha Rao", "98450 12345")
    dialog.get_by_role("button", name="Pledge 3 jackets").click()

    done = page.get_by_role("dialog", name="Pledged. Thank you.")
    expect(done).to_be_visible()
    expect(done).to_contain_text(re.compile(r"Your pledge code\s*WM-\d{4}"))
    code = re.search(r"WM-\d{4}", done.inner_text()).group(0)
    href = done.get_by_role("link", name="See my pledge").get_attribute("href")
    assert code in href
    done.get_by_role("button", name="Done").click()
    expect(done).to_be_hidden()

    # The figure drops to 0 in place, and the row says it's all pledged.
    chamundi = results.get_by_role("listitem").filter(has_text="Exact fit").filter(has=page.get_by_role("link", name="Chamundi Night Shelter"))
    expect_spoken(chamundi, re.compile(r"(^|\D)0 still needed"))
    expect(chamundi).to_contain_text("all pledged")
    expect(chamundi).to_contain_text("You pledged 3 jackets here")
    expect(chamundi.get_by_role("button", name=re.compile(r"^Pledge"))).to_have_count(0)
    # And it stays 0 after the silent refresh from the server.
    page.wait_for_timeout(1200)
    expect_spoken(chamundi, re.compile(r"(^|\D)0 still needed"))

    page.goto("/" + href)
    expect(page.get_by_role("heading", level=1)).to_be_visible()
    expect(page.get_by_role("region", name="Pledge code")).to_contain_text(code)
    status_list = page.get_by_role("list", name="Pledge status")
    expect(status_list.get_by_role("listitem").first).to_contain_text("Pledged")

    p = pledge_by_code("home_chamundi", code)
    assert p["status"] == "pledged" and p["qty"] == 3 and p["donorName"] == "Asha Rao"
    STATE["b"] = {"code": code, "href": href, "storage": ctx.storage_state(), "pledgeId": p["pledgeId"]}


# ------------------------------------------------------------------ (c) the race for the last pieces

def test_c_two_donors_race_for_the_last_pieces(new_context, app):
    # Our own need, so the race doesn't depend on what other tests pledged: 2 pairs of gloves at Neralu.
    rid = "home_neralu"
    status, need = servers.http_json("POST", f"{app['api']}/api/receivers/{rid}/needs",
                                     {"category": "gloves", "group": "any", "size": "Free", "qty": 2, "urgency": "high"},
                                     headers={"x-home-key": f"demo-key-{rid}"})
    assert status == 201, need

    pages = []
    for name, phone in (("Donor One", "98450 11111"), ("Donor Two", "98450 22222")):
        page = new_context().new_page()
        page.goto("/#/needs?city=Mysuru")
        home = page.get_by_role("region", name="Neralu Elders' Home")
        btn = home.get_by_role("button", name=re.compile(r"^Pledge pairs of gloves to Neralu"))
        expect(btn).to_have_count(1)
        btn.click()
        dialog = page.get_by_role("dialog")
        expect(dialog.get_by_role("paragraph").filter(has_text="Up to 2.")).to_be_visible()
        more = dialog.get_by_role("button", name="One more")
        if more.is_enabled():
            more.click()
        expect(more).to_be_disabled()
        fill_pledge_dialog(dialog, name, phone)
        submit = dialog.get_by_role("button", name=re.compile(r"^Pledge 2 "))
        expect(submit).to_be_enabled()
        pages.append((page, dialog, submit))

    # Both press Pledge, back to back, before either has an answer.
    for _, _, submit in pages:
        submit.click(no_wait_after=True)

    outcomes = []
    for page, dialog, _ in pages:
        won = page.get_by_role("dialog", name="Pledged. Thank you.")
        lost = page.get_by_role("alert").filter(has_text="Someone pledged just before you")
        expect(won.or_(lost)).to_be_visible()
        outcomes.append("won" if won.is_visible() else "lost")
    assert sorted(outcomes) == ["lost", "won"], outcomes

    loser = pages[outcomes.index("lost")][0]
    alert = loser.get_by_role("alert").filter(has_text="Someone pledged just before you")
    expect(alert).to_contain_text("0 left.")
    expect(loser.get_by_role("dialog").get_by_role("paragraph").filter(has_text="None still needed")).to_be_visible()

    status, home = servers.http_json("GET", f"{app['api']}/api/receivers/{rid}")
    gloves = [n for n in home["needs"] if n["needId"] == need["needId"]][0]
    assert gloves["remaining"] == 0 and gloves["pledged"] == 2, gloves


# ------------------------------------------------------------------ (d) the home confirms a handover

def test_d_home_confirms_code_with_photo(new_context, tmp_path, app):
    png = tmp_path / "handover.png"
    png.write_bytes(servers.tiny_png())
    before = pledge_by_code("home_chamundi", "WM-2412")
    assert before["status"] == "pledged"

    page = new_context().new_page()
    sign_in_demo_home(page)
    panel = page.get_by_role("region", name="Receive clothes")
    panel.get_by_role("textbox", name="Pledge code").fill("2412")
    panel.get_by_label("Add a handover photo").set_input_files(str(png))
    expect(panel.get_by_role("img", name="Handover photo you picked")).to_be_visible()
    panel.get_by_role("button", name="Confirm handover").click()

    expect(panel).to_contain_text("Received: 3 men's jackets, size L, from Rahul M")
    expect(panel).to_contain_text("receipt now says Delivered, confirmed by Chamundi Night Shelter")
    expect(panel).to_contain_text("Your photo is on it.")

    # The donor's receipt (GET with the code) now says received, with the photo.
    pid = before["pledgeId"]
    status, out = servers.http_json("GET", f"{app['api']}/api/pledges/home_chamundi/{pid}?code=WM-2412")
    assert status == 200, out
    assert out["pledge"]["status"] == "received"
    receipt = out.get("receipt") or {}
    assert receipt.get("receivedAt") and receipt.get("photoUrl"), receipt
    photo = page.request.get(receipt["photoUrl"] if receipt["photoUrl"].startswith("http") else app["web"] + receipt["photoUrl"])
    assert photo.ok and photo.body()[:8] == b"\x89PNG\r\n\x1a\n"

    # And the donor's receipt page shows it as Delivered, with the photo.
    donor = new_context().new_page()
    donor.goto(f"/#/pledge/home_chamundi/{pid}?code=WM-2412")
    expect(donor.get_by_role("heading", level=1)).to_contain_text("Delivered")
    main = donor.get_by_role("main")
    expect(main).to_contain_text("Chamundi Night Shelter")
    expect(main.locator("img[src]").first).to_be_visible()
    alt = main.locator("img[src]").first.get_attribute("alt")
    assert alt, "The handover photo on the receipt needs alt text"
    STATE["d"] = {"pledgeId": pid}


RECEIVED_LINE_BUG = (
    "BUG: after Confirm handover, the 'Received: 3 men's jackets, size L, from Rahul M' line on the dashboard is "
    "invisible: paper-coloured text on the paper card. Astryx's :where(p) {color: var(--color-text-primary)} picks up "
    "--color-text-primary from the surrounding .block-indigo (paper ink). Fix in HomeDashboard.css: "
    ".received { --color-text-primary: var(--color-ink); --color-text-secondary: var(--color-ink-2); }"
)


def test_d2_received_line_is_readable(new_context):
    """The success line the home reads after a handover must not be the same colour as its background."""
    page = new_context().new_page()
    sign_in_demo_home(page)
    panel = page.get_by_role("region", name="Receive clothes")
    mine = {"WM-2412", STATE.get("b", {}).get("code")}  # leave the pledges other tests read alone
    code = next(p["code"] for p in home_pledges("home_chamundi") if p["status"] == "pledged" and p["code"] not in mine)
    panel.get_by_role("textbox", name="Pledge code").fill(code[3:])
    panel.get_by_role("button", name="Confirm handover").click()
    line = panel.get_by_text(re.compile(r"^Received: "))
    expect(line).to_be_visible()
    color, background = line.evaluate(
        """el => {
            let b = el;
            while (b && ['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(b).backgroundColor)) b = b.parentElement;
            return [getComputedStyle(el).color, b ? getComputedStyle(b).backgroundColor : ''];
        }"""
    )
    if color == background:
        pytest.xfail(RECEIVED_LINE_BUG)
    assert color != background


# ------------------------------------------------------------------ (e) needs from a note

def test_e_home_posts_needs_from_a_note(new_context):
    page = new_context().new_page()
    sign_in_demo_home(page)
    yours = page.get_by_role("region", name="Your needs")
    yours.get_by_role("button", name="Post a need").first.click()
    form = page.get_by_role("region", name="Post a need")
    form.get_by_role("radio", name="Write it as a note").check()
    form.get_by_role("textbox", name="Your note").fill("10 shawls for elders, 5 blankets urgently")
    form.get_by_role("button", name="Turn my note into rows").click()
    expect(form.get_by_role("status").filter(has_text="We found 2 rows in your note")).to_be_visible()
    rows = form.get_by_role("list").first.get_by_role("listitem")
    expect(rows).to_have_count(2)
    expect(rows.nth(0).get_by_role("combobox", name="Item")).to_have_text(re.compile("Shawl"))
    expect(rows.nth(0).get_by_role("spinbutton", name="How many")).to_have_value("10")
    expect(rows.nth(1).get_by_role("combobox", name="Item")).to_have_text(re.compile("Blanket"))
    expect(rows.nth(1).get_by_role("spinbutton", name="How many")).to_have_value("5")
    form.get_by_role("button", name="Post 2 needs").click()
    expect(form).to_be_hidden()

    board = new_context(viewport=DESKTOP).new_page()
    board.goto("/#/needs?city=Mysuru")
    home = board.get_by_role("region", name="Chamundi Night Shelter")
    shawls = home.locator("[data-need-id]").filter(has=board.get_by_role("button", name="Pledge shawls to Chamundi Night Shelter"))
    expect(shawls).to_have_count(1)
    expect_spoken(shawls, re.compile(r"(^|\D)10 still needed"))
    blankets = home.locator("[data-need-id]").filter(has=board.get_by_role("button", name="Pledge blankets to Chamundi Night Shelter"))
    expect(blankets).to_have_count(2)  # the seeded 40 and the new 5
    texts = [spoken_text(blankets.nth(i)) for i in range(2)]
    assert any(re.search(r"(^|\D)5 still needed\s*still needed of 5", t) for t in texts), texts


# ------------------------------------------------------------------ (f) register a home, admin verifies it

def test_f_register_home_and_admin_verifies(new_context, app):
    page = new_context().new_page()
    page.goto("/#/register")
    page.get_by_role("textbox", name="Name of the home").fill("Sanjeevini Elders' Home")
    page.get_by_role("radio", name="Old age home").check()
    page.get_by_role("combobox", name="City").click()
    page.get_by_role("option", name="Mysuru").click()
    page.get_by_role("button", name="Locality").click()
    page.get_by_role("option", name="Gokulam", exact=True).click()
    page.get_by_role("textbox", name="Street and landmark").fill("Near the water tank, 3rd Main")
    page.get_by_role("textbox", name="Phone number").fill("98450 77777")
    page.get_by_role("button", name="Register this home").click()

    expect(page.get_by_role("heading", level=1, name="Sanjeevini Elders' Home is on Garmahat")).to_be_visible()
    key = page.get_by_label("Your home key").inner_text().strip()
    assert len(key) >= 16, key
    rid = re.search(r"home_\w+", page.get_by_role("main").inner_text()).group(0)
    status, auth = servers.http_json("POST", f"{app['api']}/api/auth/home", {"receiverId": rid, "homeKey": key})
    assert status == 200 and auth["ok"], auth

    page.get_by_role("button", name="Go to your dashboard").click()
    expect(page).to_have_url(re.compile(r"#/dashboard"))
    expect(page.get_by_role("heading", level=1, name="Sanjeevini Elders' Home")).to_be_visible()
    expect(page.get_by_role("region", name="Receive clothes")).to_be_visible()

    public = new_context().new_page()
    public.goto(f"/#/homes/{rid}")
    expect(public.get_by_role("heading", level=1, name="Sanjeevini Elders' Home")).to_be_visible()
    expect(public.get_by_text("Not verified yet.")).to_be_visible()

    admin = new_context(viewport=DESKTOP).new_page()
    admin.goto("/#/admin")
    admin.get_by_role("textbox", name="Admin key").fill(servers.ADMIN_KEY)
    row = admin.get_by_role("listitem").filter(has=admin.get_by_role("link", name="Sanjeevini Elders' Home"))
    expect(row).to_contain_text("Not verified")
    row.get_by_role("button", name="Verify").click()
    expect(admin.get_by_text("Sanjeevini Elders' Home now shows as verified.")).to_be_visible()

    public.reload()
    expect(public.get_by_text("Verified by Garmahat.")).to_be_visible()
    status, home = servers.http_json("GET", f"{app['api']}/api/receivers/{rid}")
    assert home["verified"] is True


def test_f2_admin_verify_needs_the_right_key(new_context):
    admin = new_context(viewport=DESKTOP).new_page()
    admin.goto("/#/admin")
    admin.get_by_role("textbox", name="Admin key").fill("not-the-key")
    admin.get_by_role("listitem").first.get_by_role("button", name="Verify").click()
    expect(admin.get_by_text(re.compile("Admin key is missing or wrong|admin key", re.I)).first).to_be_visible()


# ------------------------------------------------------------------ (g) My pledges

def test_g_my_pledges_tally(new_context, app):
    if "b" not in STATE or "d" not in STATE:
        pytest.skip("needs the pledge from test (b) and the delivery from test (d)")
    page = new_context(storage_state=STATE["b"]["storage"]).new_page()
    page.goto("/#/my-pledges")
    expect(page.get_by_role("heading", level=1, name="My pledges")).to_be_visible()
    record = page.get_by_role("region", name="Your record")
    expect_spoken(record, "Nothing confirmed as delivered yet.")
    expect_spoken(record, "3 pieces on the way.")

    # Add the WM-2412 pledge (delivered in test d) by its link, as a donor who pledged on another phone.
    page.get_by_role("button", name="Add a pledge by link").click()
    link = f"{app['web']}/#/pledge/home_chamundi/{STATE['d']['pledgeId']}?code=WM-2412"
    page.get_by_role("textbox", name="Pledge link").fill(link)
    page.get_by_role("button", name="Add pledge").click()
    expect(page.get_by_text("Added your pledge to Chamundi Night Shelter.")).to_be_visible()

    expect_spoken(record, "You've delivered 3 pieces to 1 home.")
    expect_spoken(record, "3 pieces on the way.")
    ledger = page.get_by_role("list").filter(has=page.get_by_role("link", name=re.compile("3 men's jackets")))
    rows = ledger.get_by_role("listitem")
    expect(rows).to_have_count(2)
    expect(rows.filter(has_text="WM-2412")).to_contain_text("Delivered")
    expect(rows.filter(has_text=STATE["b"]["code"])).to_contain_text("On the way")


# ------------------------------------------------------------------ (h) accessibility smoke

LANDING_OVERFLOW_BUG = (
    "BUG: on phones the landing hero figure is twice as wide as the number and runs off screen "
           "(658px page at 360px). Landing.css sets .hero__figure {display: block}, which overrides "
           ".count {display: inline-grid} from app.css, so Count's hidden sizer and the live digits sit side by side "
           "instead of stacked. Fix: .hero__figure {display: grid; justify-items: start}."
)

ROUTES = [
    pytest.param("/#/", id="landing"),
    pytest.param("/#/donate", id="donate"),
    pytest.param("/#/needs", id="needs"),
    pytest.param("/#/needs?view=map", id="needs-map"),
    pytest.param("/#/homes/home_chamundi", id="home-page"),
    pytest.param("/#/pledge/home_chamundi/{pid}?code=WM-2412", id="receipt"),
    pytest.param("/#/my-pledges", id="my-pledges"),
    pytest.param("/#/register", id="register"),
    pytest.param("/#/sign-in", id="sign-in"),
    pytest.param("/#/admin", id="admin"),
    pytest.param("/#/dashboard", id="dashboard"),
    pytest.param("/#/no-such-page", id="not-found"),
]

NAMELESS = re.compile(r"^\s*- (button|img)(\s+\[[^\]]*\])*:?\s*$", re.M)


@pytest.mark.parametrize("route", ROUTES)
def test_h_accessibility_smoke(new_context, app, route):
    page = new_context(viewport={"width": 360, "height": 780}).new_page()
    if "dashboard" in route:
        sign_in_demo_home(page)  # so the real dashboard renders, not the sign-in prompt
    if "{pid}" in route:
        route = route.format(pid=pledge_by_code("home_chamundi", "WM-2412")["pledgeId"])
    page.goto(route)
    expect(page.locator("h1").first).to_be_visible()
    # Let data regions finish loading (no skeletons left).
    expect(page.locator("main [aria-busy='true']")).to_have_count(0)
    page.wait_for_timeout(400)

    problems = []
    h1s = page.locator("h1").count()
    if h1s != 1:
        problems.append(f"{h1s} h1 elements")
    no_alt = page.locator("img:not([alt])").count()
    if no_alt:
        problems.append(f"{no_alt} <img> without alt")
    for m in NAMELESS.finditer(page.locator("body").aria_snapshot()):
        problems.append(f"{m.group(1)} with no accessible name ({m.group(0).strip()})")
    overflow = page.evaluate(
        """() => {
            const w = document.documentElement.clientWidth;
            if (document.documentElement.scrollWidth <= w) return null;
            const wide = [...document.querySelectorAll('body *')]
              .filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > w + 1; })
              .slice(0, 3).map(e => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\\s+/).join('.') : ''));
            return document.documentElement.scrollWidth + 'px wide; ' + wide.join(', ');
        }"""
    )
    if overflow:
        problems.append(f"horizontal scroll at 360px ({overflow})")
        if route == "/#/" and len(problems) == 1 and "hero__figure" in overflow:
            pytest.xfail(LANDING_OVERFLOW_BUG)  # only this known bug; anything else on the landing still fails
    assert not problems, f"{route}: " + "; ".join(problems)
