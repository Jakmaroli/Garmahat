# Garmahat: pitch and video script

## Pitch line

Homes post the warm clothes they need, by size. Neighbours pledge what fits, and the home confirms the
handover with the donor's code.

## Video script (2:45, hard limit 3:00)

Record the deployed site in a phone-sized browser window. Two windows side by side for the race.
Write the spoken lines out and read them: an unscripted demo runs long and buries the good parts.

**Before you hit record**

- Two browser windows, and **a different phone number in each**. Same number and the pledge cap
  answers before the race does, and you lose the strongest moment in the video.
- Run the WeatherFunction command so the "Tonight" line has real figures.
- Open the Map tab once beforehand so the tiles are warm and it doesn't load on camera.
- Have `#/admin` ready in a tab if you want to show the verified mark.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00 to 0:18 | Landing, the "still needed" figure and the "Tonight ... °C" line | "Shelters don't need more clothes. They need a men's jacket in size L. Every winter they get sacks of things that don't fit, and they sort and throw away what they can't use. Garmahat turns it round: the home says exactly what it needs, by size. Tonight's low in Mysuru is X degrees, and that figure is a live forecast. The homes you'll see are sample data." |
| 0:18 to 0:50 | Donate: type "2 men's jackets L and a blanket", rows fill in, results nearest first; show the tilted map once | "I type what I have in plain words. The parser turns that sentence into rows with a type, a group and a size — it supports Amazon Bedrock with Claude Haiku 4.5 for messy text, but the rule-based parser handles it here. Amazon Location geocodes where I am and finds the homes that need exactly those sizes, nearest first. Exact fits come above close fits, and it tells me which is which." |
| 0:50 to 1:15 | Pledge 3 jackets at Chamundi Night Shelter, pick a slot, get code WM-xxxx | "I pledge three, pick a drop-off slot, and get a code. The count drops for everyone watching, within seconds. My receipt has directions and the home's hours, so I can actually find it." |
| 1:15 to 1:40 | Second window, second donor goes for the same last jackets, sees 0 left | "Here's the part a spreadsheet can't do. Two donors go for the last three jackets at the same moment. One DynamoDB transaction checks what's left inside the write, so exactly one wins and the other is told straight away. Nobody turns up with clothes that are no longer needed." |
| 1:40 to 2:10 | Home dashboard: Enter code, type the four digits, add a photo; the donor's receipt flips to Delivered | "At the drop-off the home asks for my code. The home never sees codes, in the app or in the API, so a code that works means the donor and the home actually met. The photo goes straight to S3 with a presigned upload. My receipt flips to Delivered." |
| 2:10 to 2:28 | Certificate, the "not a tax receipt" line | "I get a delivery certificate for my NSS record. It says plainly that it isn't a tax receipt, because 80G covers money, not clothes. If a home isn't verified yet, the certificate says that too." |
| 2:28 to 2:45 | CloudFormation stack resources, Amplify app, a DynamoDB item | "One SAM template: Amplify, API Gateway, Lambda, DynamoDB, Amazon Location, S3, and EventBridge running two jobs, one that frees pledges nobody delivered and one that fetches tonight's forecast. Bedrock is wired in for AI parsing but runs with the rules parser here. It costs nothing while idle." |

**If you are over three minutes**, cut 2:10 to 2:28 first and keep the race and the code. Those two
are what nobody else will have.

**What each line is doing.** Judges score idea and impact, AWS, design and usability, execution, and
the video. The opening is impact, 0:18 to 0:50 is AWS doing real work, the race is execution, and
2:28 is where AWS fits, said out loud because naming it in the writeup alone doesn't count.

## Why this demo can win

- Judges score idea and impact, AWS, design, execution and the video. Garmahat shows all eight AWS services
  doing real work in a 3-minute video, and the two-donor race is a moment judges remember.
- It works end to end: 459 backend tests, 83 frontend tests, 21 browser tests.
- It doesn't overclaim: sample data is labelled, the certificate isn't a tax receipt, and proof is explained
  with its limits.
