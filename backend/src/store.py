"""Storage. Two implementations with the same methods:

- MemoryStore: in-process, used for local runs and tests. A lock makes pledges atomic.
- DynamoStore: one DynamoDB table. Pledges use TransactWriteItems with a condition
  "remaining >= qty", so two donors can never over-fill the same need.

Single-table layout:
  PK=RECEIVER#<id>  SK=META                 the home
  PK=RECEIVER#<id>  SK=NEED#<needId>        a need     (GSI1PK=CITY#<city>, GSI1SK=NEED#<created>)
  PK=RECEIVER#<id>  SK=PLEDGE#<pledgeId>    a pledge   (GSI1PK=PLEDGES, GSI1SK=<slotEnd> while pledged)
"""
import copy
import secrets
import string
import threading
import time
import uuid
from decimal import Decimal


class Conflict(Exception):
    """A pledge asked for more than is still needed, or the item changed state."""

    def __init__(self, message, remaining=None):
        super().__init__(message)
        self.remaining = remaining


class NotFound(Exception):
    pass


def now_ts():
    return int(time.time())


def new_id(prefix):
    return f"{prefix}_{uuid.uuid4().hex[:10]}"


def pledge_code():
    # secrets, not random: the code is the proof of handover, so it must not be predictable.
    return "WM-" + "".join(secrets.choice(string.digits) for _ in range(4))


# A 4-digit code has only 10,000 values, so a home gets a limited number of tries per window.
CODE_ATTEMPT_LIMIT = 10
CODE_ATTEMPT_WINDOW = 15 * 60  # seconds


def _need_status(need):
    if need["received"] >= need["needed"]:
        return "fulfilled"
    return need.get("status", "open") if need.get("status") == "closed" else "open"


SETTLED = ("received", "released", "expired")
CLOSED_MSG = "This home has closed this need. 0 left."
RACE_MSG = "Someone pledged first. Fewer pieces are still needed."
# Fields settle_pledge may never overwrite through `extra`.
_PROTECTED = {"pledgeId", "code", "receiverId", "needId", "qty", "status", "settledAt", "receivedAt",
              "createdAt", "PK", "SK", "GSI1PK", "GSI1SK", "type", "itemType"}


def _check_extra(extra):
    extra = dict(extra or {})
    bad = _PROTECTED & set(extra)
    if bad:
        raise ValueError(f"settle_pledge cannot set {sorted(bad)}")
    return extra


# ---------------------------------------------------------------- memory


