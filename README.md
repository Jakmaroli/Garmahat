# Garmahat

**Warm clothes, the right size, to the right home.**

Night shelters, children's homes and old age homes in India post exactly what they need: "12 men's jackets,
size L", "8 blankets", "6 girls' sweaters, age 8 to 10". A neighbour says what they have and sees the nearest
homes that need exactly that, with a live "still needed" count. They pledge, get a code (WM-1234), drop the
clothes off, and the home types the code to confirm. The donor's receipt turns to Delivered.

Built for WeMakeDevs x AWS Winter Hacks 2026. Everything runs on AWS: Amplify Hosting, API Gateway, Lambda,
DynamoDB, Amazon Location Service, Amazon Bedrock (optional), S3 and EventBridge, all in one SAM template.

## What it does

| For | What they can do |
| --- | --- |
| Donors | Describe clothes in a sentence (English, or common Hindi and Kannada words) or pick type, group and size. See matching homes nearest first, exact sizes first. Pledge, pick a drop-off slot, get a code and a receipt page that updates by itself. See all their pledges and a delivery certificate. |
| Homes | Register (Darpan ID optional), post needs from a typed note or a form, see incoming pledges, confirm handovers with the donor's code and an optional photo, release no-shows, close needs. |
| Admin | Mark a home as verified. |

Things that make it more than a donation form:

- **Counts can't go below zero.** Two donors pledging the last 3 jackets at the same moment: one DynamoDB
  transaction checks `remaining >= qty`, so one wins and the other is told "0 left" at once.
- **Only the donor's code confirms a handover.** Homes never see codes in the app or the API.
- **Pledges don't sit forever.** An EventBridge job every 15 minutes releases pledges 24 hours after their
  slot, so the pieces go back on the board.
- **Honest about what it isn't.** The certificate says "This is not a tax receipt": section 80G covers
  money donations, not clothes (sources in [docs/RESEARCH.md](docs/RESEARCH.md)).

## Try it without AWS

The working preview (same React app, with the API running in the browser on made-up sample homes) is the
Claude page linked in the report. To try the home side there, sign in as `home_chamundi` with key
`demo-key-home_chamundi`. A sample donor's open pledge has code WM-2412.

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

Or the serverless preview build, which needs no backend:
`npx vite build -c vite.demo.config.js --outDir demo-dist`, then open `demo-dist/index.html` through any
static server.

## Deploy to AWS (Windows)

Step by step, with every command, in **[docs/DEPLOY.md](docs/DEPLOY.md)**. In short:

0. `aws configure` (region `ap-south-1`) and **check your account can use Mumbai** (step 0 of DEPLOY.md; new
   accounts may be limited to one Region).
1. Optional: open the Bedrock console once and request Claude Haiku 4.5 access (first-use form).
2. `cd backend`, `sam build`, `sam deploy --guided` (answers are listed in DEPLOY.md).
3. Copy the outputs (API URL, map key name).
4. Load the sample homes once (`sam remote invoke SeedFunction ...`).
5. Get the map key value.
6. Host the web app on Amplify (connect your GitHub repo, or drag and drop a zip), set
   `VITE_API_URL`, `VITE_AWS_REGION`, `VITE_LOCATION_API_KEY`, then lock CORS and the key to the site.

Cost: see section 7 of DEPLOY.md. Tear down with `sam delete`.

## AWS services to show in the video

| Service | What it does here | Where to show it |
| --- | --- | --- |
| Amplify Hosting | Builds and serves the React app | Amplify console: the app and its URL |
| API Gateway (HTTP API) | One `/api/{proxy+}` route to Lambda, CORS | API Gateway console: routes |
| Lambda (Python 3.12, arm64) | The API, the 15-minute expiry job, the seeder | Lambda console: the three functions |
| DynamoDB | Homes, needs, pledges in one table; the pledge transaction | Table items: a need's `remaining` dropping |
| Amazon Location Service | Server-side geocoding (Places v2) and map tiles (Maps v2) | The needs map, and the API key's restrictions |
| Amazon Bedrock | Claude Haiku 4.5 turns a typed note into rows (rules fallback if off) | The "describe" box filling rows |
| S3 | Handover photos via presigned upload | The bucket with a photo key |
| EventBridge | Runs the expiry job every 15 minutes | The rule on the expiry function |
| CloudFormation / SAM | The whole backend from `backend/template.yaml` | The `garmahat` stack's resources |

## Tests

```powershell
cd backend;  python -m pytest -q          # 390 API, store, matching, parser and photo tests
cd frontend; npm test                     # 23 tests of the in-browser API port
cd frontend; npm run e2e                  # 21 browser tests (needs Playwright + Chromium)
```

## Judges' questions

**Who benefits?** The people in the homes, first: the home asks for the sizes it actually needs, so clothes
fit. Homes save time sorting donations they can't use. Donors know their clothes were wanted and see them
delivered. Nobody profits from the platform: there is no fee, no ads, and no money moves through it.

**How do you know the person actually donated?** The pledge code. Only the donor sees it; the home's view
of pledges never includes it, and the API won't mark a pledge received without it. So "Delivered" means
the donor and the home met with that pledge. An optional photo shows what was handed over. It can't prove
the exact pieces or their condition, and the app doesn't claim to.

**How do you know a home is real?** Homes can add their NGO Darpan ID, and a verified mark is set by an
admin after checking. Unverified homes say so on their page and on certificates. Children's homes must be
registered under section 41 of the JJ Act; the app doesn't check that itself (sources in RESEARCH.md).

**What does the donor get?** A delivery certificate with the home, items and date, useful for NSS or college
social-service records. It is not a tax receipt: 80G deductions are for money donations only.

**What if two people pledge the last jackets at once?** One DynamoDB transaction per pledge with a
condition `remaining >= qty`. One wins; the other sees 0 left straight away.

**What if a donor doesn't come?** The home can release the pledge; otherwise the expiry job releases it 24
hours after the slot.

**Why AWS and not a spreadsheet?** Live counts that many people change at once need a transaction, the map
and distance matching need geocoding, and it costs almost nothing while idle (serverless, pay per request).

**How is this different from the "Blanket Run" idea on the event page?** Blanket Run is a volunteer group
turning a pile of donated blankets into deliveries. Garmahat starts from the home's exact needs and matches
each donor's own clothes by size and distance, with the same "no double claiming" guarantee.

## Layout

```
backend/   SAM template, Lambda code (app.py router), tests, local server
frontend/  React 19 + Vite app, Astryx components, in-browser API port (src/demo), e2e tests
docs/      DEPLOY, ARCHITECTURE, SPEC, DESIGN, RESEARCH (sources), PITCH (video script, plan, comparison)
scripts/   screenshots.py
```

Sample homes in the seed data and in the preview are made up. Any likeness to a real organisation is not
intended.
