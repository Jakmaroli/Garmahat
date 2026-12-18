# Garmahat design direction

## What it should feel like

A ledger pinned to a noticeboard. Donors are on phones, one-handed, deciding in under a minute, so the first screen shows a real figure ("12 still needed") and one action. Home staff use it at a desk or at the gate during a handover, so their screens are dense ruled rows with big codes. The voice is a neighbour talking plainly, not a charity appeal: no sad photographs, no hype, no invented proof. Trust comes from what can be checked: live counts, a pledge code, a receipt the home confirms, and an honest "what we check, and what we don't claim" list (from the student's reference site, whose poster voice we keep, with indigo in place of orange and rows in place of cards).

## The system, as it is in the code

- **Colour** (`styles/tokens.css`, OKLCH): ecru `--color-paper` with sand steps `-2`, `-3`; warm ink, `--color-ink-2`, `--color-muted`; hairline `--color-rule`, 2px `--color-rule-ink`. One indigo (`--color-indigo`, `-2` hover, `-3` deep) for the brand block, primary action, selection and `--color-focus`. State only: `--color-done`, `--color-pledged`, `--color-urgent`.
- **Type**: Big Shoulders Display 800-900 for h1/h2, wordmark and live figures; Hanken Grotesk 400/500 for everything else; DM Mono (`.num`) only for pledge codes and compared figures. Sentence case.
- **Surfaces**: square, no shadows, depth by paper steps, 2px ink rule above lists (`.ledger`), hairlines between rows, one full-bleed `.bleed.block-indigo` per page, `.block-ink` for the black band.
- **Motion** (`components/motion.jsx`): `Count` 600ms, `Reveal` fade plus 14px lift 450ms once, `Stagger` rows 45ms apart, `Grow` 700ms; ease `[0.16,1,0.3,1]`; `MotionConfig reducedMotion="user"` at the root; CSS state tokens 140/320/640ms.

## Checklist

Accessibility and touch
1. Text at least 4.5:1 on its real background; figures 32px+ at least 3:1. Measured: ink/paper 15.6, muted/paper 6.3, muted/paper-3 4.5 (floor), paper/indigo 10.0.
2. `--color-pledged` is never text (3.25:1 on paper, 2.92 on paper-2): fills only, beside words.
3. Field edges and focus rings at least 3:1. `--color-rule` (1.48:1) is for dividers, never input borders.
4. 2px `:focus-visible` ring on everything, instant; paper-coloured on indigo (indigo on indigo is 1.35:1).
5. Tap targets 44x44px, 8px apart.
6. Skip link to `#main`; tab order follows reading order; the sticky bar never hides the focused control.
7. Colour never alone: bars carry an `aria-label`, rows say "still needed of 20", urgent says "Urgent".
8. A changed count is announced once as a phrase through one polite live region; rolling digits are `aria-hidden`.
9. Dialogs trap focus, close on Escape, return focus to the opener.

Layout
10. No horizontal scroll at 360px; names, codes and Darpan IDs wrap.
11. Figures are tabular in a fixed-width box: 12 to 9 moves nothing else.
12. At 1280x800 the landing headline, one sentence and primary action show without scrolling.
13. At most two bands a page, one of them indigo; indigo never a wash.
14. Rows, not cards; no card in a card, no grid of identical tiles.

Motion
15. Durations 140-700ms; exits shorter than entrances.
16. A stagger totals 500ms at most: animate the first 8 rows, show the rest.
17. Counts animate when the value changes (a pledge lands), not up from zero on load.
18. Reduced motion: end state at once (fades of 150ms or less allowed); no loops, no parallax.
19. Motion never blocks input.

States and copy
20. Every data region: Skeleton at the rows' height, empty (what goes here plus one action), error (what broke, what to do, retry), full.
21. Buttons name the outcome: "Pledge 3 jackets", "Mark as received"; never "Submit", "OK" or a bare verb.
22. Errors say what happened and what to do; no apology, no lone "Something went wrong".
23. Indian English, sentence case, the user's words: "still needed", "home", "drop-off slot".
24. No invented number, testimonial, logo or partner; sample homes labelled made up once, quietly.
25. Receipt and certificate say "This is not a tax receipt".

Tells to avoid
26. Purple/blue gradients, glow, glass, soft shadows, emoji icons.
27. Eyebrow labels, ALL-CAPS or tracked labels, middle-dot meta, arrows glued to links, decorative status dots.
28. One accented word in a headline.
29. "Unlock", "Seamless", "Empower", "Effortless", "Journey", "Revolutionise".
30. `transition: all`, width/height animation, literal colours or font-families outside `tokens.css`.

## Sources

- **UI UX Pro Max** (github.com/nextlevelbuilder/ui-ux-pro-max-skill; read `SKILL.md`, `references/quick-reference.md`, `data/*.csv`, scripts not run): priority order, 44px targets, 30-50ms stagger, tabular figures, live-region and error rules. Conflicts: it prefers springs and press-scale; we keep SPEC's single tween ease and a colour step on press. Its non-profit profile wants "impact stories"; we invent none and let counts and receipts carry the feeling.
- **Motion** (motion.dev accessibility and MotionConfig docs): `reducedMotion="user"` stops transform but still fades opacity, so swap lifts for fades. `AnimateNumber` is paid (Motion+), so we keep `Count`. The galleries (Framer gallery, Codrops Motion Highlights) were index pages with no timing notes; we took only "one orchestrated moment".
- **Anthropic frontend-design**: one memorable thing (the live figure), copy that names outcomes, empty states as invitations. Conflict: it calls cream paper, hairlines and zero radius a generated default; the student's brief pins this look and wins, earned back by the indigo block, condensed figures and no mono labels.
- **Hallmark** (`SKILL.md`, `themes/loom.md`, `craft.md`; scripts not run): the Floor, Loom's palette and rules, the 500ms stagger cap, paper focus ring on indigo. Conflict: Loom uses Caslon and moves nothing but state; SPEC wants a poster face and meaningful motion, so we follow SPEC within Hallmark's limits.
- **Get Shit Done** (`agents/gsd-ui-checker.md`, `gsd-ui-auditor.md`): specific CTAs, mandatory empty/error copy, accent reserved for a named list, an adversarial audit. Conflict: GSD caps weights at 2; we use three (400, 500, 800), as Hallmark allows.
- **Reference site** (described only, unreachable from the sandbox): poster voice, full-bleed block, black band, honest claims section. Not taken: orange, rounded white cards, mono body.

## Audit (18 Dec 2026, local API + Vite, Chromium)

Routes: landing, donate, needs, home, pledge (on the way and delivered), my pledges, dashboard, register, sign-in, admin, not found, at 390x844, 1280x800, 360x780 and 390x844 with reduced motion. Shots in `/tmp/designref-shots/`. Passed: no horizontal overflow at 360px on any route; no `transition: all`; no banned copy, middle dots in our own copy, arrows, emoji or ALL-CAPS; no console errors; all text on paper, sand and indigo at or above 4.5:1 except the two below; focus rings visible on indigo (landing, dashboard, register days); reduced motion shows final figures at once; stagger per home stays under 500ms.

Findings, most important first:

1. **All screens, Astryx controls under 44px.** Buttons 36px, segmented items 28-32px, NumberInput steppers 15x17px. Fix in `src/styles/tokens.css`, inside `[data-astryx-theme]`: `--size-element-sm: 3rem; --size-element-md: 3rem; --size-element-lg: 3rem;` (tested: buttons 48px, segmented items 44px, layout intact). For the steppers in `components/ItemBuilder.jsx` and `components/PostNeedForm.jsx`, hide them and add two 44px Buttons ("One fewer", "One more") beside the field.
2. **All screens, pill-shaped buttons** (the chocolate theme sets `--_button-radius: var(--radius-full)`), against "square everywhere". Fix in `src/styles/app.css`: `[data-astryx-theme] .astryx-button { border-radius: 0; --_button-radius: 0; }` (tested), then delete the local copy in `screens/Landing.css:64`.
3. **All figures, layout shift.** Big Shoulders has no tabular figures ("1" is 26px wide, "0" 47px at 100px), so `tabular-nums` does nothing and every count jitters as it rolls. Fix in `components/motion.jsx` `Count`: render `<span className={className + ' count'}><span className="count__sizer" aria-hidden="true">{format(value)}</span><span className="count__live" aria-hidden="true">{format(shown)}</span></span>` and in `app.css` `.count { display: inline-grid; justify-items: end; } .count > * { grid-area: 1 / 1; } .count__sizer { visibility: hidden; }` (width is reserved at the final value).
4. **All ledgers, counts roll up from zero on every load** (hero read 954 of 2,063 at 150ms; 40 rows on the board all roll). Fix in `motion.jsx`: add prop `countUp = false`; start `shown` and `from` at `value` unless `countUp`; pass `countUp` only on the landing hero (`screens/Landing.jsx:72`) and board total (`screens/NeedsBoard.jsx:172`).
5. **Donate (1280), focus hidden under the sticky top bar** ("10 km" focused at y=0 under a 58px bar); also anchors and the skip link land under it. Fix in `app.css`: `html { scroll-padding-top: 4.5rem; }`.
6. **Donate (390), the fixed "Find homes" bar covers focused fields** ("Jacket", "Men", footer "Admin"). Fix in `screens/Donate.css`: `html:has(.donate__bar) { scroll-padding-bottom: 6rem; }`.
7. **Every footer, "Admin" goes to "Nothing here."**: `App.jsx` has no admin route though `screens/Admin.jsx` exists. Fix in `src/App.jsx`: `import Admin from './screens/Admin';` and `else if (first === 'admin') screen = <Admin />;`.
8. **Pledge on the way, future step number at 1.39:1** (step "3"). Fix `screens/PledgeReceipt.css:20`: `color: var(--color-muted);` (6.3:1; the title already says it is to come).
9. **Ledger rows, screen readers get no count.** `aria-label` on a plain `span` is not read, and the rolling text is read mid-roll. Fix in `components/NeedRow.jsx` (and `components/MatchList.jsx:60`): pass `aria-hidden="true"` to `Count` and add `<span className="sr-only">{need.remaining} still needed</span>`, as the landing hero does. Move the `.sr-only` rule from `screens/HomeDashboard.css:3` into `app.css` so every screen can rely on it.
10. **Dashboard, code placeholder "0000" at about 1.4:1** reads like a faded value. Fix `screens/HomeDashboard.css:51`: `color: var(--color-muted);`.
11. **Sign-in, register, post-need forms, "· Required" and "· Optional"** come from Astryx `isRequired`/`isOptional`, a middle-dot meta string. Fix in `screens/HomeLogin.jsx`, `screens/RegisterHome.jsx`, `components/PostNeedForm.jsx`: drop `isRequired` where every field is required (keep the browser's `required`), and write "(optional)" into the label of optional fields.
12. **Register, disabled "Locality" label at 1.90:1.** Exempt as disabled, but the hint "Pick a city first" is the useful part: keep it in `--color-muted`. Fix in `screens/RegisterHome.css`: `.reg [aria-disabled="true"] label, .reg [data-disabled] label { color: var(--color-muted); }` (check the Astryx disabled attribute name with `npx astryx component Selector`).
13. **Donate, "01" item index in DM Mono** (`components/ItemBuilder.jsx:116`): a numbered marker on a list that is not a sequence, in mono. Remove it, or use the body face and plain "Item 1".
14. **Needs and home pages, live flash blinks twice** (`components/NeedRow.jsx`, `opacity: [1, 0.25, 1, 0.25, 1]`). One dip says "changed"; two read as a pulse. Use `opacity: [1, 0.3, 1]`, 0.45s.
15. **Donate, empty results show four blank ruled rows** under the empty message, a page of empty frames. In `screens/Donate.jsx`, render the Skeleton rows only while loading, not before the first search.
16. **Weights.** Hanken 600 is imported and used in 34 rules (for example `.pr__step-title`), making four weights. Use 500 and drop `@fontsource/hanken-grotesk/600.css` from `main.jsx`.
