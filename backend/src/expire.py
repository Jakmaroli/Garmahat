"""Scheduled job (EventBridge): release pledges nobody delivered.

A pledge still 'pledged' 24 hours after its slot ends is marked 'expired' and its
pieces go back to the need's 'still needed' count, so other donors can pledge them.
"""
import os

GRACE_SECONDS = int(os.environ.get("GRACE_SECONDS", str(24 * 3600)))


def run(store, now):
    expired = []
    for p in store.list_pledges(status="pledged"):
        if p["slotEnd"] + GRACE_SECONDS < now:
            try:
                store.settle_pledge(p["receiverId"], p["pledgeId"], "expired")
                expired.append(p["pledgeId"])
            except Exception:  # someone settled it meanwhile
                continue
    return expired


def handler(event, context=None):
    import time

    from app import get_store

    done = run(get_store(), int(time.time()))
    print({"expired": len(done)})
    return {"expired": done}
