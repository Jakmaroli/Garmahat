"""Match what a donor has against what homes still need.

A need matches a donor item when the category is the same and the group fits.
Score = 0.5 * size fit + 0.3 * nearness + 0.2 * urgency, all between 0 and 1.
"""
from catalog import ADULT_SIZES, FREE, FREE_SIZE_CATEGORIES, GROUP_SIZES, KID_SIZES, URGENCY
from geo import haversine_km

KID_GROUPS = {"boys", "girls", "toddler"}


def group_fits(need_group, item_group):
    if need_group == "any" or item_group == "any":
        return True
    if need_group == item_group:
        return True
    # Kids' clothes are mostly unisex at small sizes.
    return need_group == "toddler" and item_group in KID_GROUPS


def _scales(group):
    """Size ladders to measure "one size away" on. Group "any" has two separate ladders
    (adult letters and kids' age bands): XXL and 2-4y are not neighbours."""
    if group == "any":
        return [ADULT_SIZES, KID_SIZES]
    return [GROUP_SIZES.get(group, [])]


def size_fit(need, item):
    """1.0 exact, 0.6 one size away, 0 otherwise.

    Free-size categories (blanket, shawl, ...) always fit. For sized categories
    (jacket, sweater, hoodie, thermal) "Free" is not a size: it only matches "Free".
    """
    if need["category"] in FREE_SIZE_CATEGORIES:
        return 1.0
    if need["size"] == item["size"]:
        return 1.0
    if need["size"] == FREE or item["size"] == FREE:
        return 0.0
    for scale in _scales(need["group"]):
        if need["size"] in scale and item["size"] in scale:
            if abs(scale.index(need["size"]) - scale.index(item["size"])) == 1:
                return 0.6
    return 0.0


def match(needs, receivers, items, origin, radius_km=15.0, limit=10):
    """Return, for each donor item, the best open needs within radius_km of origin."""
    by_id = {r["receiverId"]: r for r in receivers}
    out = []
    for idx, item in enumerate(items):
        hits = []
        for need in needs:
            if need.get("remaining", 0) <= 0 or need.get("status") != "open":
                continue
            if need["category"] != item["category"] or not group_fits(need["group"], item["group"]):
                continue
            fit = size_fit(need, item)
            if fit == 0:
                continue
            home = by_id.get(need["receiverId"])
            if not home:
                continue
            dist = haversine_km(origin, (home["lat"], home["lng"]))
            if dist > radius_km:
                continue
            near = max(0.0, 1.0 - dist / radius_km)
            score = 0.5 * fit + 0.3 * near + 0.2 * URGENCY.get(need.get("urgency"), 0.3)
            hits.append({
                "need": need,
                "receiver": home,
                "distanceKm": round(dist, 1),
                "fit": "exact" if fit == 1.0 else "close",
                "score": round(score, 3),
                "suggestedQty": min(int(item["qty"]), int(need["remaining"])),
            })
        hits.sort(key=lambda h: (-h["score"], h["distanceKm"]))
        out.append({"itemIndex": idx, "item": item, "matches": hits[:limit]})
    return out
