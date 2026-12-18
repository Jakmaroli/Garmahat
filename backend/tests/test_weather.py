"""Tonight's forecast low: parsing, staleness, and what the API shows.

The design rule is that only real forecast numbers are shown, so most of these tests are
about the cases where nothing should be shown at all.
"""
import json
import time
from datetime import datetime

import pytest

import weather
from conftest import make_receiver

IST = weather.IST


def _hours(start_iso, temps):
    """An Open-Meteo style payload: hourly times from start_iso, one temperature each."""
    start = datetime.fromisoformat(start_iso)
    times = [(start.replace(hour=(start.hour + i) % 24,
                            day=start.day + (start.hour + i) // 24).isoformat(timespec="minutes"))
             for i in range(len(temps))]
    return json.dumps({"hourly": {"time": times, "temperature_2m": temps}})


def _opener(payload, seen=None):
    def open_it(url, timeout):
        if seen is not None:
            seen.append(url)
        return payload
    return open_it


# ------------------------------------------------------------------ the night window


def test_window_runs_to_nine_tomorrow():
    start, end = weather._night_window(datetime(2026, 12, 18, 18, 0, tzinfo=IST))
    assert (end.day, end.hour) == (19, 9)


def test_before_nine_the_window_ends_this_morning():
    start, end = weather._night_window(datetime(2026, 12, 19, 3, 0, tzinfo=IST))
    assert (end.day, end.hour) == (19, 9)


# ------------------------------------------------------------------ fetching


def test_lowest_temperature_in_the_window_wins():
    payload = _hours("2026-12-18T18:00", [20.0, 18.4, 16.1, 14.2, 15.0])
    got = weather.fetch_city_low(12.3, 76.6, now=datetime(2026, 12, 18, 18, 0, tzinfo=IST),
                                opener=_opener(payload))
    assert got["lowC"] == 14.2 and got["source"] == "open-meteo"
    assert got["atIso"].startswith("2026-12-18T21:00")


def test_temperatures_outside_tonight_are_ignored():
    # a cold afternoon tomorrow must not be reported as tonight's low
    payload = json.dumps({"hourly": {
        "time": ["2026-12-18T18:00", "2026-12-19T15:00"],
        "temperature_2m": [19.0, 2.0],
    }})
    got = weather.fetch_city_low(12.3, 76.6, now=datetime(2026, 12, 18, 18, 0, tzinfo=IST),
                                opener=_opener(payload))
    assert got["lowC"] == 19.0


def test_gaps_in_the_series_are_skipped():
    payload = _hours("2026-12-18T20:00", [None, 13.5, None])
    got = weather.fetch_city_low(12.3, 76.6, now=datetime(2026, 12, 18, 20, 0, tzinfo=IST),
                                opener=_opener(payload))
    assert got["lowC"] == 13.5


def test_no_forecast_for_tonight_returns_none():
    payload = json.dumps({"hourly": {"time": [], "temperature_2m": []}})
    assert weather.fetch_city_low(12.3, 76.6, now=datetime(2026, 12, 18, 20, 0, tzinfo=IST),
                                 opener=_opener(payload)) is None


def test_network_and_parse_errors_reach_the_caller():
    def boom(url, timeout):
        raise OSError("no route to host")

    with pytest.raises(OSError):
        weather.fetch_city_low(12.3, 76.6, opener=boom)
    with pytest.raises(ValueError):
        weather.fetch_city_low(12.3, 76.6, opener=_opener("not json"))


def test_request_asks_for_india_hours_at_the_city():
    seen = []
    weather.fetch_city_low(12.2958, 76.6394, now=datetime(2026, 12, 18, 20, 0, tzinfo=IST),
                           opener=_opener(_hours("2026-12-18T20:00", [15.0]), seen))
    url = seen[0]
    assert url.startswith(weather.ENDPOINT + "?")
    assert "latitude=12.2958" in url and "longitude=76.6394" in url
    assert "hourly=temperature_2m" in url and "Asia%2FKolkata" in url


# ------------------------------------------------------------------ what the app is shown


def test_fresh_records_are_shown_with_the_threshold():
    now = int(time.time())
    out = weather.public_view([
        {"city": "Mysuru", "lowC": 15.2, "fetchedAt": now, "atIso": "2026-12-19T05:00+05:30"},
        {"city": "Bengaluru", "lowC": 17.4, "fetchedAt": now, "atIso": "2026-12-19T05:00+05:30"},
    ], now_ts=now)
    assert out["coldAtOrBelowC"] == weather.COLD_AT_OR_BELOW_C
    assert out["cities"]["Mysuru"]["isCold"] is True
    assert out["cities"]["Bengaluru"]["isCold"] is False


def test_stale_records_are_dropped():
    now = int(time.time())
    old = now - weather.MAX_AGE_SECONDS - 1
    out = weather.public_view([{"city": "Mysuru", "lowC": 15.2, "fetchedAt": old}], now_ts=now)
    assert out["cities"] == {}


def test_incomplete_records_are_dropped():
    now = int(time.time())
    out = weather.public_view([
        {"city": "Mysuru", "fetchedAt": now},                 # no temperature
        {"lowC": 12.0, "fetchedAt": now},                     # no city
        {"city": "Hubballi", "lowC": 11.0},                   # no timestamp
    ], now_ts=now)
    assert out["cities"] == {}


def test_nothing_stored_shows_nothing():
    assert weather.public_view([])["cities"] == {}
    assert weather.public_view(None)["cities"] == {}


def test_threshold_comes_from_the_environment(monkeypatch):
    monkeypatch.setenv("COLD_AT_OR_BELOW_C", "12")
    now = int(time.time())
    out = weather.public_view([{"city": "Mysuru", "lowC": 15.2, "fetchedAt": now}], now_ts=now)
    assert out["coldAtOrBelowC"] == 12.0 and out["cities"]["Mysuru"]["isCold"] is False
    monkeypatch.setenv("COLD_AT_OR_BELOW_C", "not a number")
    assert weather.cold_threshold() == weather.COLD_AT_OR_BELOW_C


# ------------------------------------------------------------------ storage and the API


def test_store_keeps_one_record_per_city(store):
    store.put_weather({"city": "Mysuru", "lowC": 15.2, "fetchedAt": 1, "atIso": "a"})
    store.put_weather({"city": "Bengaluru", "lowC": 17.0, "fetchedAt": 1, "atIso": "a"})
    store.put_weather({"city": "Mysuru", "lowC": 14.0, "fetchedAt": 2, "atIso": "b"})
    by_city = {w["city"]: w for w in store.list_weather()}
    assert len(by_city) == 2 and float(by_city["Mysuru"]["lowC"]) == 14.0


def test_store_starts_empty(store):
    assert store.list_weather() == []


def test_weather_records_are_not_homes_or_needs(store):
    """The forecast lives in the same table, so it must not leak into other listings."""
    store.put_receiver(make_receiver("home_a"))
    store.put_weather({"city": "Mysuru", "lowC": 15.2, "fetchedAt": 1})
    assert [r["receiverId"] for r in store.list_receivers()] == ["home_a"]
    assert store.list_needs() == []


def test_stats_reports_tonight(api):
    api.store.put_weather({"city": "Mysuru", "lowC": 15.2, "fetchedAt": int(time.time()),
                           "atIso": "2026-12-19T05:00+05:30"})
    status, out, _ = api.get("/api/stats")
    assert status == 200
    assert out["tonight"]["cities"]["Mysuru"]["lowC"] == 15.2
    assert out["tonight"]["cities"]["Mysuru"]["isCold"] is True


def test_stats_works_with_no_forecast_at_all(api):
    status, out, _ = api.get("/api/stats")
    assert status == 200 and out["tonight"]["cities"] == {}
    assert out["tonight"]["coldAtOrBelowC"] == weather.COLD_AT_OR_BELOW_C


def test_stats_survives_a_store_that_cannot_read_the_forecast(api):
    def broken():
        raise RuntimeError("table has no weather records")

    api.store.list_weather = broken
    status, out, _ = api.get("/api/stats")
    assert status == 200 and out["tonight"]["cities"] == {} and out["stillNeeded"] > 0


# ------------------------------------------------------------------ the nightly job


@pytest.fixture
def aws_table(monkeypatch):
    """A moto-backed table plus the env the nightly Lambda reads."""
    import boto3
    from moto import mock_aws

    from conftest import TABLE, create_table
    from store import DynamoStore

    with mock_aws():
        resource = boto3.resource("dynamodb", region_name="us-east-1")
        create_table(resource.meta.client)
        monkeypatch.setenv("TABLE_NAME", TABLE)
        store = DynamoStore(TABLE, resource=resource)
        store.put_receiver(make_receiver("home_a", city="Mysuru"))
        store.put_receiver(make_receiver("home_b", city="Bengaluru"))
        monkeypatch.setattr("store.DynamoStore.__init__",
                            lambda self, *a, **k: self.__dict__.update(store.__dict__))
        yield store


def test_nightly_job_stores_one_record_per_city(aws_table, monkeypatch):
    import weather_handler

    monkeypatch.setattr(weather, "fetch_city_low",
                        lambda lat, lng: {"lowC": 14.8, "atIso": "x", "source": "open-meteo"})
    out = weather_handler.handler({})
    assert sorted(c["city"] for c in out["updated"]) == ["Bengaluru", "Mysuru"]
    assert out["failed"] == []
    stored = {w["city"]: w for w in aws_table.list_weather()}
    assert float(stored["Mysuru"]["lowC"]) == 14.8 and stored["Mysuru"]["fetchedAt"]


def test_a_failing_city_keeps_its_previous_record(aws_table, monkeypatch):
    import weather_handler

    aws_table.put_weather({"city": "Mysuru", "lowC": 15.0, "fetchedAt": 100, "atIso": "old"})

    def only_bengaluru_works(lat, lng):
        if lat > 12.5:  # Bengaluru's centre is further north than Mysuru's
            return {"lowC": 16.9, "atIso": "new", "source": "open-meteo"}
        raise TimeoutError("open-meteo did not answer")

    monkeypatch.setattr(weather, "fetch_city_low", only_bengaluru_works)
    out = weather_handler.handler({})
    assert [c["city"] for c in out["updated"]] == ["Bengaluru"]
    assert out["failed"] == [{"city": "Mysuru", "error": "TimeoutError"}]
    stored = {w["city"]: w for w in aws_table.list_weather()}
    assert float(stored["Mysuru"]["lowC"]) == 15.0  # untouched, and public_view will drop it as stale


def test_a_city_with_no_forecast_is_reported_not_stored(aws_table, monkeypatch):
    import weather_handler

    monkeypatch.setattr(weather, "fetch_city_low", lambda lat, lng: None)
    out = weather_handler.handler({})
    assert out["updated"] == [] and len(out["failed"]) == 2
    assert aws_table.list_weather() == []
