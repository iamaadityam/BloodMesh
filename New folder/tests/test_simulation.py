from copy import deepcopy

import httpx
import pytest

from backend.app.forecasting.predict import backtest, smooth, wma
from backend.app.routing.providers import GoogleRoutesProvider
from backend.app.schemas.inputs import Benchmark
from backend.app.simulation.bench import T, events, metrics, safe, seed, simulate


@pytest.mark.parametrize(
    "series", [[0] * 90, [7] * 90, list(range(90)), [2, 0, 5, 1, 9] * 18]
)
def test_backtest(series):
    result = backtest(series)
    for name, fn in [("wma", wma), ("ses", smooth)]:
        assert result[name]["mae"] == pytest.approx(
            sum(abs(fn(series[:i]) - series[i]) for i in range(14, 90)) / 76
        )
        if len(set(series)) == 1:
            assert fn(series) == series[0]
        if not sum(series):
            assert result[name]["wape"] is None
    assert backtest(series[:15])["wma"]["mae"] == abs(wma(series[:14]) - series[14])


def test_events():
    s = seed(42, T)
    copy = deepcopy(s)
    stream = events(42, "NORMAL", 18)
    saved = deepcopy(stream)
    for strategy in ["BLOODMESH", "INDEPENDENT", "FEFO_ONLY", "NEAREST_FIRST"]:
        stats, log = simulate(s, stream, strategy, "NORMAL", 18)
        assert s == copy and stream == saved
        assert all(
            60 * (v["hour"] - v["depart"]) >= v["minutes"]
            for v in log
            if v["kind"] == "arrival"
        )
        assert stats["expired_units"] == sum(
            v["q"] for v in log if v["kind"] == "expiry"
        )
        assert stats["reserve_violations"] == 0
        assert stats["fulfilled_pct"] == pytest.approx(
            100
            * sum(v["q"] for v in log if v["kind"] == "arrival")
            / sum(v["q"] for v in log if v["kind"] == "demand")
        )
        assert simulate(s, stream, strategy, "NORMAL", 18)[1] == log
    assert (
        simulate(s, events(43, "NORMAL", 18), "NEAREST_FIRST", "NORMAL", 18)[0][
            "fulfilled_pct"
        ]
        != stats["fulfilled_pct"]
    )
    assert metrics([], [])["fulfilled_pct"] == 0
    assert Benchmark(scenario="NORMAL").seeds == 10 and safe(" =sum()").startswith("'")


def test_google(monkeypatch):
    calls = []

    def mock(url, **kwargs):
        calls.append(url)
        assert "distanceMeters" in kwargs["headers"]["X-Goog-FieldMask"]
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json=[
                dict(
                    condition="ROUTE_EXISTS",
                    duration="125s",
                    distanceMeters=1200,
                    destinationIndex=i,
                )
                for i in range(len(kwargs["json"]["destinations"]))
            ],
        )

    monkeypatch.setattr(httpx, "post", mock)
    s = seed()
    provider = GoogleRoutesProvider("dummy")
    for _ in range(2):
        routes = provider.matrix(s, T)
        assert routes[1, 2] == (1.2, 3) and (3, 8) not in routes
    assert len(calls) == 13
