# Deploying Garmahat to AWS (Sydney, ap-southeast-2)

Everything here runs from **Windows PowerShell**. You need:

- AWS CLI v2 and AWS SAM CLI (`aws --version`, `sam --version`)
- **Python 3.12** as the `python` on your PATH (`python --version` must say 3.12; `sam build` looks for
  `python`, not the `py` launcher). `sam build` builds the Lambda with the same Python version as the runtime. If you only have another version, install 3.12 from python.org, or use
  `sam build --use-container` (needs Docker Desktop).
- Node.js 22 (only for building the web app on your own machine; Amplify builds it in the cloud otherwise)

What gets created (one CloudFormation stack, `garmahat`): an HTTP API, four Lambda functions (API,
15-minute expiry job, nightly forecast job, one-off seeder), one DynamoDB table, one private S3 bucket for handover photos,
one Amazon Location API key for the browser map, and their IAM roles and log groups. The web app goes on
Amplify Hosting. See [ARCHITECTURE.md](ARCHITECTURE.md) for why each piece is there.

---

## 0. Sign in to your AWS account from the CLI

```powershell
aws configure            # access key, secret, default region: ap-southeast-2, output: json
aws sts get-caller-identity
```

**Check that your account can use Sydney (do this first, it takes a minute).** Accounts made with the
newer "Sign up for AWS" flow are placed in one Region by country, and for India that Region is Sydney
(ap-southeast-2), with other Regions blocked by a service control policy
([AWS docs](https://docs.aws.amazon.com/accounts/latest/reference/project-regions.html),
[supported services](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html)).
That is why Garmahat deploys to ap-southeast-2. Only the AWS Region is in Australia: the app, its seed
data and its forecasts are all Indian. Check:

```powershell
aws account list-regions --region-opt-status-contains ENABLED ENABLED_BY_DEFAULT --query "Regions[].RegionName"
aws dynamodb list-tables --region ap-southeast-2    # must list tables (even an empty list), not AccessDenied
```

If your account is allowed a different Region, change `region` in `backend/samconfig.toml` and
`VITE_AWS_REGION` in step 6, and pick the Claude inference profile for that Region in step 1 (or leave
`BedrockModelId` empty so the app uses its rule-based parser).

Use an IAM user or IAM Identity Center profile that can create CloudFormation stacks, IAM roles, Lambda,
API Gateway, DynamoDB, S3, Amazon Location and EventBridge resources (AdministratorAccess is simplest for a
hackathon account). Don't use the root user.

## 1. (Optional) Turn on Amazon Bedrock for the AI parsers

Without Bedrock the app still works: it uses the rule-based parser for "12 men's jackets, size L" style text.
With Bedrock, a home can paste a messy note and a donor can snap a photo of their pile.

1. Open the AWS console, switch the region to **Asia Pacific (Sydney)**, open **Amazon Bedrock**.
2. Bedrock no longer has a "Model access" page: serverless models are available by default. But
   **Anthropic models need a one-time use-case form**. Open **Model catalog > Claude Haiku 4.5**, choose
   **Open in playground**, fill in the form if it appears, then send one test prompt. That first call also
   sets up the model's AWS Marketplace subscription for the account.
3. Find the inference profile ID you'll give the stack. Claude Haiku 4.5 is not served "in-Region"; from
   Sydney you call it through a cross-Region inference profile:

   ```powershell
   aws bedrock list-inference-profiles --region ap-southeast-2 `
     --query "inferenceProfileSummaries[?contains(inferenceProfileId, 'haiku')].inferenceProfileId" --output table
   ```

   Use **`au.anthropic.claude-haiku-4-5-20251001-v1:0`** (Australia geography: requests stay in Australian Regions). `global.anthropic.claude-haiku-4-5-20251001-v1:0`
   also works and can route anywhere.

## 2. Build and deploy the backend

```powershell
cd backend
sam validate --lint
sam build
sam deploy --guided
```

`backend/samconfig.toml` already holds the stack name and region, and tells `sam build` that the
dependencies are in `backend/requirements.txt`. Answer the guided prompts like this:

| Prompt | Answer |
|---|---|
| Stack Name [garmahat] | Enter |
| AWS Region [ap-southeast-2] | Enter |
| Parameter AllowedOrigin [*] | Enter for now (you'll lock it to the Amplify URL in step 6) |
| Parameter ColdAtOrBelowC [16] | Enter (a night is marked cold at or below this many °C) |
| Parameter BedrockModelId [] | `au.anthropic.claude-haiku-4-5-20251001-v1:0`, or Enter to leave AI off |
| Parameter AdminKey | a long random string (see below), or Enter to disable admin routes |
| Confirm changes before deploy [Y/n] | `Y` |
| Allow SAM CLI IAM role creation [Y/n] | `Y` |
| Disable rollback [y/N] | `N` |
| ApiFunction has no authentication. Is this okay? [y/N] | `y` (the app checks the `x-home-key` header itself) |
| Save arguments to configuration file [Y/n] | `Y` |
| SAM configuration file [samconfig.toml] | Enter |
| SAM configuration environment [default] | Enter |
| Deploy this changeset? [y/N] | `y` once you've read the list |

Make an admin key in PowerShell and keep it somewhere safe (a password manager):

```powershell
-join ((48..57) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ })
```

The first deploy takes 2 to 4 minutes. Afterwards, open `samconfig.toml` and check that no `AdminKey=` value
was written into `parameter_overrides`. If one was, delete it from the file before you commit.

Later deploys are just:

```powershell
sam build; sam deploy
```

## 3. Read the outputs

```powershell
aws cloudformation describe-stacks --stack-name garmahat --region ap-southeast-2 `
  --query "Stacks[0].Outputs[].[OutputKey,OutputValue]" --output table
```

