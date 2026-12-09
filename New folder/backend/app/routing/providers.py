import os
from math import asin, ceil, cos, radians, sin, sqrt
from time import monotonic
from typing import Protocol

import httpx
import networkx as nx


def distance(a, b):
    x, y = map(radians, [a["lat"], b["lat"]])
    return 12742 * asin(
        sqrt(
            sin((x - y) / 2) ** 2
            + cos(x) * cos(y) * sin(radians(a["lng"] - b["lng"]) / 2) ** 2
        )
    )


class RoutingProvider(Protocol):
    source: str

    def matrix(self, s, t): ...


class DemoRoutesProvider:
    source = "demo_estimate"

    def matrix(self, s, t):
        graph = nx.DiGraph()
        hour = (t + 5.5) % 24
        speed = 21 if 8 <= hour < 11 or 17 <= hour < 20 else 34
        for a in s["i"]:
            for b in s["i"]:
                i, j = a["id"], b["id"]
                if i != j and [i, j] not in s["blocked"]:
                    km = round(distance(a, b) * 1.32, 2)
                    graph.add_edge(
                        i, j, route=(km, ceil((8 + 60 * km / speed) * s["traffic"]))
                    )
        return nx.get_edge_attributes(graph, "route")


class GoogleRoutesProvider:
    source = "google_live"

    def __init__(self, key):
        self.key = key
        self.cache = {}

    def matrix(self, s, t):
        from ..config import active

        def point(a):
            return {
                "waypoint": {
                    "location": {
                        "latLng": {"latitude": a["lat"], "longitude": a["lng"]}
                    }
                }
            }

        out = {}
        for a in s["i"]:
            if not active(a):
                continue
            i = a["id"]
            dest = [
                b
                for b in s["i"]
                if active(b)
                and i != b["id"]
                and [i, b["id"]] not in s["blocked"]
                and distance(a, b) < 150
            ]
            for k in range(0, len(dest), 25):
                group = dest[k : k + 25]
                key = (i, tuple(b["id"] for b in group))
                if key not in self.cache or self.cache[key][0] < monotonic():
                    res = httpx.post(
                        "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix",
                        headers={
                            "X-Goog-Api-Key": self.key,
                            "X-Goog-FieldMask": "originIndex,destinationIndex,status,condition,distanceMeters,duration",
                        },
                        json=dict(
                            origins=[point(a)],
                            destinations=list(map(point, group)),
                            travelMode="DRIVE",
                            routingPreference="TRAFFIC_AWARE",
                        ),
                        timeout=8,
                    )
                    res.raise_for_status()
                    rows = res.json()
                    if not isinstance(rows, list) or len(rows) != len(group):
                        raise ValueError("Incomplete route matrix")
                    self.cache[key] = (monotonic() + 300, rows)
                for r in self.cache[key][1]:
                    if r.get("condition") == "ROUTE_EXISTS" and not r.get(
                        "status", {}
                    ).get("code"):
                        out[i, group[r.get("destinationIndex", 0)]["id"]] = (
                            r["distanceMeters"] / 1000,
                            ceil(float(r["duration"].rstrip("s")) * s["traffic"] / 60),
                        )
        return out


key = os.getenv("GOOGLE_MAPS_SERVER_API_KEY")
provider = (
    GoogleRoutesProvider(key)
    if key and os.getenv("ROUTING_MODE") == "google"
    else DemoRoutesProvider()
)
