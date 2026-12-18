"""Fixed lists the app uses: receiver types, item categories, groups and sizes."""

RECEIVER_TYPES = ["night_shelter", "orphanage", "old_age_home", "ngo"]

CATEGORIES = [
    "jacket", "sweater", "hoodie", "thermal", "blanket", "shawl",
    "monkey_cap", "gloves", "socks", "muffler",
]

# Items where size does not matter; they are always "Free size".
FREE_SIZE_CATEGORIES = {"blanket", "shawl", "monkey_cap", "gloves", "socks", "muffler"}

GROUPS = ["men", "women", "boys", "girls", "toddler", "any"]

ADULT_SIZES = ["S", "M", "L", "XL", "XXL"]
KID_SIZES = ["2-4y", "5-7y", "8-10y", "11-14y"]
FREE = "Free"

GROUP_SIZES = {
    "men": ADULT_SIZES,
    "women": ADULT_SIZES,
    "boys": KID_SIZES,
    "girls": KID_SIZES,
    "toddler": ["1-2y", "2-4y"],
    "any": ADULT_SIZES + KID_SIZES,
}

URGENCY = {"high": 1.0, "medium": 0.6, "low": 0.3}
CONDITIONS = ["new", "gently_used"]