You'll see `ApiUrl`, `TableName`, `PhotoBucket`, `LocationApiKeyName`, `Region`, plus two ready-made
commands (`GetLocationApiKeyCommand`, `SeedCommand`). Check the API is alive:

```powershell
$api = aws cloudformation describe-stacks --stack-name garmahat --region ap-southeast-2 `
  --query "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue" --output text
Invoke-RestMethod "$api/api/meta"
Invoke-RestMethod "$api/api/stats"
```

## 4. Load the sample homes (once)

```powershell
sam remote invoke SeedFunction --stack-name garmahat --region ap-southeast-2
```

**These homes are fictional.** Names, addresses and phone numbers are made up for the demo, and each is
saved with `isSample: true`. Say so when you present. Their dashboard keys are `demo-key-<receiverId>`
(for example `home_chamundi` / `demo-key-home_chamundi`), which anyone who reads the repo knows, so
never point real homes at this table without deleting the samples first (or redeploying a fresh stack).
Running the command again does nothing; to load a second copy anyway, put `{"force": true}` in a file
`force.json` and run `sam remote invoke SeedFunction --stack-name garmahat --region ap-southeast-2 --event-file force.json`.

## 4b. Fetch tonight's forecast (optional, but do it before you record)

The forecast job runs itself at 17:30 IST every evening. To fill the figures straight away:

```powershell
sam remote invoke WeatherFunction --stack-name garmahat --region ap-southeast-2
```

It prints the low it stored for each city. The landing page and the needs board then show "Tonight ... °C".
If a city fails, nothing is shown for it: the app never prints a forecast it doesn't have.

## 5. Get the map key

The browser map needs an Amazon Location API key. It can only load the map (style, tiles, fonts);
it can't look up addresses or touch your data. Address lookups happen in the Lambda.

```powershell
$mapKey = aws location describe-key --key-name garmahat-web-maps --region ap-southeast-2 --query Key --output text
$mapKey
```

The app's map style URL is
`https://maps.geo.ap-southeast-2.amazonaws.com/v2/styles/Standard/descriptor?key=<key>&color-scheme=Light&political-view=IND`
(MapLibre loads tiles, fonts and sprites from there. The key allows `geo-maps:*`, which is just those two map actions on the one Maps provider.)

## 6. Host the web app on Amplify

You'll set three environment variables. Vite bakes them into the JavaScript at build time, so after
changing any of them, redeploy.

