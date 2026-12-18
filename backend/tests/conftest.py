"""Shared fixtures for the Garmahat backend tests.

- backend/src goes on sys.path so tests import the same modules Lambda runs.
- `store` is parametrized over MemoryStore and a DynamoStore backed by moto, with a table
  shaped like the SAM design (PK/SK strings, GSI1 on GSI1PK/GSI1SK, PAY_PER_REQUEST).
- `api` gives a fresh, seeded MemoryStore wired into app.handler plus a small caller.
"""
import json
import os
import sys
import time

import pytest

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(BACKEND, "src")
if SRC not in sys.path:
    sys.path.insert(0, SRC)

# Never touch a real AWS account from tests.
os.environ.pop("TABLE_NAME", None)
for _var in ("LOCATION_INDEX", "USE_AMAZON_LOCATION", "PHOTO_BUCKET", "BEDROCK_MODEL_ID", "ADMIN_KEY",
             "ALLOW_ORIGIN", "GRACE_SECONDS"):
    os.environ.pop(_var, None)
os.environ["AWS_ACCESS_KEY_ID"] = "testing"
os.environ["AWS_SECRET_ACCESS_KEY"] = "testing"
os.environ["AWS_SESSION_TOKEN"] = "testing"
os.environ["AWS_DEFAULT_REGION"] = "us-east-1"
os.environ["BEDROCK_ENABLED"] = "0"

TABLE = "garmahat-test"


# ------------------------------------------------------------------ builders


def make_receiver(rid="home_test", city="Mysuru", locality="Nazarbad", **extra):
    import geo
    from app import hash_key

    lat, lng = geo.locality_point(city, locality) or (12.3, 76.6)
    r = {
        "receiverId": rid, "name": f"Test home {rid}", "type": "night_shelter", "city": city,
        "locality": locality, "address": "1st Main", "phone": "+91 90000 00000", "about": "",
        "lat": lat, "lng": lng,
        "dropoffHours": {"days": ["Mon", "Tue"], "from": "10:00", "to": "18:00"},
        "verified": False, "createdAt": int(time.time()), "keyHash": hash_key(f"demo-key-{rid}"),
    }
    r.update(extra)
    return r


_SEQ = [0]


def make_need(rid="home_test", city="Mysuru", category="jacket", group="men", size="L", qty=12,
              urgency="high", status="open", created=None, **extra):
    from store import new_id

    _SEQ[0] += 1
    t = int(time.time())
    n = {
        "needId": new_id("need"), "receiverId": rid, "city": city, "category": category, "group": group,
        "size": size, "needed": qty, "remaining": qty, "pledged": 0, "received": 0, "urgency": urgency,
        "note": "", "status": status, "createdAt": created if created is not None else t - 1000 + _SEQ[0],
        "updatedAt": t,
    }
    n.update(extra)
    return n


def make_pledge(need, qty=1, slot_end=None, **extra):
    from store import new_id, pledge_code

    t = int(time.time())
    p = {
        "pledgeId": new_id("pl"), "code": pledge_code(), "receiverId": need["receiverId"],
        "needId": need["needId"], "homeName": "Test home", "category": need["category"],
        "group": need["group"], "size": need["size"], "qty": qty, "condition": "new",
        "donorName": "Asha", "donorPhone": "+91 98450 12345", "handover": "dropoff", "pickupAddress": None,
        "slotStart": t, "slotEnd": slot_end if slot_end is not None else t + 3600,
        "status": "pledged", "createdAt": t,
    }
    p.update(extra)
    return p


def assert_invariant(need):
    assert need["needed"] == need["remaining"] + need["pledged"] + need["received"], need
    assert need["remaining"] >= 0 and need["pledged"] >= 0 and need["received"] >= 0, need


# ------------------------------------------------------------------ stores


@pytest.fixture
def memory_store():
    from store import MemoryStore

    return MemoryStore()


def create_table(client):
    client.create_table(
        TableName=TABLE,
        BillingMode="PAY_PER_REQUEST",
        AttributeDefinitions=[
            {"AttributeName": "PK", "AttributeType": "S"},
            {"AttributeName": "SK", "AttributeType": "S"},
            {"AttributeName": "GSI1PK", "AttributeType": "S"},
            {"AttributeName": "GSI1SK", "AttributeType": "S"},
        ],
        KeySchema=[{"AttributeName": "PK", "KeyType": "HASH"}, {"AttributeName": "SK", "KeyType": "RANGE"}],
        GlobalSecondaryIndexes=[{
            "IndexName": "GSI1",
            "KeySchema": [{"AttributeName": "GSI1PK", "KeyType": "HASH"},
                          {"AttributeName": "GSI1SK", "KeyType": "RANGE"}],
            "Projection": {"ProjectionType": "ALL"},
        }],
    )


@pytest.fixture
def dynamo_store():
    import boto3
    from moto import mock_aws

    from store import DynamoStore

    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="us-east-1")
        create_table(resource.meta.client)
        yield DynamoStore(TABLE, resource=resource)


@pytest.fixture(params=["memory", "dynamo"])
def store(request):
    """Every store test runs against both implementations."""
    return request.getfixturevalue(f"{request.param}_store")


# ------------------------------------------------------------------ api


class Api:
    def __init__(self, app, store):
        self.app, self.store = app, store

    def call(self, method, path, body=None, query=None, headers=None, raw_body=None, b64=False):
        event = {
            "version": "2.0",
            "rawPath": path,
            "queryStringParameters": query,
            "headers": headers or {},
            "requestContext": {"http": {"method": method, "path": path}},
            "isBase64Encoded": b64,
        }
        if raw_body is not None:
            event["body"] = raw_body
        elif body is not None:
            event["body"] = json.dumps(body)
        out = self.app.handler(event)
        data = json.loads(out["body"]) if out.get("body") else None
        return out["statusCode"], data, out.get("headers", {})

    def get(self, path, query=None, headers=None):
        return self.call("GET", path, query=query, headers=headers)

    def post(self, path, body=None, headers=None):
        return self.call("POST", path, body=body if body is not None else {}, headers=headers)

    def patch(self, path, body=None, headers=None):
        return self.call("PATCH", path, body=body if body is not None else {}, headers=headers)

    @staticmethod
    def key(rid):
        return {"x-home-key": f"demo-key-{rid}"}

    def need(self, rid, category, group=None, size=None):
        for n in self.store.list_needs(receiver_id=rid):
            if n["category"] == category and (group is None or n["group"] == group) \
                    and (size is None or n["size"] == size):
                return n
        raise AssertionError(f"no {category} need at {rid}")

    def pledge_body(self, need, qty=1, **extra):
        t = int(time.time())
        body = {
            "receiverId": need["receiverId"], "needId": need["needId"], "qty": qty, "condition": "new",
            "donorName": "Asha Rao", "donorPhone": "+91 98450 12345", "handover": "dropoff",
            "slotStart": t + 600, "slotEnd": t + 4200,
        }
        body.update(extra)
        return body

    def pledge(self, need, qty=1, **extra):
        return self.post("/api/pledges", self.pledge_body(need, qty, **extra))


@pytest.fixture
def api():
    import app
    import seed
    from store import MemoryStore

    s = MemoryStore()
    seed.load(s)
    app.set_store(s)
    yield Api(app, s)
    app.set_store(None)
