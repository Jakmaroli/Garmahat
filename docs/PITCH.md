# Garmahat: pitch and video script

## Pitch line

Homes post the warm clothes they need, by size. Neighbours pledge what fits, and the home confirms the
handover with the donor's code.

## Video script (about 2 minutes 40 seconds)

Record the deployed app on a phone-sized browser window. Say once, early, that the homes are sample data.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 to 0:15 | Landing page, the big "still needed" number and the "Tonight ... °C" line | "Tonight's low in Mysuru is X degrees, and that is a real forecast. Every winter, shelters get bags of clothes that don't fit, while they still need jackets in size L. Garmahat flips it: homes post what they need, by size. These homes are sample data." |
| 0:15 to 0:45 | Donate: type "2 men's jackets L and a blanket", rows fill in, results nearest first (show the tilted map once) | "I say what I have, in plain words. Bedrock turns it into rows. Amazon Location finds the nearest homes that need exactly that size." |
| 0:45 to 1:15 | Pledge 3 jackets at Chamundi Night Shelter, pick a slot, get code WM-xxxx | "I pledge, pick a drop-off time, and get a code. Within seconds, everyone sees the count drop." |
| 1:15 to 1:35 | Second window: another donor tries the same last jackets, sees 0 left. **Use a different phone number in the second window**, or the cap answers first and you lose the race moment | "If two people go for the last three jackets, a DynamoDB transaction lets only one win. Nobody turns up with clothes that are no longer needed." |
| 1:35 to 2:05 | Home dashboard: Enter code, type the 4 digits, add a photo; donor's receipt flips to Delivered | "At the drop-off the home asks for my code. Only I have it, so Delivered means the handover really happened. The photo goes straight to S3." |
| 2:05 to 2:25 | Certificate, "This is not a tax receipt" line, then My pledges | "I get a delivery certificate for NSS records. We say plainly it's not a tax receipt, because 80G covers money, not clothes." |
| 2:25 to 2:40 | CloudFormation stack resources, Amplify app, DynamoDB item | "One SAM template: Amplify, API Gateway, Lambda, DynamoDB, Location, Bedrock, S3 and EventBridge, which frees undelivered pledges and fetches tonight's forecast." |

## Why this demo can win

- Judges score idea and impact, AWS, design, execution and the video. Garmahat shows all eight AWS services
  doing real work in a 3-minute video, and the two-donor race is a moment judges remember.
- It works end to end: 444 backend tests, 44 tests of the in-browser API and the forecast, 21 browser tests.
- It doesn't overclaim: sample data is labelled, the certificate isn't a tax receipt, and proof is explained
  with its limits.
