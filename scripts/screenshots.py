"""Walk Garmahat's main screens in demo order and save PNGs for the README, the pitch and the judges.

    python3 scripts/screenshots.py [--out ./screenshots]     (or: cd frontend && npm run screenshots)

Starts the real local API (seeded sample homes, in memory) and the Vite dev server itself, drives headless
Chromium through the demo story, and stops both servers at the end. Phone shots are 390x844, desktop 1440x900.
Ports: E2E_API_PORT / E2E_WEB_PORT (default 3124 / 5224). Browser: CHROMIUM_PATH (default /tmp/chromium; set it
to your Chrome, or to "" for Playwright's own Chromium).

The story: a donor in Saraswathipuram has 3 men's jackets, size L. Chamundi Night Shelter needs exactly 3.
Two donors race for them; one gets them, the other is told someone pledged first. The shelter enters the
winner's code with a handover photo; the winner's receipt turns to Delivered.
"""
import argparse
import re
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "frontend" / "e2e"))
import servers  # noqa: E402
from playwright.sync_api import expect, sync_playwright  # noqa: E402

PHONE = {"width": 390, "height": 844}
DESKTOP = {"width": 1440, "height": 900}

# True once every animated figure on screen shows its final value and nothing in view is mid-fade.
SETTLED_JS = """(fullPage) => {
  const inView = (e) => {
    if (fullPage) return true;
    const r = e.getBoundingClientRect();
    return r.bottom > 0 && r.top < innerHeight && r.width > 0;
  };
  const counts = [...document.querySelectorAll('.count')].filter(inView);
  const countsDone = counts.every((c) => {
    const s = c.querySelector('.count__sizer'), l = c.querySelector('.count__live');
    return !s || !l || s.textContent === l.textContent;
  });
  const fading = [...document.querySelectorAll('[style*="opacity"]')].filter(inView)
    .filter((e) => e.style.opacity !== '' && parseFloat(e.style.opacity) < 1);
  return countsDone && fading.length === 0;
}"""


class Shooter:
    def __init__(self, out):
        self.out = Path(out)
        self.out.mkdir(parents=True, exist_ok=True)
        self.saved = []
        self.warnings = []

    def settle(self, page, full_page=False, timeout=6000):
        page.wait_for_load_state("networkidle")
        try:
            page.wait_for_function(SETTLED_JS, arg=full_page, timeout=timeout, polling=100)
        except Exception:  # noqa: BLE001
            self.warnings.append(f"{page.url}: animations hadn't settled after {timeout} ms")
        page.wait_for_timeout(250)  # the last frame of the easing curve

    def reveal_all(self, page):
        """Scroll down the page a screen at a time so every Reveal/Stagger/Count fires, then back to the top."""
        height = page.evaluate("document.documentElement.scrollHeight")
        step = int(page.viewport_size["height"] * 0.7)
        y = 0
        while y < height:
            y += step
            page.evaluate("y => window.scrollTo(0, y)", y)
            page.wait_for_timeout(180)
            height = page.evaluate("document.documentElement.scrollHeight")
        page.wait_for_timeout(500)
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(300)

    def shot(self, page, name, full_page=False, reveal=True):
        if full_page and reveal:
            self.reveal_all(page)
        page.mouse.move(1, page.viewport_size["height"] - 1)  # no hover highlight in the shot
        self.settle(page, full_page=full_page)
        path = self.out / name
        page.screenshot(path=str(path), full_page=full_page)
        self.saved.append(path)
        print(f"  saved {path}")


def new_page(browser, base, viewport, storage=None):
    ctx = browser.new_context(viewport=viewport, timezone_id="Asia/Kolkata", locale="en-IN", base_url=base,
                              device_scale_factor=1, storage_state=storage)
    ctx.set_default_timeout(15_000)
    return ctx.new_page()


def scroll_to(page, locator, gap=12):
    """Put the element's top just under the sticky header (instant scroll, so nothing is mid-glide in the shot)."""
    locator.evaluate(
        """(el, gap) => {
            const head = document.querySelector('header');
            const h = head && getComputedStyle(head).position.match(/sticky|fixed/) ? head.getBoundingClientRect().height : 0;
            window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - h - gap, behavior: 'instant' });
        }""",
        gap,
    )
    page.wait_for_timeout(200)


def find_homes(page, locality="Saraswathipuram", size="L", qty=3):
    page.goto("/#/donate")
    page.get_by_role("button", name="Your locality").click()
    page.get_by_role("option", name=locality, exact=True).click()
    what = page.get_by_role("region", name="What do you have?")
    what.get_by_role("radiogroup", name="Size").get_by_role("radio", name=size, exact=True).check()
    what.get_by_role("spinbutton", name="How many").fill(str(qty))
    page.get_by_role("button", name="Find homes").click()
    results = page.get_by_role("region", name="Homes that need it")
    expect(results.get_by_role("listitem").first).to_be_visible()
    return results


def open_pledge(page, results, name, phone):
    first = results.get_by_role("listitem").first
    first.get_by_role("button", name=re.compile(r"^Pledge 3 jackets")).click()
    dialog = page.get_by_role("dialog")
    dialog.get_by_role("textbox", name="Your name").fill(name)
    dialog.get_by_role("textbox", name="Your phone").fill(phone)
    dialog.get_by_role("group", name="Time").get_by_role("radio").first.check()
    page.keyboard.press("Tab")  # move focus off the slot so no focus ring sits in the shot
    return dialog


def sign_in_demo(page):
    page.goto("/#/sign-in")
    page.get_by_role("button", name="Use the demo home").click()
    expect(page.get_by_role("heading", level=1, name="Chamundi Night Shelter")).to_be_visible()


