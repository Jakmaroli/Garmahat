"""Tests for ai.py: the rules parser, validation of model output, Bedrock fallback, image requests.

No network: the Bedrock client is always a fake.
"""
import base64
import os
import sys

import pytest

SRC = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "src")
if SRC not in sys.path:
    sys.path.insert(0, SRC)

import ai  # noqa: E402
import catalog  # noqa: E402


def items(result):
    """Items as comparable tuples (category, group, size, qty)."""
    return [(i["category"], i["group"], i["size"], i["qty"]) for i in result["items"]]


def assert_valid(result, kind):
    assert result["source"] in ("bedrock", "rules")
    assert isinstance(result["notes"], list)
    for it in result["items"]:
        assert it["category"] in catalog.CATEGORIES
        assert it["group"] in catalog.GROUPS
        if it["category"] in catalog.FREE_SIZE_CATEGORIES:
            assert it["size"] == catalog.FREE
        else:
            assert it["size"] in catalog.GROUP_SIZES[it["group"]]
        assert 1 <= it["qty"] <= 500 and isinstance(it["qty"], int)
        if kind == "needs":
            assert it["urgency"] in ("high", "medium", "low")
        else:
            assert "urgency" not in it


@pytest.fixture(autouse=True)
def no_bedrock(monkeypatch):
    monkeypatch.delenv("BEDROCK_MODEL_ID", raising=False)
    monkeypatch.delenv("BEDROCK_ENABLED", raising=False)
    monkeypatch.setattr(ai, "_client", None)


# --------------------------------------------------------------------------- rules: needs

def test_needs_spec_example():
    r = ai.parse_needs("need 12 mens jackets size L, 15 sweaters for girls 8-10 years, "
                       "20 shawls urgently, 30 blankets")
    assert_valid(r, "needs")
    assert r["source"] == "rules"
    assert items(r) == [
        ("jacket", "men", "L", 12),
        ("sweater", "girls", "8-10y", 15),
        ("shawl", "any", "Free", 20),
        ("blanket", "any", "Free", 30),
    ]
    urg = [i["urgency"] for i in r["items"]]
    assert urg == ["medium", "medium", "high", "medium"]


def test_needs_urgency_before_first_item_covers_all():
    r = ai.parse_needs("Urgently need 12 jackets XL, 15 sweaters size M")
    assert [i["urgency"] for i in r["items"]] == ["high", "high"]
    assert items(r) == [("jacket", "any", "XL", 12), ("sweater", "any", "M", 15)]


def test_needs_all_urgent_at_end():
    r = ai.parse_needs("10 blankets, 5 shawls. all of these are urgent")
    assert [i["urgency"] for i in r["items"]] == ["high", "high"]


def test_needs_low_urgency():
    r = ai.parse_needs("20 mufflers, no rush")
    assert items(r) == [("muffler", "any", "Free", 20)]
    assert r["items"][0]["urgency"] == "low"


def test_needs_hindi_kannada_words_and_dozen():
    r = ai.parse_needs("a dozen kambal, 6 kambali, two dozen topi, 5 pairs of moze, 8 shaal")
    assert_valid(r, "needs")
    # 12 kambal + 6 kambali merge into one blanket need.
    assert items(r) == [
        ("blanket", "any", "Free", 18),
        ("monkey_cap", "any", "Free", 24),
        ("socks", "any", "Free", 5),
        ("shawl", "any", "Free", 8),
    ]


def test_needs_number_words_and_ladies_medium():
    r = ai.parse_needs("twenty five swetar for ladies size medium; eleven gents jackets large")
    assert items(r) == [("sweater", "women", "M", 25), ("jacket", "men", "L", 11)]


def test_needs_boys_and_girls_together_become_any_kid():
    r = ai.parse_needs("need 12 boys and girls sweaters age 11")
    assert items(r) == [("sweater", "any", "11-14y", 12)]


def test_needs_skips_items_outside_catalogue_with_note():
    r = ai.parse_needs("10 saris, 4 jackets size M")
    assert items(r) == [("jacket", "any", "M", 4)]
    assert any("saris" in n for n in r["notes"])


def test_needs_qty_clamped_to_500_with_note():
    r = ai.parse_needs("600 blankets")
    assert items(r) == [("blanket", "any", "Free", 500)]
    assert any("500" in n for n in r["notes"])


def test_needs_missing_size_is_guessed_with_note():
    r = ai.parse_needs("30 jackets")
    assert items(r) == [("jacket", "any", "M", 30)]
    assert any("No size" in n for n in r["notes"])


def test_needs_chest_size_and_two_items_in_one_segment():
    r = ai.parse_needs("12 hoodies 15 sweaters size 42")
    assert items(r)[1] == ("sweater", "any", "XL", 15)
    assert items(r)[0][:2] == ("hoodie", "any")


def test_needs_toddler_months_and_x_quantity():
    r = ai.parse_needs("thermals for toddlers 18 months x 6")
    assert items(r) == [("thermal", "toddler", "1-2y", 6)]


