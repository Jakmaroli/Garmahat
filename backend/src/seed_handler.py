"""One-off Lambda that loads the demo homes and needs into DynamoDB.

The sample homes in seed.py are FICTIONAL (made-up names, addresses and phone numbers).
They exist so the deployed demo has something on the board. Each one is saved with
isSample=True so the app can label it, and they should be described as sample data to
anyone who sees the demo. Do not run this against a table that real homes use.

Run once after `sam deploy`:
    sam remote invoke SeedFunction --stack-name garmahat --region ap-southeast-2

It does nothing if the sample homes are already there. To load them again anyway
(this adds a second copy of every sample need), send {"force": true} as the event.
"""
import os

import seed
from store import DynamoStore, NotFound


class _SampleTaggingStore:
    """Wraps a store so every home written by seed.load carries isSample=True."""

    def __init__(self, store):
        self._store = store

    def put_receiver(self, r):
        return self._store.put_receiver({**r, "isSample": True})

    def __getattr__(self, name):
        return getattr(self._store, name)


def handler(event=None, context=None):
    store = DynamoStore(os.environ["TABLE_NAME"])
    force = bool((event or {}).get("force")) if isinstance(event, dict) else False
    first = seed.HOMES[0][0]
    try:
        store.get_receiver(first)
        already = True
    except NotFound:
        already = False
    if already and not force:
        out = {"seeded": False, "reason": "Sample homes are already loaded. Send {\"force\": true} to load again."}
    else:
        seed.load(_SampleTaggingStore(store))
        out = {"seeded": True, "homes": len(seed.HOMES),
               "needs": sum(len(v) for v in seed.NEEDS.values()),
               "note": "These homes are fictional sample data. Home keys are demo-key-<receiverId>."}
    print(out)
    return out