def run(out):
    shots = Shooter(out)
    logs = Path(tempfile.mkdtemp(prefix="garmahat-shots-"))
    photo = logs / "handover.png"
    photo.write_bytes(servers.striped_png())
    with servers.running_app(logs) as urls, sync_playwright() as p:
        base = urls["web"]
        browser = p.chromium.launch(**servers.chromium_launch_kwargs())
        try:
            print("Landing")
            landing = new_page(browser, base, PHONE)
            landing.goto("/#/")
            expect(landing.get_by_role("heading", level=1)).to_be_visible()
            shots.shot(landing, "01-landing-phone.png", full_page=True)

            print("Two donors find Chamundi's last 3 jackets")
            asha = new_page(browser, base, PHONE)   # will lose the race
            ravi = new_page(browser, base, PHONE)   # will win it
            results_a = find_homes(asha)
            results_r = find_homes(ravi)
            scroll_to(asha, results_a.get_by_role("heading", name="Homes that need it"))
            shots.shot(asha, "02-donate-results-phone.png")

            dlg_a = open_pledge(asha, results_a, "Asha Rao", "98450 12345")
            dlg_r = open_pledge(ravi, results_r, "Ravi Kumar", "98861 54321")
            dlg_r.get_by_role("button", name="Pledge 3 jackets").click()
            done = ravi.get_by_role("dialog", name="Pledged. Thank you.")
            expect(done).to_be_visible()
            code = re.search(r"WM-\d{4}", done.inner_text()).group(0)
            receipt_href = done.get_by_role("link", name="See my pledge").get_attribute("href")
            shots.shot(ravi, "03-pledge-success-phone.png")

            dlg_a.get_by_role("button", name="Pledge 3 jackets").click()
            expect(asha.get_by_role("alert").filter(has_text="Someone pledged just before you")).to_be_visible()
            shots.shot(asha, "04-race-lost-phone.png")
            done.get_by_role("button", name="Done").click()

            print(f"The shelter confirms {code} with a photo")
            home = new_page(browser, base, PHONE)
            sign_in_demo(home)
            panel = home.get_by_role("region", name="Receive clothes")
            panel.get_by_role("textbox", name="Pledge code").fill(code[3:])
            panel.get_by_label("Add a handover photo").set_input_files(str(photo))
            panel.get_by_role("button", name="Confirm handover").click()
            expect(panel).to_contain_text("receipt now says Delivered")
            scroll_to(home, panel, gap=0)
            shots.shot(home, "06-dashboard-confirm-phone.png")

            print("The winner's receipt")
            ravi.goto("/" + receipt_href)
            expect(ravi.get_by_role("heading", level=1)).to_contain_text("Delivered")
            ravi.locator("img[src]").first.scroll_into_view_if_needed()
            ravi.locator("img[src]").first.evaluate("img => img.complete || new Promise(r => img.onload = r)")
            ravi.evaluate("window.scrollTo(0, 0)")
            shots.shot(ravi, "05-receipt-delivered-phone.png", full_page=True)

            print("Needs board and map")
            desk = new_page(browser, base, DESKTOP)
            desk.goto("/#/needs?city=Mysuru")
            expect(desk.get_by_role("region", name="Chamundi Night Shelter")).to_be_visible()
            shots.shot(desk, "07-needs-board-desktop.png")
            desk.get_by_role("radiogroup", name="Show as").get_by_role("radio", name="Map").check()
            desk.wait_for_timeout(300)
            scroll_to(desk, desk.get_by_role("radiogroup", name="Show as"), gap=24)
            shots.shot(desk, "08-needs-map-desktop.png")

            print("A home's public page")
            desk.goto("/#/homes/home_chamundi")
            expect(desk.get_by_role("heading", level=1, name="Chamundi Night Shelter")).to_be_visible()
            shots.shot(desk, "09-home-page-desktop.png")

            print("Registering a new home")
            reg = new_page(browser, base, PHONE)
            reg.goto("/#/register")
            reg.get_by_role("textbox", name="Name of the home").fill("Sanjeevini Elders' Home")
            reg.get_by_role("radio", name="Old age home").check()
            reg.get_by_role("combobox", name="City").click()
            reg.get_by_role("option", name="Mysuru").click()
            reg.get_by_role("button", name="Locality").click()
            reg.get_by_role("option", name="Gokulam", exact=True).click()
            reg.get_by_role("textbox", name="Street and landmark").fill("Near the water tank, 3rd Main")
            reg.get_by_role("textbox", name="Phone number").fill("98450 77777")
            reg.get_by_role("button", name="Register this home").click()
            expect(reg.get_by_role("heading", level=1, name=re.compile("is on Garmahat"))).to_be_visible()
            reg.evaluate("window.scrollTo(0, 0)")
            shots.shot(reg, "10-register-key-phone.png")

            print("Landing on desktop")
            land_d = new_page(browser, base, DESKTOP)
            land_d.goto("/#/")
            expect(land_d.get_by_role("heading", level=1)).to_be_visible()
            shots.shot(land_d, "11-landing-desktop.png")

            print("The winner's pledges")
            ravi.goto("/#/my-pledges")
            expect(ravi.get_by_role("heading", level=1, name="My pledges")).to_be_visible()
            expect(ravi.get_by_role("region", name="Your record")).to_contain_text("delivered")
            shots.shot(ravi, "12-my-pledges-phone.png")
        finally:
            browser.close()
    for w in shots.warnings:
        print("warning:", w)
    print(f"{len(shots.saved)} screenshots in {Path(out).resolve()}")
    return shots


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--out", default="./screenshots", help="folder for the PNGs (default ./screenshots)")
    args = ap.parse_args()
    started = time.time()
    run(args.out)
    print(f"done in {time.time() - started:.0f}s")


if __name__ == "__main__":
    main()
