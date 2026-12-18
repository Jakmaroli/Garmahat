# Garmahat: build spec (shared by everyone working on this repo)

Garmahat ("warmth") matches warm clothes to the homes that need them, by exact size.
Built for WeMakeDevs x AWS Winter Hacks (theme: winter and the festive season). Solo student build.

## Who it is for, and the judges' questions it must answer

- **Receivers:** night shelters, children's homes (orphanages), old age homes and NGOs in India. They post exact
  needs ("12 men's jackets, size L", "15 girls' sweaters, age 8 to 10", "20 shawls"). They get only what they listed,
  so no sacks of wrong-size clothes to sort and throw away. Live "still needed" counts.
- **Donors:** people with clothes at home. They say what they have; Garmahat shows the nearest homes that need
  exactly that; they pledge a quantity and a drop-off slot.
- **"How do you know it was donated?"** Every pledge has a code (WM-1234). At handover the home enters the code
  (and can add a handover photo). Only then is the pledge "received" and the donor's receipt turns to
  "Delivered, confirmed by <home>". A pledge nobody delivers expires 24 h after its slot and the pieces go back on
  the board. Counts can never go over: pledges are atomic (DynamoDB transaction with a condition).
- **"What does the donor get?"** A delivery receipt confirmed by the home (printable certificate), a running
  record of what they gave in "My pledges". No tax claims: in-kind donations are not covered by 80G (verify in
  docs/RESEARCH.md before saying anything about tax).
- **"Can I trust the home?"** Homes can add their NGO Darpan ID; a "verified" mark is set by an admin only.

## Demo moment
Two donors race for the last 3 jackets. One gets them; the other sees "Someone pledged first. 0 left" and is
offered the next home that needs them. Then the shelter enters the code and the donor's receipt flips to Delivered.

## Architecture (AWS)
- React (Vite) web app on **AWS Amplify Hosting**.
- **API Gateway HTTP API** -> one **Lambda** (Python 3.12) `backend/src/app.py` (router).
- **DynamoDB** single table (`backend/src/store.py`), transactions for pledges.
- **Amazon Location Service**: geocoding addresses (Places v2 `Geocode`), map tiles for the needs map (Maps v2 + API key).
- **Amazon Bedrock** (Claude Haiku via Converse API): turn a home's free-text note into structured needs; turn a
  donor's photo or description of their pile into items. Rule-based fallback when Bedrock is off or local.
- **Amazon S3**: handover photos via presigned URLs.
- **Amazon EventBridge Scheduler/rule** -> Lambda `expire.py` every 15 min: release undelivered pledges.
- **AWS SAM** template `backend/template.yaml`.
Local: `python backend/local_server.py` runs the same handler with an in-memory store and sample data on :3001;
`npm run dev` in frontend proxies /api there.

## API contract (base path /api, JSON). Home routes need header `x-home-key`.
Catalogue: categories jacket, sweater, hoodie, thermal, blanket, shawl, monkey_cap, gloves, socks, muffler.
Free-size categories: blanket, shawl, monkey_cap, gloves, socks, muffler (size is always "Free").
Groups: men, women, boys, girls, toddler, any. Sizes: adults S M L XL XXL; kids 2-4y 5-7y 8-10y 11-14y; toddler 1-2y 2-4y.
Receiver types: night_shelter, orphanage, old_age_home, ngo. Urgency: high, medium, low. Condition: new, gently_used.

| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | /api/meta | | catalogue + cities -> localities |
| GET | /api/stats?city= | | homes, openNeeds, piecesNeeded, piecesStillNeeded, piecesPledged, piecesReceived |
| GET | /api/geocode?q=&city= | | {label, lat, lng, source} |
| GET | /api/receivers?city= | | [home] (no phone, no keyHash) |
| POST | /api/receivers | name, type, city, locality, address, phone, about?, darpanId?, dropoffHours{days[],from,to}, lat?, lng? | 201 {receiver, homeKey} (key shown once) |
| POST | /api/auth/home | receiverId, homeKey | {ok, receiver} or 401 |
| GET | /api/receivers/:rid | | home + needs[] |
| POST | /api/receivers/:rid/needs | category, group, size, qty, urgency, note? | 201 need |
| POST | /api/receivers/:rid/needs/bulk | items[] | 201 [need] |
| PATCH | /api/receivers/:rid/needs/:nid | status open/closed | need |
| GET | /api/receivers/:rid/pledges?status= | | [pledge] incl. donorName, donorPhone |
| POST | /api/receivers/:rid/pledges/:pid/photo-url | contentType | {uploadUrl, method, headers, photoKey} |
| POST | /api/receivers/:rid/pledges/:pid/receive | photoKey? | {pledge, need} |
| POST | /api/receivers/:rid/receive-by-code | code, photoKey? | {pledge, need} |
| POST | /api/receivers/:rid/pledges/:pid/release | | {pledge, need} |
| GET | /api/needs?city=&type=&category=&group=&status= | | [need + receiver summary], urgent first |
| POST | /api/match | items[{category,group,size,qty}], origin{lat,lng} or {city,locality}, radiusKm | {origin, radiusKm, results[{itemIndex,item,matches[{need,receiver,distanceKm,fit:"exact"|"close",score,suggestedQty}]}]} |
| POST | /api/pledges | receiverId, needId, qty, condition, donorName, donorPhone, handover dropoff/pickup, pickupAddress?, slotStart, slotEnd (epoch s, within 7 days) | 201 {pledge (with code), need}; 409 {error, remaining} if over |
| GET | /api/pledges/:rid/:pid?code= | | {pledge, receiver, receipt?} receipt when received: {receivedAt, photoUrl?}. `receiver.phone` is included only here, only while the pledge is open, so a donor can call the home; no list or public route carries it |
| POST | /api/pledges/:rid/:pid/cancel | code | {pledge, need} |
| POST | /api/ai/parse-needs | text | {items[{category,group,size,qty,urgency?}], source:"bedrock"|"rules", notes?} |
| POST | /api/ai/parse-donation | text? or imageBase64 + mediaType | {items[...], source} |

