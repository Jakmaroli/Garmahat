# Garmahat on AWS: architecture

Garmahat is fully serverless: nothing runs (or bills) while nobody is using it, and the whole backend is one
AWS SAM template, `backend/template.yaml`, deployed in **ap-southeast-2 (Sydney)**.

```mermaid
flowchart LR
  subgraph Phone["Donor or home, in a browser"]
    Web["React app<br/>(Vite build)"]
  end

  Web -- "HTML, JS" --- Amplify["AWS Amplify Hosting"]
  Web -- "map tiles<br/>(restricted API key)" --> LocMaps["Amazon Location<br/>Maps v2"]
  Web -- "JSON /api/*" --> APIGW["API Gateway<br/>HTTP API (CORS)"]
  Web -- "PUT handover photo<br/>(presigned URL)" --> S3[("S3 photo bucket<br/>private, 90-day expiry")]

  APIGW --> ApiFn["Lambda: ApiFunction<br/>Python 3.12, arm64<br/>app.py router"]
  ApiFn -- "TransactWriteItems,<br/>Query on GSI1" --> DDB[("DynamoDB<br/>single table")]
  ApiFn -- "Geocode (Places v2)" --> LocPlaces["Amazon Location<br/>Places v2"]
  ApiFn -. "Converse (optional)" .-> Bedrock["Amazon Bedrock<br/>Claude Haiku 4.5<br/>(off in the live demo)"]
  ApiFn -- "presign PUT / GET" --> S3

  Rule["EventBridge rule<br/>rate(15 minutes)"] --> ExpireFn["Lambda: ExpireFunction<br/>expire.py"]
  ExpireFn -- "release undelivered pledges" --> DDB

  Seed["Lambda: SeedFunction<br/>(one-off, sample data)"] -.-> DDB
  ApiFn & ExpireFn --> Logs["CloudWatch Logs<br/>14-day retention"]
```

## Each service and why it is there

**AWS Amplify Hosting.** Serves the built React app (static files) over a global CDN with HTTPS, and
rebuilds it on every push to GitHub using `amplify.yml`. The API URL and map key are injected at build time
as `VITE_*` environment variables, so no secret or account ID is hard-coded in the repo. Donors are on
phones on patchy networks, so a CDN-served static bundle with hash routing is the fastest thing we can give
them.

**Amazon API Gateway (HTTP API).** The single public entry point for `/api/*`. We use the HTTP API flavour,
not REST API, because it is cheaper and lower-latency and we need nothing REST-only. It answers CORS
preflights itself (allowed origin, the `x-home-key` and `x-admin-key` headers) and applies a default
throttle (25 requests/second, burst 50) so a runaway script can't run up the bill.

**AWS Lambda.** One function, `ApiFunction`, holds the whole router (`app.py`): one cold start to warm,
one place to read logs, and the same handler runs locally through `local_server.py`. It runs on Python 3.12
on Graviton (arm64), which is cheaper per millisecond. A second function, `ExpireFunction`, is the
scheduled job, and `SeedFunction` is a one-off that loads fictional sample homes for the demo.

**Amazon DynamoDB.** Stores homes, needs and pledges in one on-demand table. It gives us the one property
the product's promise depends on: **an atomic, conditional transaction**, so two donors racing for the last
3 jackets can never both win and a need's count can never go over (details below). On-demand billing means
zero cost when idle.

**Amazon EventBridge (scheduled rule).** Every 15 minutes it invokes `ExpireFunction`, which finds pledges
still "pledged" 24 hours after their drop-off slot ended and releases them, so the pieces go back on the
board for other donors. This is what stops a no-show donor from blocking a shelter's need forever.

