"""Sample homes, needs and pledges for local runs and demos.

Set in Mysuru and Bengaluru in December. Every name, address, phone number and NGO Darpan ID
here is made up; each home name was checked against a web search so it doesn't match a real
home or NGO in that city.

Every home's key is "demo-key-<receiverId>" so you can sign in to any dashboard locally.

Demo hooks:
- home_chamundi has exactly 3 men's L jackets still needed (the "race for the last 3").
- home_chamundi has an open pledge with code WM-2412 the shelter can enter at handover.
"""
import hashlib
import math
import time
from datetime import datetime, timedelta, timezone

from store import new_id, pledge_code

IST = timezone(timedelta(hours=5, minutes=30))
ALL_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MON_SAT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
DEMO_CODE = "WM-2412"

# receiverId, name, type, city, locality, address, about, (days, from, to), verified, darpanId
HOMES = [
    # ---------------------------------------------------------------- Mysuru
    ("home_chamundi", "Chamundi Night Shelter", "night_shelter", "Mysuru", "Nazarbad",
     "Behind the city bus stand, Nazarbad Main Road",
     "Beds for 60 men and 20 women through the winter, most of them daily-wage workers.",
     (ALL_DAYS, "16:00", "21:00"), True, None),
    ("home_nammane", "Kaagada Doni Children's Home", "orphanage", "Mysuru", "Kuvempunagar",
     "4th Cross, near the water tank, Kuvempunagar",
     "Home for 48 boys and girls aged 4 to 15 who study at the government school nearby.",
     (MON_SAT, "10:00", "17:00"), True, None),
    ("home_hiriyara", "Hiriyara Angala", "old_age_home", "Mysuru", "Gokulam",
     "2nd Main, Gokulam 3rd Stage",
     "Care home for 35 elders, 22 women and 13 men, several of whom cannot walk on their own.",
     (MON_SAT, "10:00", "16:00"), True, "KA/2019/0246813"),
    ("home_spandana", "Hodike Seva Trust", "ngo", "Mysuru", "Bannimantap",
     "Opposite the bus depot, Bannimantap Extension",
     "Volunteers who take blankets on night rounds to about 200 people sleeping near the station and markets.",
     (ALL_DAYS, "17:00", "20:00"), True, None),
    ("home_neralu", "Neralu Elders' Home", "old_age_home", "Mysuru", "Saraswathipuram",
     "8th Main, Saraswathipuram",
     "Home for 28 elders, most of them widows with no family to look after them.",
     (["Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], "10:00", "16:00"), True, None),
    ("home_mungaaru", "Mungaaru Boys' Home", "orphanage", "Mysuru", "Vijayanagar",
     "Ring Road service lane, Vijayanagar 2nd Stage",
     "Home for 36 boys aged 6 to 14 who come back from school by 4 pm.",
     (MON_SAT, "15:00", "19:00"), True, "KA/2017/0112958"),
    ("home_mallige", "Mallige Night Shelter", "night_shelter", "Mysuru", "Hebbal",
     "Near the industrial area gate, Hebbal",
     "Shelter for 40 men and 15 women, open from 7 pm to 7 am through the cold months.",
     (ALL_DAYS, "17:00", "21:00"), True, None),
    ("home_bechcha", "Bechcha Kai Foundation", "ngo", "Mysuru", "Chamundipuram",
     "1st Cross, Chamundipuram",
     "Students and retired teachers who give mufflers and blankets to about 60 families living on pavements.",
     (["Sat", "Sun"], "09:00", "13:00"), False, None),
    # ---------------------------------------------------------------- Bengaluru
    ("home_kr_shelter", "Hoovina Angadi Night Shelter", "night_shelter", "Bengaluru", "KR Market",
     "Behind the flower market, KR Market",
     "Night shelter for 90 people, mostly porters and flower market workers.",
     (ALL_DAYS, "17:00", "22:00"), True, None),
    ("home_belaku", "Kiranvalli Children's Home", "orphanage", "Bengaluru", "Jayanagar",
     "9th Block, Jayanagar",
     "Home for 60 girls aged 3 to 16.",
     (MON_SAT, "10:00", "17:00"), True, "KA/2021/0290376"),
    ("home_sandhya", "Sanjemane Elders' Home", "old_age_home", "Bengaluru", "Malleshwaram",
     "15th Cross, Malleshwaram",
     "Home for 40 elders, about half of them bedridden.",
     (MON_SAT, "10:00", "16:00"), True, None),
    ("home_tangali", "Tangali Night Shelter", "night_shelter", "Bengaluru", "Shivajinagar",
     "Lane behind the bus station, Shivajinagar",
     "Shelter for 45 women and their young children.",
     (ALL_DAYS, "16:00", "20:00"), False, None),
    ("home_kambali", "Kambali Collective", "ngo", "Bengaluru", "Koramangala",
     "5th Block community hall, Koramangala",
     "Volunteers who run street blanket drives across south Bengaluru on winter nights, reaching about 400 people.",
     (ALL_DAYS, "18:00", "21:00"), True, None),
    ("home_akkareya", "Akkareya Boys' Home", "orphanage", "Bengaluru", "Yeshwanthpur",
     "Near the railway colony, Yeshwanthpur",
     "Home for 42 boys aged 5 to 16.",
     (MON_SAT, "15:00", "19:00"), True, None),
    ("home_hasirumane", "Hasirumane Elders' Home", "old_age_home", "Bengaluru", "Whitefield",
     "Off Varthur Road, Whitefield",
     "Home for 32 elders, many of them retired factory workers.",
     (["Mon", "Tue", "Wed", "Thu", "Fri"], "11:00", "17:00"), True, None),
    ("home_raatri", "Raatri Rounds Collective", "ngo", "Bengaluru", "BTM Layout",
     "2nd Stage, BTM Layout",
     "Students and young professionals who hand out blankets at bus stops and under flyovers on weekend nights.",
     (["Fri", "Sat", "Sun"], "17:00", "21:00"), True, None),
]

# receiverId -> [(category, group, size, qty, urgency, note)]
NEEDS = {
    "home_chamundi": [
        ("jacket", "men", "L", 12, "high", ""),
        ("jacket", "men", "XL", 8, "high", ""),
        ("blanket", "any", "Free", 40, "high", "For the new night shelter wing"),
        ("jacket", "women", "M", 10, "medium", ""),
        ("socks", "any", "Free", 40, "medium", ""),
    ],
    "home_nammane": [
        ("sweater", "girls", "8-10y", 15, "high", ""),
        ("sweater", "boys", "8-10y", 12, "high", ""),
        ("jacket", "boys", "11-14y", 10, "medium", ""),
        ("monkey_cap", "boys", "Free", 14, "medium", ""),
        ("socks", "girls", "Free", 18, "low", "Children's sizes, for school"),
    ],
    "home_hiriyara": [
        ("shawl", "any", "Free", 20, "high", "Elders feel the cold at night, wool preferred"),
        ("thermal", "women", "L", 12, "medium", ""),
        ("thermal", "men", "L", 8, "medium", ""),
        ("blanket", "any", "Free", 15, "medium", ""),
        ("socks", "any", "Free", 30, "low", ""),
    ],
    "home_spandana": [
        ("blanket", "any", "Free", 120, "high", "We hand these out on night rounds after 10 pm"),
        ("muffler", "any", "Free", 80, "medium", ""),
        ("monkey_cap", "any", "Free", 60, "medium", ""),
    ],
    "home_neralu": [
        ("shawl", "any", "Free", 18, "high", ""),
        ("sweater", "women", "L", 10, "high", ""),
        ("sweater", "women", "XL", 6, "medium", ""),
        ("blanket", "any", "Free", 12, "medium", ""),
    ],
    "home_mungaaru": [
        ("hoodie", "boys", "11-14y", 14, "high", ""),
        ("sweater", "boys", "5-7y", 8, "medium", ""),
        ("monkey_cap", "boys", "Free", 36, "medium", "One for every boy"),
        ("socks", "boys", "Free", 36, "low", ""),
        ("gloves", "boys", "Free", 20, "low", ""),
    ],
    "home_mallige": [
        ("jacket", "men", "M", 10, "high", ""),
        ("jacket", "women", "L", 8, "high", ""),
        ("blanket", "any", "Free", 30, "high", ""),
        ("thermal", "men", "L", 10, "medium", ""),
    ],
    "home_bechcha": [
        ("blanket", "any", "Free", 50, "high", ""),
        ("muffler", "any", "Free", 40, "medium", ""),
        ("sweater", "toddler", "2-4y", 15, "medium", "For small children in the families we visit"),
    ],
    "home_kr_shelter": [
        ("jacket", "men", "L", 20, "high", ""),
        ("jacket", "men", "XL", 12, "high", ""),
        ("blanket", "any", "Free", 60, "high", ""),
        ("thermal", "men", "M", 15, "medium", ""),
        ("jacket", "women", "M", 8, "medium", "For the new women's room"),
    ],
    "home_belaku": [
        ("sweater", "girls", "5-7y", 18, "high", ""),
        ("jacket", "girls", "8-10y", 12, "high", ""),
        ("sweater", "girls", "11-14y", 14, "medium", ""),
        ("monkey_cap", "girls", "Free", 30, "low", ""),
        ("socks", "girls", "Free", 60, "low", "One pair for every girl"),
    ],
    "home_sandhya": [
        ("shawl", "any", "Free", 25, "high", "Elders feel the cold at night, wool preferred"),
        ("blanket", "any", "Free", 20, "high", ""),
        ("sweater", "men", "L", 10, "medium", ""),
        ("thermal", "women", "M", 12, "medium", ""),
        ("socks", "any", "Free", 40, "low", ""),
    ],
    "home_tangali": [
        ("jacket", "women", "M", 12, "high", ""),
        ("jacket", "women", "L", 10, "high", ""),
        ("blanket", "any", "Free", 35, "high", ""),
        ("sweater", "toddler", "2-4y", 10, "medium", ""),
    ],
    "home_kambali": [
        ("blanket", "any", "Free", 200, "high", "For the night drives under the flyovers"),
        ("muffler", "any", "Free", 150, "medium", ""),
        ("monkey_cap", "any", "Free", 100, "medium", ""),
        ("gloves", "any", "Free", 80, "low", ""),
    ],
    "home_akkareya": [
        ("jacket", "boys", "11-14y", 15, "high", ""),
        ("sweater", "boys", "8-10y", 12, "high", ""),
        ("hoodie", "boys", "5-7y", 8, "medium", ""),
        ("socks", "boys", "Free", 42, "low", ""),
    ],
    "home_hasirumane": [
        ("shawl", "any", "Free", 15, "high", ""),
        ("thermal", "men", "XL", 8, "medium", ""),
        ("thermal", "women", "L", 10, "medium", ""),
        ("blanket", "any", "Free", 16, "medium", ""),
    ],
    "home_raatri": [
        ("blanket", "any", "Free", 120, "high", ""),
        ("muffler", "any", "Free", 90, "medium", ""),
        ("jacket", "men", "L", 20, "medium", "For watchmen and drivers who sleep in the open"),
    ],
}

# (receiverId, category, group, size, qty, condition, donorName, phone suffix, when, day offset, hour, code)
# when: "past" pledges are delivered (settled as received); "next" pledges stay open.
PLEDGES = [
    ("home_chamundi", "jacket", "men", "L", 4, "gently_used", "Ananya R", "01", "past", 1, 17, None),
    ("home_chamundi", "jacket", "men", "L", 3, "gently_used", "Rahul M", "02", "next", 0, 18, DEMO_CODE),
    ("home_chamundi", "jacket", "men", "L", 2, "new", "Farah S", "03", "next", 1, 17, None),
    ("home_chamundi", "blanket", "any", "Free", 10, "new", "Deepak K", "04", "past", 2, 19, None),
    ("home_hiriyara", "shawl", "any", "Free", 6, "gently_used", "Lakshmi N", "05", "next", 2, 11, None),
    ("home_nammane", "sweater", "girls", "8-10y", 5, "gently_used", "Priya S", "06", "next", 1, 15, None),
    ("home_kr_shelter", "blanket", "any", "Free", 15, "new", "Arjun V", "07", "past", 1, 19, None),
    ("home_belaku", "sweater", "girls", "5-7y", 6, "gently_used", "Meera J", "08", "next", 2, 12, None),
    ("home_kambali", "blanket", "any", "Free", 25, "new", "Sneha P", "09", "next", 1, 19, None),
    ("home_sandhya", "shawl", "any", "Free", 8, "gently_used", "Karthik B", "10", "past", 1, 11, None),
]


def _offset_point(rid, lat, lng):
    """Move a home up to ~400 m from its locality centre, the same way every run."""
    h = hashlib.sha256(rid.encode()).digest()
    bearing = h[0] / 255 * 2 * math.pi
    dist_m = 120 + h[1] / 255 * 280
    dlat = dist_m * math.cos(bearing) / 111320
    dlng = dist_m * math.sin(bearing) / (111320 * math.cos(math.radians(lat)))
    return round(lat + dlat, 6), round(lng + dlng, 6)


def _slot(hours, when, day_offset, hour, now):
    """A one-hour drop-off slot inside the home's hours, in Asia/Kolkata.

    "next": on or after today + day_offset, starting after now.
    "past": on or before today - day_offset, ending before now.
    """
    days, start, end = hours["days"], int(hours["from"][:2]), int(hours["to"][:2])
    h = min(max(hour, start), end - 1)
    today = now.date()
    step = 1 if when == "next" else -1
    d = today + timedelta(days=day_offset * step)
    for _ in range(14):
        s = datetime(d.year, d.month, d.day, h, 0, tzinfo=IST)
        ok = (s > now + timedelta(minutes=15)) if when == "next" else (s + timedelta(hours=1) < now)
        if ALL_DAYS[d.weekday()] in days and ok:
            return int(s.timestamp()), int(s.timestamp()) + 3600
        d += timedelta(days=step)
    raise RuntimeError("no slot found")


def load(store):
    import geo
    from app import hash_key

    t = int(time.time())
    now = datetime.fromtimestamp(t, IST)
    homes = {}
    for i, (rid, name, rtype, city, loc, addr, about, (days, start, end), verified, darpan) in enumerate(HOMES):
        lat, lng = _offset_point(rid, *geo.locality_point(city, loc))
        r = {
            "receiverId": rid, "name": name, "type": rtype, "city": city, "locality": loc, "address": addr,
            "phone": f"+91 90000 000{i + 1:02d}", "about": about, "lat": lat, "lng": lng,
            "dropoffHours": {"days": list(days), "from": start, "to": end},
            "verified": verified, "createdAt": t - 86400 * (3 if not verified else 12 + (i * 7) % 40),
            "keyHash": hash_key(f"demo-key-{rid}"),
        }
        if darpan:
            r["darpanId"] = darpan
        store.put_receiver(r)
        homes[rid] = r
        for j, (cat, grp, size, qty, urg, note) in enumerate(NEEDS.get(rid, [])):
            store.put_need({
                "needId": new_id("need"), "receiverId": rid, "city": city, "category": cat, "group": grp,
                "size": size, "needed": qty, "remaining": qty, "pledged": 0, "received": 0, "urgency": urg,
                "note": note, "status": "open", "createdAt": t - 3600 * (i * 5 + j + 2), "updatedAt": t,
            })

    used = {DEMO_CODE}
    for k, (rid, cat, grp, size, qty, cond, donor, ph, when, day, hour, code) in enumerate(PLEDGES):
        home = homes[rid]
        need = next(n for n in store.list_needs(receiver_id=rid)
                    if (n["category"], n["group"], n["size"]) == (cat, grp, size))
        if not code:
            code = pledge_code()
            while code in used:
                code = pledge_code()
            used.add(code)
        slot_start, slot_end = _slot(home["dropoffHours"], when, day, hour, now)
        created = min(slot_start - 3600 * 20, t - 3600 * (k + 1))
        p = {
            "pledgeId": new_id("pl"), "code": code, "receiverId": rid, "needId": need["needId"],
            "homeName": home["name"], "category": cat, "group": grp, "size": size,
            "qty": qty, "condition": cond, "donorName": donor, "donorPhone": f"+91 98450 000{ph}",
            "handover": "dropoff", "pickupAddress": None, "slotStart": slot_start, "slotEnd": slot_end,
            "status": "pledged", "createdAt": created,
        }
        store.create_pledge(p)
        if when == "past":
            store.settle_pledge(rid, p["pledgeId"], "received")
