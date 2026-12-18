"""Locations: a small built-in table of localities, plus Amazon Location Service when deployed.

Locally (no LOCATION_INDEX env var) we geocode from LOCALITIES, which hold approximate
centre points. On AWS, set LOCATION_INDEX to an Amazon Location place index and free-text
addresses are geocoded with SearchPlaceIndexForText, limited to India.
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


def geocode(text, city=None):
    """Return {"label", "lat", "lng", "source"} or None."""
    text = (text or "").strip()
    if not text:
        return None
    index = os.environ.get("LOCATION_INDEX")
    if index:
        import boto3  # only needed on AWS

        client = boto3.client("location")
        query = f"{text}, {city}" if city and city.lower() not in text.lower() else text
        resp = client.search_place_index_for_text(
            IndexName=index, Text=query, FilterCountries=["IND"], MaxResults=1
        )
        results = resp.get("Results") or []
        if not results:
            return None
        place = results[0]["Place"]
        lng, lat = place["Geometry"]["Point"]
        return {"label": place.get("Label", query), "lat": lat, "lng": lng, "source": "amazon-location"}
    # Local fallback: match a known locality name inside the text.
    low = text.lower()
    cities = [city] if city in LOCALITIES else list(LOCALITIES)
    for c in cities:
        for name, (lat, lng) in LOCALITIES[c].items():
            if name.lower() in low or low in name.lower():
                return {"label": f"{name}, {c}", "lat": lat, "lng": lng, "source": "built-in"}
    return None