def test_needs_free_size_ignores_size_given():
    r = ai.parse_needs("15 shawls size XL for women")
    assert items(r) == [("shawl", "women", "Free", 15)]


def test_needs_adjective_category_word_uses_garment():
    r = ai.parse_needs("4 thermal socks, 3 woolen gloves for kids")
    assert items(r) == [("socks", "any", "Free", 4), ("gloves", "any", "Free", 3)]


def test_needs_nothing_recognised():
    r = ai.parse_needs("hello there, how are you")
    assert r["items"] == []
    assert r["notes"]


def test_needs_empty_text():
    r = ai.parse_needs("   ")
    assert r["items"] == [] and r["source"] == "rules"


def test_needs_age_outside_band_goes_to_nearest_with_note():
    r = ai.parse_needs("10 sweaters for boys aged 4-6")
    assert items(r)[0][:2] == ("sweater", "boys")
    assert items(r)[0][2] in catalog.KID_SIZES
    assert any("nearest band" in n for n in r["notes"])


def test_needs_kid_bare_range_and_years_old():
    r = ai.parse_needs("15 girls sweaters 8-10, 6 year old boys jackets x 4")
    assert items(r) == [("sweater", "girls", "8-10y", 15), ("jacket", "boys", "5-7y", 4)]


# --------------------------------------------------------------------------- rules: donations

def test_donation_spec_example():
    r = ai.parse_donation(text="I have 3 jackets (L), 2 kids sweaters age 6, one blanket")
    assert_valid(r, "donation")
    assert items(r) == [
        ("jacket", "any", "L", 3),
        ("sweater", "any", "5-7y", 2),
        ("blanket", "any", "Free", 1),
    ]


def test_donation_a_and_an_mean_one():
    r = ai.parse_donation(text="a hoodie size S and an old shawl")
    assert items(r) == [("hoodie", "any", "S", 1), ("shawl", "any", "Free", 1)]


def test_donation_xxl_and_plurals_newlines():
    r = ai.parse_donation(text="2 XXL coats\n4 sweatshirts M\n3 scarves")
    assert items(r) == [("jacket", "any", "XXL", 2), ("hoodie", "any", "M", 4),
                        ("muffler", "any", "Free", 3)]


def test_donation_photo_without_ai_asks_for_words():
    img = base64.b64encode(b"\xff\xd8\xff fakejpeg").decode()
    r = ai.parse_donation(image_b64=img)
    assert r["items"] == [] and r["source"] == "rules"
    assert any("Describe" in n for n in r["notes"])


def test_donation_kid_sizes_from_letter_size_are_guessed():
    r = ai.parse_donation(text="5 kids jackets size L")
    assert items(r) == [("jacket", "any", "8-10y", 5)]
    assert any("age" in n for n in r["notes"])


# --------------------------------------------------------------------------- Bedrock (mocked)

class FakeClient:
    def __init__(self, response=None, exc=None):
        self.response = response
        self.exc = exc
        self.calls = []

    def converse(self, **kwargs):
        self.calls.append(kwargs)
        if self.exc:
            raise self.exc
        return self.response


def tool_response(payload):
    return {
        "output": {"message": {"role": "assistant", "content": [
            {"text": "Recording."},
            {"toolUse": {"toolUseId": "t1", "name": "record_items", "input": payload}},
        ]}},
        "stopReason": "tool_use",
    }


@pytest.fixture
def bedrock(monkeypatch):
    monkeypatch.setenv("BEDROCK_MODEL_ID", ai.DEFAULT_MODEL_ID)

    def install(client):
        monkeypatch.setattr(ai, "_get_client", lambda: client)
        return client

    return install


def test_bedrock_output_is_validated_and_clamped(bedrock):
    client = bedrock(FakeClient(tool_response({
        "items": [
            {"category": "jacket", "group": "men", "size": "L", "qty": 12, "urgency": "high"},
            {"category": "Shawl", "group": "women", "size": "XL", "qty": "20"},      # -> Free, medium
            {"category": "saree", "group": "women", "size": "Free", "qty": 3},       # dropped
            {"category": "blanket", "group": "any", "size": "Free", "qty": 9000},    # -> 500
            {"category": "sweater", "group": "men", "size": "8-10y", "qty": 5},      # kid size -> any
            {"category": "hoodie", "group": "girls", "size": "M", "qty": 2},         # adult size -> age band
            {"category": "gloves", "group": "aliens", "size": "Free", "qty": 4},     # unknown group -> any
            {"category": "socks", "group": "any", "size": "Free", "qty": 0},         # dropped
            {"category": "muffler", "group": "any", "size": "Free", "qty": True},    # dropped
            "not a dict",                                                            # dropped
        ],
        "notes": ["Skipped the saree.", 42],
    })))
    r = ai.parse_needs("whatever the home wrote")
    assert r["source"] == "bedrock"
    assert_valid(r, "needs")
    assert items(r) == [
        ("jacket", "men", "L", 12),
        ("shawl", "women", "Free", 20),
        ("blanket", "any", "Free", 500),
        ("sweater", "any", "8-10y", 5),
        ("hoodie", "girls", "8-10y", 2),
        ("gloves", "any", "Free", 4),
    ]
    assert r["items"][0]["urgency"] == "high" and r["items"][1]["urgency"] == "medium"
    assert "Skipped the saree." in r["notes"]
    assert any("saree" in n for n in r["notes"])
    assert any("500" in n for n in r["notes"])
    # The request forces the record_items tool with catalogue enums.
    req = client.calls[0]
    assert req["modelId"] == ai.DEFAULT_MODEL_ID
    assert req["toolConfig"]["toolChoice"] == {"tool": {"name": "record_items"}}
    spec = req["toolConfig"]["tools"][0]["toolSpec"]
    props = spec["inputSchema"]["json"]["properties"]["items"]["items"]["properties"]
    assert props["category"]["enum"] == catalog.CATEGORIES
    assert "urgency" in props
    assert "whatever the home wrote" in req["messages"][0]["content"][0]["text"]