| Variable | Value |
|---|---|
| `VITE_API_URL` | the `ApiUrl` output, no trailing slash |
| `VITE_LOCATION_API_KEY` | `$mapKey` from step 5 |
| `VITE_AWS_REGION` | `ap-southeast-2` |

### Option A: connect the GitHub repo (recommended: every push redeploys)

1. Amplify needs `amplify.yml` at the **repository root**. Copy it there once and commit:
   `Copy-Item frontend\amplify.yml amplify.yml`
2. AWS console > **AWS Amplify** (region Sydney) > **Create new app** > **GitHub** > authorise > pick the
   repo and branch.
3. Tick **My app is a monorepo** and enter `frontend` as the root directory. (This sets
   `AMPLIFY_MONOREPO_APP_ROOT=frontend`, which must match `appRoot` in amplify.yml.)
4. The build settings should show the spec from amplify.yml (Node 22, `npm ci`, `npm run build`,
   artifacts `dist`). If the editor shows something else, paste the contents of `frontend/amplify.yml`.
5. Open **Advanced settings > Environment variables** and add the three variables above.
6. **Save and deploy**. You get a URL like `https://main.d1abc2def3.amplifyapp.com`.

### Option B: drag and drop a zip (no GitHub needed)

Amplify's environment variables don't apply to manual uploads, so set them in your shell before building:

```powershell
cd frontend
$env:VITE_API_URL = $api
$env:VITE_LOCATION_API_KEY = $mapKey
$env:VITE_AWS_REGION = "ap-southeast-2"
npm ci
npm run build
Compress-Archive -Path dist\* -DestinationPath ..\garmahat-web.zip -Force
```

Zip the *contents* of `dist` (as above), not the folder itself. Then AWS console > **AWS Amplify** >
**Create new app** > **Deploy without Git** > name it, drag `garmahat-web.zip` in, **Save and deploy**.

The app uses hash routes (`#/donate`), so no rewrite rules are needed.

### Lock CORS and the map key to your site

Once you have the Amplify URL, redeploy the backend with it, so only your site can call the API from a
browser and only your site can use the map key:

```powershell
cd backend
sam deploy --guided
```

