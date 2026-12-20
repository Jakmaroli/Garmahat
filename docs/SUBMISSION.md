# Submission writeup

Paste the sections the form asks for. The rules want the problem, the build, and where AWS fits,
so those are the three headings below.

- Live site: `https://garmahat.amplify.app`
- Repository: https://github.com/Jakmaroli/Garmahat
- Demo video: https://youtu.be/4JbzjAHnaFk (2:46; unlisted or public, not private. Open it in a signed-out browser to
  check. Section 8 of [DEPLOY.md](DEPLOY.md) has the upload and subtitle steps.)
- Narration: AI voice generated with ElevenLabs from a script written for this project. Screens are recorded from the live site, and the sample homes are made up.

---

## The problem

Night shelters, children's homes and old age homes in India do not have a clothes shortage in
winter. They have a fit problem. Donation drives bring sacks of mixed clothing, and staff spend
hours sorting things nobody in the building can wear, while the men's jackets in size L they
actually needed never arrive. The donor never finds out either way.

Garmahat turns the direction round. A home posts exactly what it needs: twelve men's jackets in
size L, eight blankets, six girls' sweaters for ages eight to ten. A neighbour says what they have,
in a sentence or through a form, and sees the nearest homes that need those exact sizes, with a
live count of what is still needed. They pledge, pick a drop-off slot, and get a code. At the
handover the home types the code in, and the donor's receipt turns to Delivered.

Nobody pays anything, no money moves through the platform, and there is no fee and no advertising.

## The build

One AWS SAM template brings up the whole backend: an HTTP API, four Lambda functions, a single
DynamoDB table, a private S3 bucket, an Amazon Location API key, two EventBridge schedules, and
their roles and log groups. The React front end is hosted on Amplify.

Five things in it are more than a donation form:

**Counts cannot go below zero.** When two donors pledge the last three jackets at the same moment,
each pledge is a single DynamoDB transaction with a condition on the remaining count. One wins, the
other is told there are none left, immediately. Nobody travels with clothes that are no longer
needed. A test fires thirty concurrent pledges at one need and checks that exactly the right number
win and the count never goes negative.

**Only the donor's code confirms a handover.** The home never sees pledge codes, in the app or in
the API responses. A code that works is evidence that the donor and the home met with that pledge.
Codes are four digits, so a home gets ten tries every fifteen minutes before the API refuses;
without that, anyone holding a home key could have guessed their way through all ten thousand.

**One donor cannot corner a need.** A phone number can hold open at most half a need, minimum five
pieces, across at most three pledges, so nobody can pledge a need to zero over and over and keep
real donors off it.

**A donor who pledged can find the place.** The receipt carries directions, the home's drop-off
hours and its phone number. That number appears on the donor's own pledge view and nowhere else, so
it takes a valid pledge code to see it.

**Pledges do not sit forever.** An EventBridge job every fifteen minutes releases pledges
twenty-four hours after their slot, and the pieces go back on the board.

Tests: 459 backend tests, 83 frontend tests, and 21 browser tests. GitHub Actions runs the first two
and the production build on every push.

## Where AWS fits

| Service | What it does here |
| --- | --- |
| Amplify Hosting | Builds and serves the React app, rebuilding on every push |
| API Gateway (HTTP API) | One `/api/{proxy+}` route to Lambda, with CORS locked to the site and request throttling |
| Lambda (Python 3.12, arm64) | The API, the 15-minute expiry job, the nightly forecast job, and a one-off seeder |
| DynamoDB | Homes, needs and pledges in one table; the pledge transaction that makes the counts safe |
| Amazon Location Service | Server-side geocoding with Places v2, and Maps v2 tiles for the needs map |
| Amazon Bedrock (optional) | Supports Claude Haiku 4.5 for free-text and photo parsing; the live demo uses the rule-based parser because the account's org policy blocks Bedrock access requests |
| S3 | Handover photos through presigned uploads, private, deleted after 90 days |
| EventBridge | Runs the expiry job and the nightly forecast job |
| CloudFormation / SAM | The entire backend from one `backend/template.yaml` |

Deployed in ap-southeast-2; the data model, geography and map view are Indian. Bedrock is wired in but switched off in the live demo (the account's AWS Organization policy blocks model access requests); the rule-based parser covers well-formed input.

## What it does not claim

The sixteen homes in the demo are invented. The names, addresses, phone numbers and Darpan IDs are
made up, each is stored and labelled as sample data, and the localities around them are real places
in Mysuru and Bengaluru. No real organisation was listed without asking it first.

The delivery certificate says it is not a tax receipt, because section 80G covers money donations
and not clothes.

A home's verified mark means an administrator checked it, not that the state did. An NGO Darpan ID
is generated from information an organisation declares about itself, so it is a starting point for a
check and not proof on its own. Children's homes must be registered under section 41 of the Juvenile
Justice Act, and the app does not check that register.

The handover code shows that the donor and the home met with that pledge. It cannot show what was in
the bag or what condition it was in, and the optional photo only shows what was held up to the camera.

Because no money moves through Garmahat, the worst a bad actor achieves is receiving used clothing.
That is a deliberate design decision, not an oversight.