class MemoryStore:
    def __init__(self):
        self._lock = threading.RLock()
        self.receivers, self.needs, self.pledges, self.weather = {}, {}, {}, {}

    # homes
    def put_receiver(self, r):
        with self._lock:
            self.receivers[r["receiverId"]] = copy.deepcopy(r)
        return r

    def list_receivers(self, city=None):
        with self._lock:
            return [copy.deepcopy(r) for r in self.receivers.values() if not city or r["city"] == city]

    def get_receiver(self, rid):
        with self._lock:
            if rid not in self.receivers:
                raise NotFound("home not found")
            return copy.deepcopy(self.receivers[rid])

    def update_receiver(self, rid, fields):
        with self._lock:
            if rid not in self.receivers:
                raise NotFound("home not found")
            self.receivers[rid].update(copy.deepcopy(fields))
            return copy.deepcopy(self.receivers[rid])

    def register_code_attempt(self, rid, now=None, limit=CODE_ATTEMPT_LIMIT, window=CODE_ATTEMPT_WINDOW):
        """Count one try at a donor's code for this home. Returns (allowed, retry_after_seconds).

        Counted before the code is compared, so parallel guesses can't slip past the limit.
        """
        now = int(now if now is not None else time.time())
        with self._lock:
            if rid not in self.receivers:
                raise NotFound("home not found")
            r = self.receivers[rid]
            start = r.get("codeWindowStart")
            if start is None or now - start >= window:
                r["codeWindowStart"], r["codeAttempts"] = now, 1
                return True, 0
            r["codeAttempts"] = r.get("codeAttempts", 0) + 1
            if r["codeAttempts"] <= limit:
                return True, 0
            return False, max(1, window - (now - start))

    def clear_code_attempts(self, rid):
        """A correct code ends the run of tries."""
        with self._lock:
            if rid in self.receivers:
                self.receivers[rid].pop("codeAttempts", None)
                self.receivers[rid].pop("codeWindowStart", None)

    # weather (one record per city, written by the nightly forecast job)
    def put_weather(self, rec):
        with self._lock:
            self.weather[rec["city"]] = copy.deepcopy(rec)
        return rec

    def list_weather(self):
        with self._lock:
            return [copy.deepcopy(w) for w in self.weather.values()]

    # needs
    def put_need(self, n):
        with self._lock:
            self.needs[n["needId"]] = copy.deepcopy(n)
        return n

    def list_needs(self, city=None, receiver_id=None):
        with self._lock:
            out = []
            for n in self.needs.values():
                if receiver_id and n["receiverId"] != receiver_id:
                    continue
                if city and n["city"] != city:
                    continue
                out.append(copy.deepcopy(n))
            return sorted(out, key=lambda n: n["createdAt"], reverse=True)

    def get_need(self, rid, nid):
        with self._lock:
            n = self.needs.get(nid)
            if not n or n["receiverId"] != rid:
                raise NotFound("need not found")
            return copy.deepcopy(n)

    def set_need_status(self, rid, nid, status):
        """open <-> closed without touching the counts (a fulfilled need stays fulfilled)."""
        with self._lock:
            n = self.needs.get(nid)
            if not n or n["receiverId"] != rid:
                raise NotFound("need not found")
            if n["status"] == "fulfilled":
                raise Conflict("This need is already fulfilled.")
            n["status"] = status
            n["updatedAt"] = now_ts()
            return copy.deepcopy(n)

    # pledges
    def create_pledge(self, p):
        with self._lock:
            n = self.needs.get(p["needId"])
            if not n or n["receiverId"] != p["receiverId"]:
                raise NotFound("need not found")
            if n["status"] != "open":
                raise Conflict(CLOSED_MSG, 0)
            if n["remaining"] < p["qty"]:
                raise Conflict(RACE_MSG, n["remaining"])
            n["remaining"] -= p["qty"]
            n["pledged"] += p["qty"]
            n["updatedAt"] = now_ts()
            self.pledges[p["pledgeId"]] = copy.deepcopy(p)
            return copy.deepcopy(p), copy.deepcopy(n)

    def list_pledges(self, receiver_id=None, status=None):
        with self._lock:
            out = [
                copy.deepcopy(p) for p in self.pledges.values()
                if (not receiver_id or p["receiverId"] == receiver_id) and (not status or p["status"] == status)
            ]
            return sorted(out, key=lambda p: p["createdAt"], reverse=True)

    def get_pledge(self, rid, pid):
        with self._lock:
            p = self.pledges.get(pid)
            if not p or p["receiverId"] != rid:
                raise NotFound("pledge not found")
            return copy.deepcopy(p)

    def settle_pledge(self, rid, pid, new_status, extra=None):
        """pledged -> received | released | expired, updating the need's counts.

        extra: optional fields saved on the pledge in the same step (e.g. photoKey).
        """
        if new_status not in SETTLED:
            raise ValueError(new_status)
        extra = _check_extra(extra)
        with self._lock:
            p = self.pledges.get(pid)
            if not p or p["receiverId"] != rid:
                raise NotFound("pledge not found")
            if p["status"] != "pledged":
                raise Conflict(f"This pledge is already {p['status']}.")
            n = self.needs[p["needId"]]
            n["pledged"] -= p["qty"]
            if new_status == "received":
                n["received"] += p["qty"]
            else:
                n["remaining"] += p["qty"]
            n["status"] = _need_status(n)
            n["updatedAt"] = now_ts()
            t = now_ts()
            p.update(copy.deepcopy(extra))
            p["status"] = new_status
            p["settledAt"] = t
            if new_status == "received":
                p["receivedAt"] = t
            return copy.deepcopy(p), copy.deepcopy(n)


# ---------------------------------------------------------------- dynamodb


# Internal record-kind marker on every DynamoDB item ("receiver" | "need" | "pledge").
# It is NOT called "type": a home has its own "type" (night_shelter, orphanage, ...).
KIND = "itemType"
_KEY_FIELDS = ("PK", "SK", "GSI1PK", "GSI1SK", KIND)
# Items written before the marker was renamed carry type="need"/"pledge" as the marker.
_LEGACY_KIND = {"NEED#": "need", "PLEDGE#": "pledge"}


def _clean(item):
    """DynamoDB returns Decimals; turn them back into int/float and drop key fields.

    Keeps a home's real `type`. Drops `type` only on needs/pledges written by older code,
    where it was the record-kind marker (needs and pledges have no `type` of their own).
    """
    sk = item.get("SK") or ""
    legacy = next((v for pre, v in _LEGACY_KIND.items() if isinstance(sk, str) and sk.startswith(pre)), None)
    out = {}
    for k, v in item.items():
        if k in _KEY_FIELDS:
            continue
        if k == "type" and legacy is not None and v == legacy:
            continue
        if isinstance(v, Decimal):
            v = int(v) if v == v.to_integral_value() else float(v)
        out[k] = v
    return out