**Amazon Location Service.** Two uses. On the server, Places v2 `Geocode` (limited to India, biased to the
home's city) turns a typed address into coordinates, so donors see the nearest homes that need exactly what
they have. In the browser, a restricted API key loads Maps v2 vector tiles for the needs map (Indian
political view). The key can only call `GetTile` on AWS's map provider, and once the site's URL is set it
only works from that site. Geocoding happens on the server, never with the browser key. If Location is unavailable the server falls back to a built-in table of
locality centres, so matching never breaks.

**Amazon Bedrock (optional, off in the live demo).** When enabled, Claude Haiku 4.5 (via the Converse
API and the `au.anthropic...` inference profile) turns a home's free-text note into structured needs and a
donor's photo or sentence into items. The live demo runs with `BedrockModelId` empty because the account's
organization policy blocks Bedrock model access requests. The rule-based parser handles well-formed text
("12 men's jackets, size L") in its place.

**Amazon S3.** A private bucket for handover photos, the "proof of delivery" a home can attach when it
enters the donor's pledge code. The browser uploads straight to S3 with a short-lived presigned URL from
the API, so photos never pass through Lambda. Public access is blocked, objects are encrypted (SSE-S3),
plain-HTTP access is denied, and photos are deleted after 90 days because we don't need them longer.

**AWS IAM.** Each function has its own role with least privilege: the API can read and write only its own
table, only `photos/*` in its own bucket, only geocode on the Places provider and only invoke Bedrock models.
The expiry and seed functions can touch only the table.

**Amazon CloudWatch Logs.** Function logs, kept 14 days (7 for the seeder) so they don't pile up.

**AWS SAM / CloudFormation.** The whole backend is one template: `sam deploy` creates it, `sam delete`
removes every piece. Reviewers can read exactly what runs.

## DynamoDB single-table design

One table, string keys `PK` and `SK`, one global secondary index `GSI1` (`GSI1PK`, `GSI1SK`, all
attributes projected). Every item also carries a `type` attribute.

| Item | PK | SK | GSI1PK | GSI1SK |
|---|---|---|---|---|
| Home | `RECEIVER#<receiverId>` | `META` | `RECEIVERS` | `<city>` |
| Need | `RECEIVER#<receiverId>` | `NEED#<needId>` | `CITY#<city>` | `NEED#<createdAt, 12 digits>#<needId>` |
| Pledge | `RECEIVER#<receiverId>` | `PLEDGE#<pledgeId>` | `PLEDGES#<status>` | `<slotEnd, 12 digits>#<pledgeId>` |

Access patterns, each a single `GetItem` or `Query`:

| Pattern | How |
|---|---|
| A home's page: the home, its needs, its pledges | `Query PK = RECEIVER#<id>` (with `begins_with(SK, "NEED#")` or `"PLEDGE#"`) |
| Needs board for a city, newest first | `Query GSI1 GSI1PK = CITY#<city>`, `ScanIndexForward = false` |
| All homes, or the homes in a city | `Query GSI1 GSI1PK = RECEIVERS` (and `GSI1SK = <city>`) |
| Expiry job: open pledges whose slot has ended | `Query GSI1 GSI1PK = PLEDGES#pledged` (sorted by slot end) |
| Pledge receipt | `GetItem PK = RECEIVER#<rid>, SK = PLEDGE#<pid>` |

Putting a home, its needs and its pledges under one partition key keeps a home's dashboard to one query.
When a pledge is settled its `GSI1PK` moves from `PLEDGES#pledged` to `PLEDGES#received`, `#released` or
`#expired`, so the expiry job only ever reads pledges that are still open.

Every need keeps four counts with one invariant: **needed = remaining + pledged + received**.

A pledge starts as `pledged` and ends in exactly one of three final states. Each arrow shows what it does to
the need's counts:

```mermaid
stateDiagram-v2
  direction LR
  [*] --> pledged : donor pledges q pieces<br/>remaining -q, pledged +q
  pledged --> received : home types the donor's code<br/>pledged -q, received +q
  pledged --> released : home or donor cancels<br/>pledged -q, remaining +q
  pledged --> expired : 15-minute job, once slotEnd + GRACE_SECONDS has passed<br/>pledged -q, remaining +q
  received --> [*]
  released --> [*]
  expired --> [*]
```

`received`, `released` and `expired` are final: settling a pledge requires `status = pledged`, so none of them
can be settled twice. `GRACE_SECONDS` defaults to 24 hours. Every arrow moves `q` from one count to another and
never creates or destroys pieces, so **needed = remaining + pledged + received** holds after each one.

## The pledge transaction (why counts can never go over)

When a donor pledges `q` pieces against a need, `DynamoStore.create_pledge` sends one
`TransactWriteItems` with two actions that succeed or fail together:

```python
client.transact_write_items(TransactItems=[
    {"Update": {                                  # 1. take q pieces off the need
        "TableName": table,
        "Key": {"PK": {"S": "RECEIVER#<rid>"}, "SK": {"S": "NEED#<nid>"}},
        "UpdateExpression": "SET remaining = remaining - :q, pledged = pledged + :q, updatedAt = :t",
        "ConditionExpression": "attribute_exists(PK) AND #s = :open AND remaining >= :q",
        "ExpressionAttributeNames": {"#s": "status"},
        "ExpressionAttributeValues": {":q": {"N": "3"}, ":open": {"S": "open"}, ":t": {"N": "<now>"}},
    }},
    {"Put": {                                     # 2. write the pledge (with its WM-1234 code)
        "TableName": table,
        "Item": {"PK": {"S": "RECEIVER#<rid>"}, "SK": {"S": "PLEDGE#<pid>"}, ...},
        "ConditionExpression": "attribute_not_exists(PK)",
    }},
])
```

DynamoDB evaluates the condition `remaining >= :q` and applies the update in one isolated step. If two
donors both try to take the last 3 jackets at the same moment, one transaction commits (remaining goes to
0) and the other is cancelled with `TransactionCanceledException` because its condition is now false. The
API turns that into a **409** ("Someone pledged first...") carrying the current `remaining` count, so the app
can show "0 left" and offer the donor the next home that needs the same item. There is no read-then-write gap and no lock to
manage.

Settling a pledge is the mirror image: one transaction that flips the pledge from `pledged` to `received`
(home entered the code), `released` (home or donor cancelled) or `expired` (the 15-minute job), with the
condition `status = pledged` so a pledge can't be settled twice, and in the same transaction moves its `q`
from `pledged` to `received` or back to `remaining` on the need.

## How a donation is proven

1. Donor pledges: the transaction above reserves the pieces and the pledge gets a code (WM-1234).
2. Only the donor sees the code. The home's pledge list never includes it, so at the drop-off the home
   has to ask the donor for it and type it in (and can add a photo, uploaded straight to S3). The API
   refuses to mark a pledge received without the right code (403).
3. Only then does the pledge become `received`, and the donor's receipt page shows
   "Delivered, confirmed by <home>". The receipt records `confirmedBy: "code"` and whether the home is
   verified. What this proves: the donor and the home met, with this pledge. What it doesn't prove: the
   exact pieces or their condition (the optional photo helps there).
4. If nobody turns up, the EventBridge job expires the pledge 24 hours after its slot and the pieces go
   back on the board.
