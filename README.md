# Garmahat

**Warm clothes, the right size, to the right home.**

| | |
| --- | --- |
| **Live site** | [garmahat.amplify.app](https://garmahat.amplify.app) |
| **Demo video** | [Watch on YouTube](https://youtu.be/4JbzjAHnaFk) (2:46) |
| **Built for** | WeMakeDevs x AWS Winter Hacks 2026 |

[![Watch the 2:46 demo of Garmahat on YouTube](docs/images/demo-thumbnail.png)](https://youtu.be/4JbzjAHnaFk)

Narration: AI voice generated with ElevenLabs from a script written for this project. Screens are recorded from the live site, and the sample homes are made up.

Shelters don't have a clothes shortage in winter. They have a fit problem. Donation drives bring sacks of
mixed clothing, staff spend hours sorting what nobody in the building can wear, and the men's jackets in
size L they actually needed never arrive.

Garmahat turns it round. Night shelters, children's homes and old age homes post exactly what they need:
"12 men's jackets, size L", "8 blankets", "6 girls' sweaters, age 8 to 10". A neighbour says what they have
and sees the nearest homes that need exactly that, with a live "still needed" count. They pledge, get a code
(WM-1234), drop the clothes off, and the home types the code in to confirm. The donor's receipt turns to
Delivered.

No money moves through Garmahat. There is no fee, no advertising, and nothing to pay.

## How one donation flows

1. **A home posts a need.** Type, group, size and a count, typed as a note or filled into a form.
2. **A donor says what they have**, in a sentence or through a form, and picks where they are.
3. **Garmahat matches by size and distance.** Exact fits above close fits, nearest first, with the live count.
4. **The donor pledges** a quantity and a drop-off slot, and gets a four-digit code. Everyone's count drops.
5. **At the handover the home types the code in.** The receipt turns to Delivered and the donor gets a
   certificate.

The same flow as a diagram, including the moment two donors go for the last 3 jackets at once:

```mermaid
sequenceDiagram
  autonumber
  participant H as Shelter
  participant G as Garmahat API
  participant D as DynamoDB
  participant R as Ravi (donor)
  participant A as Asha (donor)
  H->>G: Post a need: 3 men's jackets, size L
  G->>D: Save it, 3 still needed
  R->>G: I have 3 men's jackets, size L
  G-->>R: Homes that need exactly that, nearest first
  par Ravi taps Pledge
    R->>G: Pledge 3
  and Asha taps Pledge a second later
    A->>G: Pledge 3
  end
  G->>D: Ravi's pledge, only if at least 3 are left
  D-->>G: Done, 0 left
  G-->>R: Code WM-3648, drop-off slot, directions
  G->>D: Asha's pledge, only if at least 3 are left
  D-->>G: Refused, 0 left
  G-->>A: Someone pledged just before you
  R->>H: Hands over the jackets and shows WM-3648
  H->>G: Confirm with code 3648 and a photo
  G->>D: Mark the pledge received
  G-->>R: Receipt turns to Delivered
```

## Things that make it more than a donation form

- **Counts can't go below zero.** Two donors pledging the last 3 jackets at the same moment: one DynamoDB
  transaction checks `remaining >= qty`, so one wins and the other is told "0 left" at once.
- **Only the donor's code confirms a handover.** Homes never see codes in the app or the API. Codes are 4
  digits, so a home gets 10 tries per 15 minutes; after that the API answers 429 until the window ends.
- **One donor can't corner a need.** A phone number can hold open at most half a need (minimum 5
  pieces) and 3 pledges at once, so nobody can pledge a need to zero over and over and keep real
  donors off it. Someone with more phone numbers still could: this raises the cost, it isn't a wall.
- **A donor who pledged can actually get there.** The receipt has a "Get directions" link that opens Google
  Maps with the route to the home, plus its drop-off hours and phone number. That number is on the donor's
  own pledge view and nowhere else, so it takes a valid code to see it.
- **Pledges don't sit forever.** An EventBridge job every 15 minutes releases pledges 24 hours after their
  slot, so the pieces go back on the board.
- **Tonight's cold is a real number.** A nightly Lambda stores the forecast low per city from Open-Meteo. The
  app prints the figure, the threshold and the source, and shows nothing at all when the forecast is missing
  or stale, so no number on the page is invented.
- **Honest about what it isn't.** The certificate says "This is not a tax receipt": section 80G covers
  money donations, not clothes (sources in [docs/RESEARCH.md](docs/RESEARCH.md)).

## What each side can do

![Garmahat: the landing page, a donor seeing which homes need their exact size, and a home confirming a handover with the donor's code](docs/images/overview.png)

| For | What they can do |
| --- | --- |
| Donors | Describe clothes in a sentence (English, or common Hindi and Kannada words) or pick type, group and size. See matching homes nearest first, exact sizes first. Pledge, pick a drop-off slot, get a code and a receipt page that updates by itself, with directions and the home's hours. See all their pledges and a delivery certificate. |
| Homes | Register (Darpan ID optional), post needs from a typed note or a form, see incoming pledges, confirm handovers with the donor's code and an optional photo, release no-shows, close needs. |
| Admin | Mark a home as verified, at `#/admin`. The page isn't linked from the site, and the route doesn't exist at all unless `AdminKey` is set. |

## Try it without AWS

The preview build runs the same React app with the API inside the browser, on made-up sample homes. To try
the home side, sign in as `home_chamundi` with key `demo-key-home_chamundi`. A sample donor's open pledge has
code WM-2412.

To run it on your own computer (Windows PowerShell):

```powershell
# backend (Python 3.12), terminal 1
cd backend
python -m pip install -r requirements.txt
$env:ADMIN_KEY = "demo-admin"
python local_server.py --port 3001        # in-memory store with the sample homes

# web app (Node 22), terminal 2
cd frontend
npm ci
npm run dev                               # http://localhost:5173, /api goes to port 3001
```

Or the serverless preview build, which needs no backend (it asks Open-Meteo for tonight's low itself; a host
that blocks the call simply shows no forecast line):
`npx vite build -c vite.demo.config.js --outDir demo-dist`, then open `demo-dist/index.html` through any
static server.

## Deploy to AWS (Windows)

Step by step, with every command, in **[docs/DEPLOY.md](docs/DEPLOY.md)**. In short:

0. `aws configure` (region `ap-southeast-2`) and **check your account can use Sydney** (step 0 of DEPLOY.md).
   Accounts made through AWS's newer sign-up can be limited to a single Region; this project's account was
   limited to Sydney, which is why it runs there.
1. Optional: open the Bedrock console once and request Claude Haiku 4.5 access (first-use form).
2. `cd backend`, `sam build`, `sam deploy --guided` (answers are listed in DEPLOY.md).
3. Copy the outputs (API URL, map key name).
4. Load the sample homes once (`sam remote invoke SeedFunction ...`), then fetch tonight's forecast
   (`sam remote invoke WeatherFunction ...`).
5. Get the map key value.
6. Host the web app on Amplify (connect your GitHub repo, or drag and drop a zip), set
   `VITE_API_URL`, `VITE_AWS_REGION`, `VITE_LOCATION_API_KEY`, then lock CORS and the key to the site.

Cost: see section 7 of DEPLOY.md. Tear down with `sam delete`.

## AWS services, and where to show each one

Everything inside the yellow box is one SAM stack. Solid lines are what the live site uses; dashed lines are
an outside link or an optional part that is switched off.

```mermaid
flowchart LR
  User["Donor or home<br/>in a phone browser"]
  GM["Google Maps<br/>route to the home"]
  subgraph AWS["AWS, ap-southeast-2, one SAM template"]
    Amplify["Amplify Hosting<br/>React app"]
    APIGW["API Gateway<br/>HTTP API"]
    Api["Lambda<br/>API"]
    DDB[("DynamoDB<br/>homes, needs, pledges")]
    Places["Amazon Location<br/>Places: geocoding"]
    Maps["Amazon Location<br/>Maps: city map"]
    S3[("S3<br/>handover photos")]
    EB15["EventBridge<br/>every 15 minutes"]
    EBN["EventBridge<br/>every evening"]
    Exp["Lambda<br/>expiry job"]
    Wx["Lambda<br/>forecast job"]
    Bed["Amazon Bedrock<br/>optional, off in the live build"]
  end
  OM["Open-Meteo<br/>forecast API"]
  User -. "Get directions" .-> GM
  User -- "loads the app" --> Amplify
  User -- "map tiles, restricted key" --> Maps
  User -- "presigned upload" --> S3
  User -- "/api/*" --> APIGW --> Api
  Api -- "geocode an address" --> Places
  Api -- "pledge transaction" --> DDB
  Api -.-> Bed
  EB15 --> Exp -- "free no-shows" --> DDB
  EBN --> Wx -- "store tonight's low" --> DDB
  Wx -- "read forecast" --> OM
```

| Service | What it does here | Where to show it |
| --- | --- | --- |
| Amplify Hosting | Builds and serves the React app | Amplify console: the app and its URL |
| API Gateway (HTTP API) | One `/api/{proxy+}` route to Lambda, CORS, throttling | API Gateway console: routes |
| Lambda (Python 3.12, arm64) | The API, the 15-minute expiry job, the nightly forecast job, the seeder | Lambda console: the four functions |
| DynamoDB | Homes, needs, pledges in one table; the pledge transaction | Table items: a need's `remaining` dropping |
| Amazon Location Service | Server-side geocoding of each home's address (Places v2) and the city map's tiles (Maps v2) | The Map view on "What homes need", and the API key's restrictions |
| Amazon Bedrock (optional) | Supports Claude Haiku 4.5 for free-text parsing; the live demo uses the rule-based parser | The "describe" box filling rows |
| S3 | Handover photos via presigned upload | The bucket with a photo key |
| EventBridge | Runs the expiry job every 15 minutes, and the nightly forecast job | The two rules, on the expiry and weather functions |
| CloudFormation / SAM | The whole backend from `backend/template.yaml` | The `garmahat` stack's resources |

## Tech stack, and the file to read for each part

| Part | Built with | Read |
| --- | --- | --- |
| The whole backend | AWS SAM, one CloudFormation stack | [`backend/template.yaml`](backend/template.yaml) |
| API | Python 3.12 on Lambda (arm64), no web framework: one router behind API Gateway | [`backend/src/app.py`](backend/src/app.py) |
| Data | DynamoDB single table, and the transaction that stops two donors taking the same piece | [`backend/src/store.py`](backend/src/store.py) |
| Matching | Exact size first, then close sizes, then distance | [`backend/src/matching.py`](backend/src/matching.py) |
| Free-text parsing | Rule-based parser, with an optional Amazon Bedrock path | [`backend/src/ai.py`](backend/src/ai.py) |
| Geocoding | Amazon Location Places v2, with a built-in locality table as fallback | [`backend/src/geo.py`](backend/src/geo.py) |
| No-show release | Plain function, run by EventBridge every 15 minutes | [`backend/src/expire.py`](backend/src/expire.py) |
| Tonight's forecast | Open-Meteo, stored per city by a nightly Lambda | [`backend/src/weather.py`](backend/src/weather.py) |
| Handover photos | S3 presigned uploads, 90-day lifecycle | [`backend/src/photos.py`](backend/src/photos.py) |
| Web app | React 19 + Vite 8, hash routing, no state library | [`frontend/src/App.jsx`](frontend/src/App.jsx), [`frontend/src/lib/api.js`](frontend/src/lib/api.js) |
| Components and type | Astryx component library, StyleX, Hanken Grotesk and Big Shoulders | [`frontend/src/styles`](frontend/src/styles) |
| Map | MapLibre GL against Amazon Location tiles, falling back to a drawn schematic | [`frontend/src/components/NeedsMap.jsx`](frontend/src/components/NeedsMap.jsx) |
| Directions | A link out to Google Maps from the donor's receipt | [`frontend/src/components/Directions.jsx`](frontend/src/components/Directions.jsx) |
| Run it with no AWS | The same API, in-memory locally or inside the browser | [`backend/local_server.py`](backend/local_server.py), [`frontend/src/demo`](frontend/src/demo) |
| Tests | pytest and moto; vitest and Testing Library; Playwright | [`backend/tests`](backend/tests), [`frontend/src/test`](frontend/src/test), [`frontend/e2e`](frontend/e2e) |
| CI and hosting | GitHub Actions on every push; Amplify builds from `main` | [`.github/workflows/ci.yml`](.github/workflows/ci.yml), [`amplify.yml`](amplify.yml) |

## Tests

GitHub Actions runs the backend and frontend tests and the production build on every push and pull request
(`.github/workflows/ci.yml`). The browser tests need Playwright, so they run locally only.

```powershell
cd backend;  python -m pytest -q          # 459 API, store, matching, parser, photo, code-limit, pledge-cap and forecast tests
cd frontend; npm test                     # 83 tests of the in-browser API port, the forecast and the components
cd frontend; npm run e2e                  # 21 browser tests (needs Playwright + Chromium)
```

## Judges' questions

**Who benefits?** The people in the homes, first: the home asks for the sizes it actually needs, so clothes
fit. Homes save time sorting donations they can't use. Donors know their clothes were wanted and see them
delivered. Nobody profits from the platform: there is no fee, no ads, and no money moves through it.

**How do you know the person actually donated?** The pledge code. Only the donor sees it; the home's view
of pledges never includes it, and the API won't mark a pledge received without it. So "Delivered" means
the donor and the home met with that pledge. The code is 4 digits, so wrong guesses are capped at 10 per home
per 15 minutes. An optional photo shows what was handed over. It can't prove
the exact pieces or their condition, and the app doesn't claim to.

**How do you know a home is real?** Honestly: not well enough for this to be the only check, and the app says
so. A home can add its NGO Darpan ID, but NITI Aayog generates that ID from what the organisation declares
about itself, so it is a starting point rather than proof. The verified mark means an admin checked, and
unverified homes say so on their page and on their certificates. Children's homes must be registered under
section 41 of the JJ Act, and the app doesn't check that register (sources in RESEARCH.md). What limits the
damage is that no money moves through Garmahat: the worst case is a bad actor receiving used clothes, not cash.

**What does the donor get?** A delivery certificate with the home, items and date, useful for NSS or college
social-service records. It is not a tax receipt: 80G deductions are for money donations only.

**What if two people pledge the last jackets at once?** One DynamoDB transaction per pledge with a
condition `remaining >= qty`. One wins; the other sees 0 left straight away.

**Can one person block a need by pledging it all?** Not from one phone number: it may hold at most half
the need open (minimum 5 pieces), across at most 3 pledges. Hand over or cancel, and the allowance frees
up. Someone with several numbers could still do it, and the app doesn't claim otherwise.

**What if a donor doesn't come?** The home can release the pledge; otherwise the expiry job releases it 24
hours after the slot.

**Where does the "cold tonight" figure come from?** Open-Meteo's free forecast API, read once each evening by a
scheduled Lambda and stored per city. It is the lowest hourly temperature forecast between the run and 9 am. If
the call fails, or the stored figure is more than about a day old, the app shows no forecast rather than a guess.

**Why AWS and not a spreadsheet?** Live counts that many people change at once need a transaction, the map
and distance matching need geocoding, and it costs almost nothing while idle (serverless, pay per request).

**How is this different from the "Blanket Run" idea on the event page?** Blanket Run is a volunteer group
turning a pile of donated blankets into deliveries. Garmahat starts from the home's exact needs and matches
each donor's own clothes by size and distance, with the same "no double claiming" guarantee.

## Layout

```
backend/   SAM template, Lambda code (app.py router), tests, local server
frontend/  React 19 + Vite app, Astryx components, in-browser API port (src/demo), e2e tests
docs/      DEPLOY, ARCHITECTURE, SPEC, DESIGN, RESEARCH (sources), PITCH (video script), SUBMISSION (writeup)
scripts/   screenshots.py
```

The 16 homes in the seed data and in the preview are invented. Their names, addresses, phone numbers and
Darpan IDs are made up, each is stored and labelled as sample data, and the localities around them are real
places in Mysuru and Bengaluru. No real organisation was listed without asking it first.
