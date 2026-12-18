"""Locations: a small built-in table of localities, plus Amazon Location Service when deployed.

Locally (USE_AMAZON_LOCATION unset) we geocode from LOCALITIES, which hold approximate
centre points. On AWS the template sets USE_AMAZON_LOCATION=1 and free-text addresses are
geocoded with Amazon Location Service Places v2 (`geo-places` Geocode), limited to India.
If that call fails for any reason we fall back to the built-in table, so the app keeps working.
"""
import math
import os

# Approximate centres (lat, lng). Good enough for "how far is this home" in a demo.
LOCALITIES = {
    "Mysuru": {
        "Kuvempunagar": (12.2850, 76.6220), "Vijayanagar": (12.3300, 76.6100),
        "Saraswathipuram": (12.3020, 76.6260), "Jayalakshmipuram": (12.3220, 76.6280),
        "Gokulam": (12.3300, 76.6400), "Bannimantap": (12.3320, 76.6650),
        "Nazarbad": (12.3030, 76.6650), "Chamundipuram": (12.2900, 76.6500),
        "Hinkal": (12.3300, 76.6000), "Hebbal": (12.3500, 76.6200),
    },
    "Bengaluru": {
        "Koramangala": (12.9352, 77.6245), "Jayanagar": (12.9250, 77.5938),
        "Indiranagar": (12.9719, 77.6412), "Malleshwaram": (13.0031, 77.5643),
        "Rajajinagar": (12.9910, 77.5520), "Whitefield": (12.9698, 77.7500),
        "KR Market": (12.9650, 77.5770), "Shivajinagar": (12.9857, 77.6057),
        "BTM Layout": (12.9166, 77.6101), "Yeshwanthpur": (13.0280, 77.5400),
    },
}


def haversine_km(a, b):
    lat1, lng1 = map(math.radians, a)
    lat2, lng2 = map(math.radians, b)
    d = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(d))


def locality_point(city, locality):
    return LOCALITIES.get(city, {}).get(locality)


_GEO_PLACES = None


def _amazon_client():
    """Cached boto3 client for Amazon Location Places v2 (needs boto3 >= 1.35.52)."""
    global _GEO_PLACES
    if _GEO_PLACES is None:
        import boto3  # only needed on AWS

        _GEO_PLACES = boto3.client("geo-places")
    return _GEO_PLACES


def _city_centre(city):
    """Rough centre of a known city (mean of its localities), as (lat, lng), or None."""
    points = list(LOCALITIES.get(city, {}).values())
    if not points:
        return None
    return (sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points))


def city_centre(city):
    """Rough centre of a known city, as (lat, lng), or None. Used for the city forecast."""
    return _city_centre(city)


def amazon_geocode(text, city=None, persist=False):
    """Geocode with Amazon Location Places v2. Returns the result dict, or None if nothing matched.

    persist=True when the point will be saved (a home's location): Amazon Location's terms
    require IntendedUse="Storage" for stored results (billed at a higher rate). A donor's
    one-off "how far is this" lookup is SingleUse.
    Raises on AWS errors; geocode() catches them and falls back to the built-in table.
    """
    query = f"{text}, {city}" if city and city.lower() not in text.lower() else text
    params = {
        "QueryText": query[:200],  # API limit is 200 characters
        "Filter": {"IncludeCountries": ["IND"]},
        "MaxResults": 1,
        "IntendedUse": "Storage" if persist else "SingleUse",
    }
    centre = _city_centre(city) if city else None
    if centre:
        params["BiasPosition"] = [centre[1], centre[0]]  # Places v2 positions are [lng, lat]
    resp = _amazon_client().geocode(**params)
    items = resp.get("ResultItems") or []
    if not items or len(items[0].get("Position") or []) != 2:
        return None
    item = items[0]
    lng, lat = item["Position"]
    label = (item.get("Address") or {}).get("Label") or item.get("Title") or query
    return {"label": label, "lat": lat, "lng": lng, "source": "amazon-location"}


def _builtin_geocode(text, city=None):
    """Match a known locality name inside the text."""
    low = text.lower()
    cities = [city] if city in LOCALITIES else list(LOCALITIES)
    for c in cities:
        for name, (lat, lng) in LOCALITIES[c].items():
            if name.lower() in low or low in name.lower():
                return {"label": f"{name}, {c}", "lat": lat, "lng": lng, "source": "built-in"}
    return None


def geocode(text, city=None, persist=False):
    """Return {"label", "lat", "lng", "source"} or None.

    Pass persist=True when the result will be stored (see amazon_geocode).
    """
    text = (text or "").strip()
    if not text:
        return None
    if os.environ.get("USE_AMAZON_LOCATION") == "1":
        try:
            found = amazon_geocode(text, city, persist=persist)
            if found:
                return found
        except Exception as exc:  # no permission, throttled, offline: use the built-in table
            print({"geocode": "amazon-location failed, using built-in", "error": type(exc).__name__})
    return _builtin_geocode(text, city)