def _dec(item):
    return {k: (Decimal(str(v)) if isinstance(v, float) else v) for k, v in item.items()}


class DynamoStore:
    def __init__(self, table_name, client=None, resource=None):
        import boto3
        from boto3.dynamodb.types import TypeSerializer

        self.resource = resource or boto3.resource("dynamodb")
        # transact_write_items takes typed attribute values ({"S": ...}), so it needs a
        # low-level client. The resource's own client re-serialises every parameter
        # (it would turn {"S": "x"} into a map and the key would no longer match).
        self.client = client or boto3.client("dynamodb", region_name=self.resource.meta.client.meta.region_name)
        self.rclient = self.resource.meta.client  # errors raised by self.table.* calls
        self.table = self.resource.Table(table_name)
        self.name = table_name
        self.ser = TypeSerializer()

    def _av(self, item):
        return {k: self.ser.serialize(v) for k, v in _dec(item).items()}

    # homes
    def put_receiver(self, r):
        self.table.put_item(Item=_dec({"PK": f"RECEIVER#{r['receiverId']}", "SK": "META", KIND: "receiver",
                                       "GSI1PK": "RECEIVERS", "GSI1SK": r["city"], **r}))
        return r

    def list_receivers(self, city=None):
        from boto3.dynamodb.conditions import Key

        cond = Key("GSI1PK").eq("RECEIVERS")
        if city:
            cond = cond & Key("GSI1SK").eq(city)
        items = self._query(IndexName="GSI1", KeyConditionExpression=cond)
        return [_clean(i) for i in items]

    def get_receiver(self, rid):
        item = self.table.get_item(Key={"PK": f"RECEIVER#{rid}", "SK": "META"}).get("Item")
        if not item:
            raise NotFound("home not found")
        return _clean(item)

    def update_receiver(self, rid, fields):
        if not fields:
            return self.get_receiver(rid)
        names = {f"#f{i}": k for i, k in enumerate(fields)}
        values = {f":v{i}": v for i, v in enumerate(_dec(fields).values())}
        try:
            out = self.table.update_item(
                Key={"PK": f"RECEIVER#{rid}", "SK": "META"},
                UpdateExpression="SET " + ", ".join(f"#f{i} = :v{i}" for i in range(len(fields))),
                ConditionExpression="attribute_exists(PK)",
                ExpressionAttributeNames=names, ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )
        except self.rclient.exceptions.ConditionalCheckFailedException:
            raise NotFound("home not found")
        return _clean(out["Attributes"])

    def register_code_attempt(self, rid, now=None, limit=CODE_ATTEMPT_LIMIT, window=CODE_ATTEMPT_WINDOW):
        """Count one try at a donor's code for this home. Returns (allowed, retry_after_seconds).

        The count is an atomic ADD done before the code is compared, so parallel guesses
        each get their own number and only the first `limit` of them are ever checked.
        """
        now = int(now if now is not None else time.time())
        key = {"PK": f"RECEIVER#{rid}", "SK": "META"}
        try:
            out = self.table.update_item(
                Key=key,
                UpdateExpression="SET codeWindowStart = if_not_exists(codeWindowStart, :now) ADD codeAttempts :one",
                ConditionExpression="attribute_exists(PK)",
                ExpressionAttributeValues={":now": now, ":one": 1},
                ReturnValues="ALL_NEW",
            )
        except self.rclient.exceptions.ConditionalCheckFailedException:
            raise NotFound("home not found")
        attrs = out["Attributes"]
        start, attempts = int(attrs["codeWindowStart"]), int(attrs["codeAttempts"])
        if now - start >= window:  # old window: start a new one with this try
            self.table.update_item(
                Key=key, UpdateExpression="SET codeWindowStart = :now, codeAttempts = :one",
                ExpressionAttributeValues={":now": now, ":one": 1})
            return True, 0
        if attempts <= limit:
            return True, 0
        return False, max(1, window - (now - start))

    def clear_code_attempts(self, rid):
        """A correct code ends the run of tries."""
        try:
            self.table.update_item(
                Key={"PK": f"RECEIVER#{rid}", "SK": "META"},
                UpdateExpression="REMOVE codeAttempts, codeWindowStart",
                ConditionExpression="attribute_exists(PK)")
        except self.rclient.exceptions.ConditionalCheckFailedException:
            pass

    # weather (one record per city, written by the nightly forecast job)
    def put_weather(self, rec):
        self.table.put_item(Item=_dec({"PK": "WEATHER", "SK": f"CITY#{rec['city']}",
                                       KIND: "weather", **rec}))
        return rec

    def list_weather(self):
        from boto3.dynamodb.conditions import Key

        items = self._query(KeyConditionExpression=Key("PK").eq("WEATHER"))
        return [_clean(i) for i in items]

    # needs
    def put_need(self, n):
        self.table.put_item(Item=_dec({"PK": f"RECEIVER#{n['receiverId']}", "SK": f"NEED#{n['needId']}",
                                       KIND: "need", "GSI1PK": f"CITY#{n['city']}",
                                       "GSI1SK": f"NEED#{n['createdAt']:012d}#{n['needId']}", **n}))
        return n

    def list_needs(self, city=None, receiver_id=None):
        from boto3.dynamodb.conditions import Key

        if receiver_id:
            items = self._query(KeyConditionExpression=Key("PK").eq(f"RECEIVER#{receiver_id}")
                                & Key("SK").begins_with("NEED#"))
        elif city:
            items = self._query(IndexName="GSI1", KeyConditionExpression=Key("GSI1PK").eq(f"CITY#{city}"),
                                ScanIndexForward=False)
        else:
            items = []
            for c in {r["city"] for r in self.list_receivers()}:
                items += self._query(IndexName="GSI1", KeyConditionExpression=Key("GSI1PK").eq(f"CITY#{c}"))
        needs = [_clean(i) for i in items]
        if city:
            needs = [n for n in needs if n["city"] == city]
        return sorted(needs, key=lambda n: n["createdAt"], reverse=True)

    def get_need(self, rid, nid):
        item = self.table.get_item(Key={"PK": f"RECEIVER#{rid}", "SK": f"NEED#{nid}"}).get("Item")
        if not item:
            raise NotFound("need not found")
        return _clean(item)

    def set_need_status(self, rid, nid, status):
        """open <-> closed without rewriting the counts, so a pledge landing at the same
        moment is never lost (put_need would overwrite remaining/pledged)."""
        try:
            out = self.table.update_item(
                Key={"PK": f"RECEIVER#{rid}", "SK": f"NEED#{nid}"},
                UpdateExpression="SET #s = :s, updatedAt = :t",
                ConditionExpression="attribute_exists(PK) AND #s <> :f",
                ExpressionAttributeNames={"#s": "status"},
                ExpressionAttributeValues={":s": status, ":f": "fulfilled", ":t": now_ts()},
                ReturnValues="ALL_NEW",
            )
        except self.rclient.exceptions.ConditionalCheckFailedException:
            self.get_need(rid, nid)  # raises NotFound if missing
            raise Conflict("This need is already fulfilled.")
        return _clean(out["Attributes"])

    # pledges
    def create_pledge(self, p):
        need_key = {"PK": {"S": f"RECEIVER#{p['receiverId']}"}, "SK": {"S": f"NEED#{p['needId']}"}}
        item = {"PK": f"RECEIVER#{p['receiverId']}", "SK": f"PLEDGE#{p['pledgeId']}", KIND: "pledge",
                "GSI1PK": "PLEDGES#pledged", "GSI1SK": f"{p['slotEnd']:012d}#{p['pledgeId']}", **p}
        try:
            self.client.transact_write_items(TransactItems=[
                {"Update": {
                    "TableName": self.name, "Key": need_key,
                    "UpdateExpression": "SET remaining = remaining - :q, pledged = pledged + :q, updatedAt = :t",
                    "ConditionExpression": "attribute_exists(PK) AND #s = :open AND remaining >= :q",
                    "ExpressionAttributeNames": {"#s": "status"},
                    "ExpressionAttributeValues": {":q": {"N": str(p["qty"])}, ":open": {"S": "open"},
                                                  ":t": {"N": str(now_ts())}},
                }},
                {"Put": {"TableName": self.name, "Item": self._av(item),
                         "ConditionExpression": "attribute_not_exists(PK)"}},
            ])
        except self.client.exceptions.TransactionCanceledException:
            try:
                n = self.get_need(p["receiverId"], p["needId"])
            except NotFound:
                raise
            if n.get("status") != "open":
                raise Conflict(CLOSED_MSG, 0)
            raise Conflict(RACE_MSG, n["remaining"])
        return p, self.get_need(p["receiverId"], p["needId"])

    def list_pledges(self, receiver_id=None, status=None):
        from boto3.dynamodb.conditions import Key

        if receiver_id:
            items = self._query(KeyConditionExpression=Key("PK").eq(f"RECEIVER#{receiver_id}")
                                & Key("SK").begins_with("PLEDGE#"))
        else:
            items = self._query(IndexName="GSI1", KeyConditionExpression=Key("GSI1PK").eq(f"PLEDGES#{status or 'pledged'}"))
        out = [_clean(i) for i in items]
        if status:
            out = [p for p in out if p["status"] == status]
        return sorted(out, key=lambda p: p["createdAt"], reverse=True)

    def get_pledge(self, rid, pid):
        item = self.table.get_item(Key={"PK": f"RECEIVER#{rid}", "SK": f"PLEDGE#{pid}"}).get("Item")
        if not item:
            raise NotFound("pledge not found")
        return _clean(item)

    def settle_pledge(self, rid, pid, new_status, extra=None):
        """Pledge status change and need counts in one transaction. `extra` fields
        (e.g. photoKey) are written on the pledge inside the same transaction."""
        if new_status not in SETTLED:
            raise ValueError(new_status)
        extra = _check_extra(extra)
        p = self.get_pledge(rid, pid)
        if p["status"] != "pledged":
            raise Conflict(f"This pledge is already {p['status']}.")
        q = {"N": str(p["qty"])}
        if new_status == "received":
            need_update = "SET pledged = pledged - :q, received = received + :q, updatedAt = :t"
        else:
            need_update = "SET pledged = pledged - :q, remaining = remaining + :q, updatedAt = :t"
        ts = now_ts()
        t = {"N": str(ts)}
        sets = ["#s = :new", "settledAt = :t", "GSI1PK = :g"]
        names = {"#s": "status"}
        values = {":new": {"S": new_status}, ":pledged": {"S": "pledged"}, ":t": t,
                  ":g": {"S": f"PLEDGES#{new_status}"}}
        if new_status == "received":
            sets.append("receivedAt = :t")
        for i, (k, v) in enumerate(extra.items()):
            names[f"#x{i}"] = k
            values[f":x{i}"] = self.ser.serialize(_dec({k: v})[k])
            sets.append(f"#x{i} = :x{i}")
        try:
            self.client.transact_write_items(TransactItems=[
                {"Update": {
                    "TableName": self.name,
                    "Key": {"PK": {"S": f"RECEIVER#{rid}"}, "SK": {"S": f"PLEDGE#{pid}"}},
                    "UpdateExpression": "SET " + ", ".join(sets),
                    "ConditionExpression": "#s = :pledged",
                    "ExpressionAttributeNames": names,
                    "ExpressionAttributeValues": values,
                }},
                {"Update": {
                    "TableName": self.name,
                    "Key": {"PK": {"S": f"RECEIVER#{rid}"}, "SK": {"S": f"NEED#{p['needId']}"}},
                    "UpdateExpression": need_update,
                    "ConditionExpression": "attribute_exists(PK) AND pledged >= :q",
                    "ExpressionAttributeValues": {":q": q, ":t": t},
                }},
            ])
        except self.client.exceptions.TransactionCanceledException:
            raise Conflict("This pledge changed in the meantime. Refresh and try again.")
        n = self.get_need(rid, p["needId"])
        status = _need_status(n)
        if status != n.get("status"):
            # Conditional on the status we just read, so a home closing the need at the
            # same moment is not overwritten.
            try:
                self.table.update_item(Key={"PK": f"RECEIVER#{rid}", "SK": f"NEED#{p['needId']}"},
                                       UpdateExpression="SET #s = :s", ConditionExpression="#s = :old",
                                       ExpressionAttributeNames={"#s": "status"},
                                       ExpressionAttributeValues={":s": status, ":old": n.get("status")})
                n["status"] = status
            except self.rclient.exceptions.ConditionalCheckFailedException:
                n = self.get_need(rid, p["needId"])
        p.update(extra)
        p["status"] = new_status
        p["settledAt"] = ts
        if new_status == "received":
            p["receivedAt"] = ts
        return p, n

    def _query(self, **kw):
        items, resp = [], self.table.query(**kw)
        items += resp.get("Items", [])
        while "LastEvaluatedKey" in resp:
            resp = self.table.query(ExclusiveStartKey=resp["LastEvaluatedKey"], **kw)
            items += resp.get("Items", [])
        return items