Need fields: needId, receiverId, city, category, group, size, needed, remaining, pledged, received, urgency, note,
status (open/closed/fulfilled), createdAt, updatedAt. Invariant: needed = remaining + pledged + received.
Pledge fields: pledgeId, code, receiverId, needId, homeName, category, group, size, qty, condition, donorName,
donorPhone (home only), handover, pickupAddress (home only), slotStart, slotEnd, status
(pledged/received/released/expired), createdAt, settledAt, receivedAt?, photoKey?.
Local demo home keys: `demo-key-<receiverId>`, e.g. home_chamundi / demo-key-home_chamundi.

## Frontend routes (hash)
`#/` landing, `#/donate`, `#/needs`, `#/homes/:rid`, `#/pledge/:rid/:pid?code=`, `#/my-pledges`, `#/dashboard`,
`#/register`, `#/sign-in`. Shared code: `src/lib/api.js`, `labels.js`, `session.js`, `router.js`, `usePolling.js`,
`src/components/NeedRow.jsx` (the ledger row: the product's signature), `Shell.jsx`, `styles/tokens.css`, `styles/app.css`.

## Design rules (read before writing UI)
- Components: **Astryx** (`@astryxdesign/core`, Meta's open-source design system). Look up a component with
  `npx astryx component <Name>` (run in frontend/). Import as `import { Button } from '@astryxdesign/core/Button'`.
  Use Astryx for controls (Button, TextInput, Selector, NumberInput, RadioList, SegmentedControl, Dialog, Toast,
  Table, Banner, EmptyState, Skeleton, Tooltip, TabList, Field). Use rows (ledger/Table/List) for dense data, not cards.
- Look: **Hallmark** "Loom" re-cut as a poster (the student sent a bold reference site: big condensed type, one
  saturated colour block, cream sections). Ecru paper, warm near-black ink, ONE deep indigo used as the brand block
  (full-bleed `.bleed.block-indigo` hero/bands) and for the primary action, selection and focus. Display type:
  Big Shoulders Display (condensed, weight 800-900) for h1/h2, the wordmark and big figures only, sentence case
  (no all-caps). Hanken Grotesk for everything else. DM Mono only for pledge codes and compared figures. Square
  corners, no shadows, depth by paper steps, thin rules, a 2px ink rule above lists. The signature: live
  "still needed" counts set huge in the display face. Tokens are in `src/styles/tokens.css`; use only those CSS
  variables, never a literal colour or font-family. Put screen CSS next to the screen (e.g. `screens/Donate.css`).
- Motion (library `motion`, React API from `motion/react`; shared helpers in `src/components/motion.jsx`:
  `Count` animates a number to its new value, `Reveal` fades/lifts a section in on scroll, `Stagger`/`StaggerItem`
  stagger list rows, `Grow` grows a bar segment). Motion carries meaning: counts drop when a pledge lands, rows
  arrive in order, a delivered receipt gets its stamp. Durations 140-700ms, ease `[0.16,1,0.3,1]`, transform and
  opacity only, `MotionConfig reducedMotion="user"` is set at the root so reduced motion is honoured. No parallax,
  no looping or decorative animation, no scroll-jacking.
- Hallmark floor: no `transition: all`; animate only transform/opacity; every interactive element has a visible
  `:focus-visible`; respect prefers-reduced-motion; no eyebrow labels, no ALL-CAPS or tracked labels; no middle-dot
  meta strings; no arrows glued to link text; no decorative status dots; no gradients; no card inside a card; no
  emoji as icons; never an invented number, testimonial or logo. Every data region has loading (Skeleton), empty
  (what goes here + the one action), error (what broke + what to do) and full states.
- Copy: plain, sentence case, active voice, Indian English, the user's words ("still needed", "drop-off slot",
  "home"), buttons say what happens ("Pledge 3 jackets"). Errors say what happened and what to do. No hype.
- Mobile first: donors use phones. Works at 360px wide. Hit targets 44px.

## Process (GSD-style)
Each task: read this spec, build only the files you own, run the checks named in your brief, commit nothing
(the lead commits), report what you built, what you verified, and anything you could not do.
