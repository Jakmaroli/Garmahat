"""Nightly Lambda: stores tonight's forecast low for each city that has homes.

Run by an EventBridge schedule (see template.yaml). One Open-Meteo call per city, then one
write per city. A city whose call fails keeps its previous record, and the app hides any
record older than weather.MAX_AGE_SECONDS, so nothing invented is ever shown.
"""
import os
import time

import geo
import weather
from store import DynamoStore


def handler(event=None, context=None):
    store = DynamoStore(os.environ["TABLE_NAME"])
    cities = sorted({r.get("city") for r in store.list_receivers() if r.get("city")})
    done, failed = [], []
    for city in cities:
        point = geo.city_centre(city)
        if not point:
            failed.append({"city": city, "error": "no coordinates for this city"})
            continue
        try:
            found = weather.fetch_city_low(point[0], point[1])
        except Exception as exc:  # network, timeout, bad JSON: keep whatever is stored
            failed.append({"city": city, "error": type(exc).__name__})
            continue
        if not found:
            failed.append({"city": city, "error": "no hourly forecast for tonight"})
            continue
        store.put_weather({"city": city, "fetchedAt": int(time.time()), **found})
        done.append({"city": city, "lowC": found["lowC"]})
    out = {"updated": done, "failed": failed}
    print(out)
    return out