Keep every answer the same except **AllowedOrigin**: enter the Amplify URL with `https://` and no trailing
slash, e.g. `https://main.d1abc2def3.amplifyapp.com`. Re-enter the AdminKey (it isn't stored).

## 7. Costs (free tier)

For a hackathon demo this should cost nothing or a few rupees. Accounts created after 15 July 2025 get
Free Tier credits (up to US$200 for 12 months) that cover all of the below.

- **Lambda**: 1 million requests and 400,000 GB-seconds a month are always free. arm64 is the cheaper
  architecture.
- **API Gateway HTTP API**: billed per million requests (about a dollar per million); a demo makes hundreds.
- **DynamoDB on-demand**: billed per request; a demo's few thousand reads and writes cost fractions of a
  cent. 25 GB of storage is free. Point-in-time recovery is off to avoid its charge.
- **S3**: a handful of photos, deleted automatically after 90 days.
- **Amazon Location**: free for the first 3 months: 500,000 map tiles, 20,000 geocodes and 10,000
  autocomplete requests a month. Saving a home's geocoded location uses the "Storage" geocode, which is
  billed at a higher rate than a one-off lookup.
- **Amazon Bedrock**: pay per token, no free tier. Claude Haiku 4.5 is one of the cheapest Claude models;
  one parse is roughly a thousand tokens, so even a busy demo day is well under a dollar. Check the Bedrock
  pricing page for the current rate. Leave `BedrockModelId` empty to spend nothing.
- **Open-Meteo**: free for non-commercial use, no key. Two calls a day.
- **EventBridge** scheduled rules: free. **CloudWatch Logs**: kept 14 days (7 for the seeder).
- **Amplify Hosting**: build minutes, storage and data transfer have a free allowance that a demo stays inside.

Set a budget alert anyway: AWS console > **Billing and Cost Management > Budgets > Create budget >
Use a template > Zero spend budget**.

## 8. Publish the demo video

The submission needs a demo video under three minutes, so put it on YouTube and link it from the README.

The narration in this video is an AI voice generated with ElevenLabs text-to-speech, and the README and
`docs/SUBMISSION.md` say so. The video script, including the narration lines, is in [PITCH.md](PITCH.md).

1. **Upload.** youtube.com > **Create > Upload videos**, pick the file.
2. **Title**: `Garmahat: warm clothes, the right size, to the right home`. In the **Description** put the live
   URL, the repo URL, and one line saying the sample homes are made up.
3. **"Made for kids"**: answer **No**.
4. **Thumbnail**: upload `docs/images/demo-thumbnail.png`.
5. **Visibility**: **Unlisted** is enough for judging; **Public** also works. Not Private, which nobody but
   you can open.
6. **Subtitles.** After it finishes processing: YouTube Studio > left menu **Subtitles** > the video >
   **Add language** > English > under *Subtitles* click **Add** > **Upload file** > **With timing** >
   choose the `.srt` > **Publish**. The file already carries timecodes, so "With timing" is the right option.
7. **Check it like a judge would.** Open the link in a private window, signed out, and make sure it plays and
   the captions appear.
8. **Put the link in the repo.** Replace `VIDEO_ID` in `README.md` (two places: the table row and the
   thumbnail link) and the `[YOUTUBE URL]` placeholder in `docs/SUBMISSION.md`, then commit and push.

## 9. Tear it all down

```powershell
$bucket = aws cloudformation describe-stacks --stack-name garmahat --region ap-southeast-2 `
  --query "Stacks[0].Outputs[?OutputKey=='PhotoBucket'].OutputValue" --output text
aws s3 rm "s3://$bucket" --recursive      # CloudFormation can't delete a bucket that still has photos
cd backend
sam delete --stack-name garmahat --region ap-southeast-2
```

`sam delete` removes the stack (API, functions, table and its data, bucket, map key, roles, log groups) and
the deployment artifacts SAM uploaded. Then delete the Amplify app: AWS Amplify > your app >
**App settings > General settings > Delete app**.

## Troubleshooting

- **Browser says "blocked by CORS policy"**: `AllowedOrigin` doesn't match the site's exact origin
  (scheme + host, no trailing slash). Redeploy with the right value, or `*` while testing.
- **500 errors**: read the API logs: `sam logs -n ApiFunction --stack-name garmahat --region ap-southeast-2 --tail`
- **AI parse comes back with `source: "rules"`** although you set a model: the logs will show the Bedrock
  error. `AccessDeniedException` usually means the Anthropic use-case form (step 1) hasn't been submitted;
  `ValidationException` about on-demand throughput means you gave a bare model ID instead of the `au.` or
  `global.` inference profile ID.
- **Geocode results say `source: "built-in"`**: the Amazon Location call failed and the app fell back to
  its built-in locality table; the logs show why.
- **`sam build` says python3.12 was not found**: install Python 3.12, or run `sam build --use-container`.
- **A donor is told they already have pieces on the way**: one phone number may hold open at most half
  a need (minimum 5 pieces) and 3 pledges. Use another number, or hand over or cancel what's open. When
  demonstrating the two-donor race, give each window its own phone number.
- **Home dashboard says "Too many wrong codes"** (HTTP 429): a home gets 10 tries per 15 minutes at a donor's
  code (the code is 4 digits, so unlimited tries would let anyone guess it). A correct code resets the count;
  otherwise it clears 15 minutes after the first try.
- **No "Tonight" line on the landing page**: run the WeatherFunction command above and read its output. Lambda
  needs outbound internet for Open-Meteo, which it has by default (don't put these functions in a VPC). The app
  also hides a stored forecast older than about 30 hours.
- **Map is flat, or the compass is missing**: the map is tilted to 48 degrees on load, and a reader who has
  asked their system for less motion gets the same angle without the easing. Clicking the compass puts it back
  flat and north-up.
- **Map is blank**: check `VITE_LOCATION_API_KEY` and `VITE_AWS_REGION` were set *before* the build, and
  that the key's referer restriction (set when `AllowedOrigin` isn't `*`) matches your site.
