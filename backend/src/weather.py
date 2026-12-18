"""Tonight's forecast low for each city we have homes in.

Read from Open-Meteo (https://open-meteo.com), a free forecast API that needs no key. A
nightly Lambda (weather_handler.py) stores one record per city; the API serves what was
stored and never calls out during a request.

Only real forecast numbers are ever shown. If the call fails or the record is stale, the
app shows nothing about the weather rather than a number nobody can stand behind.
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, time, timedelta, timezone

ENDPOINT = "https://api.open-meteo.com/v1/forecast"
TZ_NAME = "Asia/Kolkata"
IST = timezone(timedelta(hours=5, minutes=30))

# A home needs warm clothes tonight when the low is at or below this. Shown next to the
# number, so a reader can judge the threshold for themselves.
COLD_AT_OR_BELOW_C = 16.0

# How old a stored forecast may be before the app stops showing it (the job runs nightly).
MAX_AGE_SECONDS = 30 * 60 * 60


def _night_window(now=None):
    """Tonight: from now until 09:00 next morning, IST. Before 09:00, the rest of this night."""
    now = now or datetime.now(IST)
    morning = datetime.combine(now.date(), time(9, 0), tzinfo=IST)
    if now >= morning:
        morning += timedelta(days=1)
    return now, morning


def fetch_city_low(lat, lng, now=None, opener=None, timeout=8):
    """Lowest hourly temperature forecast between now and 09:00 tomorrow, in °C.

    Returns {"lowC", "atIso", "source"} or None when the forecast has nothing for the
    window. Raises on network or parse errors; the caller decides what to do.
    """
    start, end = _night_window(now)
    query = urllib.parse.urlencode({
        "latitude": f"{lat:.4f}", "longitude": f"{lng:.4f}",
        "hourly": "temperature_2m", "timezone": TZ_NAME, "forecast_days": 2,
    })
    url = f"{ENDPOINT}?{query}"
    raw = (opener or _open)(url, timeout)
    data = json.loads(raw)
    hourly = data.get("hourly") or {}
    times, temps = hourly.get("time") or [], hourly.get("temperature_2m") or []
    best = None
    for stamp, temp in zip(times, temps):
        if temp is None:
            continue
        when = datetime.fromisoformat(stamp).replace(tzinfo=IST)
        if start <= when <= end and (best is None or temp < best[1]):
            best = (when, temp)
    if best is None:
        return None
    return {"lowC": round(float(best[1]), 1), "atIso": best[0].isoformat(), "source": "open-meteo"}


def _open(url, timeout):
    req = urllib.request.Request(url, headers={"User-Agent": "garmahat/1.0 (hackathon demo)"})
    with urllib.request.urlopen(req, timeout=timeout) as res:  # noqa: S310 - fixed https endpoint
        return res.read().decode()


def cold_threshold():
    try:
        return float(os.environ.get("COLD_AT_OR_BELOW_C", COLD_AT_OR_BELOW_C))
    except ValueError:
        return COLD_AT_OR_BELOW_C


def public_view(records, now_ts=None):
    """Turn stored per-city records into what the app shows.

    Stale or malformed records are dropped, so a reader only ever sees a real, recent
    forecast. Returns {"coldAtOrBelowC", "cities": {city: {lowC, atIso, fetchedAt, isCold}}}.
    """
    import time as _time

    now_ts = int(now_ts if now_ts is not None else _time.time())
    limit = cold_threshold()
    cities = {}
    for rec in records or []:
        city, low, fetched = rec.get("city"), rec.get("lowC"), rec.get("fetchedAt")
        if not city or low is None or not fetched:
            continue
        if now_ts - int(fetched) > MAX_AGE_SECONDS:
            continue
        low = float(low)
        cities[city] = {"lowC": low, "atIso": rec.get("atIso"), "fetchedAt": int(fetched),
                        "source": rec.get("source", "open-meteo"), "isCold": low <= limit}
    return {"coldAtOrBelowC": limit, "cities": cities}
