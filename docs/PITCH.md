# Garmahat: pitch, video script, plan and the KahanSe comparison

## Pitch line

Homes post the warm clothes they need, by size. Neighbours pledge what fits, and the home confirms the
handover with the donor's code.

## Video script (about 2 minutes 40 seconds)

Record the deployed app on a phone-sized browser window. Say once, early, that the homes are sample data.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 to 0:15 | Landing page, the big "still needed" number | "Every winter, shelters get bags of clothes that don't fit, while they still need jackets in size L. Garmahat flips it: homes post what they need, by size. These homes are sample data." |
| 0:15 to 0:45 | Donate: type "2 men's jackets L and a blanket", rows fill in, results nearest first | "I say what I have, in plain words. Bedrock turns it into rows. Amazon Location finds the nearest homes that need exactly that size." |
| 0:45 to 1:15 | Pledge 3 jackets at Chamundi Night Shelter, pick a slot, get code WM-xxxx | "I pledge, pick a drop-off time, and get a code. Within seconds, everyone sees the count drop." |
| 1:15 to 1:35 | Second window: another donor tries the same last jackets, sees 0 left | "If two people go for the last three jackets, a DynamoDB transaction lets only one win. Nobody turns up with clothes that are no longer needed." |
| 1:35 to 2:05 | Home dashboard: Enter code, type the 4 digits, add a photo; donor's receipt flips to Delivered | "At the drop-off the home asks for my code. Only I have it, so Delivered means the handover really happened. The photo goes straight to S3." |
| 2:05 to 2:25 | Certificate, "This is not a tax receipt" line, then My pledges | "I get a delivery certificate for NSS records. We say plainly it's not a tax receipt, because 80G covers money, not clothes." |
| 2:25 to 2:40 | CloudFormation stack resources, Amplify app, DynamoDB item | "One SAM template: Amplify, API Gateway, Lambda, DynamoDB, Location, Bedrock, S3 and EventBridge, which frees pledges nobody delivered." |

## Two-day plan (Dec 19 and 20)

The deadline on the event page (https://www.wemakedevs.org/aws/winter, read Dec 18) is midnight IST,
Sunday Dec 20. Earlier notes said 5 PM IST; go by the page, but aim to submit by the afternoon of Dec 20.

**Dec 19 (about 4 hours)**
1. Read the code end to end (backend/src/app.py first, then frontend/src/screens). You'll be asked about it.
2. DEPLOY.md step 0: check the account can use Mumbai. If not, decide the Region before anything else.
3. Bedrock first-use form for Claude Haiku 4.5 (approval can take a while; the app works without it).
4. `sam build`, `sam deploy --guided`, seed the sample homes, test the API URL in the browser.

**Dec 20 (about 4 hours)**
1. Push to your GitHub, connect Amplify, set the three VITE_ variables, lock CORS and the map key.
2. Walk through every step of the video script on the live site. Fix what breaks.
3. Record the video (two takes), write the submission text from the pitch line and README.
4. Submit, then `sam delete` after judging if you don't want it running.

## KahanSe or Garmahat?

KahanSe facts are as of the morning of Dec 18 from the KahanSe channel.

| | KahanSe | Garmahat |
| --- | --- | --- |
| Theme fit (winter, social good) | Spam calls: not winter-specific | Winter clothes for shelters: direct fit, and close to the organisers' own "Blanket Run" idea |
| AWS use (judged area) | Opt-in pooled leak counter: SAM Lambda + HTTP API + DynamoDB. The app itself runs on the phone | Central: Amplify, API Gateway, Lambda, DynamoDB transaction, Location, Bedrock, S3, EventBridge |
| Originality | Unusual angle (which company leaked your number), strong story | Close to Blanket Run and to donation sites like DonateKart; the size matching, race-safe counts and code proof are the difference |
| How much is left for you | A lot: not yet compiled for Android, you're new to Kotlin, real device testing | Deploy (about 1 to 2 hours if the Region check passes), video, submission text |
| Risk | Android build and device issues close to the deadline; DS lab exam Dec 21 | AWS account Region limit; Bedrock approval (the app falls back to rules); judges may see it as Blanket Run |
| Demo video | Needs a real phone with SMS | Runs in a browser, easy to record |

**My pick: Garmahat**, mainly because it's nearly finished and AWS is the core of it, and your DS lab exam
is the day after the deadline. The honest weak spot is originality: say the Blanket Run overlap out loud
and show what's different. If you'd rather submit the more original idea and have time to finish the
Android build, KahanSe is the bolder choice.

## Why this demo can win

- Judges score idea and impact, AWS, design, execution and the video. Garmahat shows all eight AWS services
  doing real work in a 3-minute video, and the two-donor race is a moment judges remember.
- It works end to end: 390 backend tests, 23 tests of the in-browser API, 21 browser tests.
- It doesn't overclaim: sample data is labelled, the certificate isn't a tax receipt, and proof is explained
  with its limits.

## Amazon fast-track

The event page says the internship fast-track "is for pre-final year (2028) and final year (2027)
students". You graduate in 2029, so it doesn't apply to you this time; the AWS credit prizes do.