def test_bedrock_exception_falls_back_to_rules(bedrock):
    bedrock(FakeClient(exc=RuntimeError("ReadTimeoutError")))
    r = ai.parse_needs("20 shawls urgently")
    assert r["source"] == "rules"
    assert r["notes"][0] == ai.FALLBACK_NOTE
    assert items(r) == [("shawl", "any", "Free", 20)]


def test_bedrock_without_tool_call_falls_back(bedrock):
    bedrock(FakeClient({"output": {"message": {"role": "assistant",
                                               "content": [{"text": "Sure!"}]}}}))
    r = ai.parse_donation(text="2 blankets")
    assert r["source"] == "rules" and ai.FALLBACK_NOTE in r["notes"]
    assert items(r) == [("blanket", "any", "Free", 2)]


def test_bedrock_disabled_flag_uses_rules(bedrock, monkeypatch):
    client = bedrock(FakeClient(exc=AssertionError("must not be called")))
    monkeypatch.setenv("BEDROCK_ENABLED", "0")
    r = ai.parse_needs("2 blankets")
    assert r["source"] == "rules" and client.calls == []
    assert ai.FALLBACK_NOTE not in r["notes"]


def test_image_builds_converse_request_with_bytes(bedrock):
    raw = b"\x89PNG\r\n\x1a\nfake-png-bytes"
    client = bedrock(FakeClient(tool_response({
        "items": [{"category": "sweater", "group": "any", "size": "M", "qty": 3}],
    })))
    r = ai.parse_donation(text="woollens from my cupboard",
                          image_b64="data:image/png;base64," + base64.b64encode(raw).decode(),
                          media_type="image/png")
    assert r["source"] == "bedrock"
    assert_valid(r, "donation")
    assert items(r) == [("sweater", "any", "M", 3)]
    req = client.calls[0]
    content = req["messages"][0]["content"]
    assert content[0] == {"image": {"format": "png", "source": {"bytes": raw}}}
    assert "woollens from my cupboard" in content[1]["text"]
    spec = req["toolConfig"]["tools"][0]["toolSpec"]
    props = spec["inputSchema"]["json"]["properties"]["items"]["items"]["properties"]
    assert "urgency" not in props


def test_image_only_fallback_on_error_returns_no_items(bedrock):
    bedrock(FakeClient(exc=TimeoutError()))
    img = base64.b64encode(b"\xff\xd8\xffjpeg").decode()
    r = ai.parse_donation(image_b64=img, media_type="image/jpeg")
    assert r["items"] == [] and r["source"] == "rules"
    assert r["notes"][0] == ai.FALLBACK_NOTE


def test_bad_base64_photo_with_text_still_reads_text(bedrock):
    client = bedrock(FakeClient(tool_response({
        "items": [{"category": "blanket", "group": "any", "size": "Free", "qty": 2}],
    })))
    r = ai.parse_donation(text="2 blankets", image_b64="%%%not-base64%%%")
    assert items(r) == [("blanket", "any", "Free", 2)]
    assert any("photo" in n for n in r["notes"])
    assert all("image" not in block for block in client.calls[0]["messages"][0]["content"])


def test_get_client_uses_short_timeouts(monkeypatch):
    monkeypatch.setattr(ai, "_client", None)
    monkeypatch.setenv("BEDROCK_REGION", "ap-south-1")
    c = ai._get_client()
    assert c.meta.region_name == "ap-south-1"
    assert c.meta.config.read_timeout <= 15
    assert c.meta.config.connect_timeout <= 5


def test_needs_thousand_separator_is_one_number():
    r = ai.parse_needs("1,000 blankets, 5 jackets L")
    assert items(r) == [("blanket", "any", "Free", 500), ("jacket", "any", "L", 5)]
