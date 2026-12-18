"""Sample homes and needs for local runs and demos. All names are made up.

Every home's key is "demo-key-<receiverId>" so you can sign in to any dashboard locally.
"""
import time

from store import new_id

HOMES = [
    # receiverId, name, type, city, locality, address, about
    ("home_chamundi", "Chamundi Night Shelter", "night_shelter", "Mysuru", "Nazarbad",
     "Near the city bus stand, Nazarbad", "Beds for 60 men and 20 women through the winter."),
    ("home_nammane", "Nammane Children's Home", "orphanage", "Mysuru", "Kuvempunagar",
     "4th Cross, Kuvempunagar", "Home for 48 children aged 4 to 15."),
    ("home_hiriyara", "Hiriyara Ashraya", "old_age_home", "Mysuru", "Gokulam",
     "2nd Main, Gokulam 3rd Stage", "Care home for 35 elders."),
    ("home_spandana", "Spandana Seva Trust", "ngo", "Mysuru", "Bannimantap",
     "Bannimantap Extension", "Runs winter blanket rounds for people sleeping outside."),
    ("home_kr_shelter", "KR Market Shelter", "night_shelter", "Bengaluru", "KR Market",
     "Behind the flower market, KR Market", "Night shelter for 90 people, mostly daily-wage workers."),
    ("home_belaku", "Belaku Children's Home", "orphanage", "Bengaluru", "Jayanagar",
     "9th Block, Jayanagar", "Home for 60 girls aged 3 to 16."),
    ("home_sandhya", "Sandhya Elders' Home", "old_age_home", "Bengaluru", "Malleshwaram",
     "15th Cross, Malleshwaram", "Home for 40 elders, many bedridden."),
]

NEEDS = {
    "home_chamundi": [("jacket", "men", "L", 12, "high"), ("jacket", "men", "XL", 8, "high"),
                      ("blanket", "any", "Free", 30, "high"), ("sweater", "women", "M", 10, "medium"),
                      ("socks", "any", "Free", 40, "medium")],
    "home_nammane": [("sweater", "girls", "8-10y", 15, "high"), ("sweater", "boys", "8-10y", 12, "high"),
                     ("jacket", "boys", "11-14y", 10, "medium"), ("monkey_cap", "any", "Free", 25, "low")],
    "home_hiriyara": [("shawl", "any", "Free", 20, "high"), ("thermal", "women", "L", 12, "medium"),
                      ("blanket", "any", "Free", 15, "medium"), ("socks", "any", "Free", 30, "low")],
    "home_spandana": [("blanket", "any", "Free", 60, "high"), ("muffler", "any", "Free", 30, "medium")],
    "home_kr_shelter": [("jacket", "men", "L", 20, "high"), ("blanket", "any", "Free", 50, "high"),
                        ("thermal", "men", "M", 15, "medium")],
    "home_belaku": [("sweater", "girls", "5-7y", 18, "high"), ("sweater", "girls", "11-14y", 14, "medium"),
                    ("gloves", "any", "Free", 20, "low")],
    "home_sandhya": [("shawl", "any", "Free", 25, "high"), ("blanket", "any", "Free", 20, "high"),
                     ("sweater", "men", "L", 10, "medium")],
}


def load(store):
    import geo
    from app import hash_key

    t = int(time.time())
    for i, (rid, name, rtype, city, loc, addr, about) in enumerate(HOMES):
        lat, lng = geo.locality_point(city, loc)
        store.put_receiver({
            "receiverId": rid, "name": name, "type": rtype, "city": city, "locality": loc, "address": addr,
            "phone": "+91 90000 0000" + str(i), "about": about, "lat": lat, "lng": lng,
            "dropoffHours": {"days": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], "from": "10:00", "to": "18:00"},
            "verified": True, "createdAt": t - 86400 * 10, "keyHash": hash_key(f"demo-key-{rid}"),
        })
        for j, (cat, grp, size, qty, urg) in enumerate(NEEDS.get(rid, [])):
            store.put_need({
                "needId": new_id("need"), "receiverId": rid, "city": city, "category": cat, "group": grp,
                "size": size, "needed": qty, "remaining": qty, "pledged": 0, "received": 0, "urgency": urg,
                "note": "", "status": "open", "createdAt": t - 3600 * (i * 5 + j), "updatedAt": t,
            })
