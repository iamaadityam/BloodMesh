import math
import os
from dataclasses import dataclass
from datetime import datetime, timedelta
from time import monotonic
from typing import Protocol

import networkx as nx

IST = timedelta(hours=5, minutes=30)  # the sites are in Delhi, and all times here are UTC
MATRIX_MAX_AGE_S = 180


@dataclass(frozen=True)
class Route:
    distance_km: float
    eta_minutes: int
    routing_source: str
    allowed: bool = True
    reason: str | None = None


class RoutingProvider(Protocol):
    routing_source: str

    def route(self, source: dict, destination: dict, at: datetime) -> Route: ...


class DemoRoutesProvider:
    routing_source = "demo_estimate"

    def __init__(
        self, blocked: set[tuple[int, int]] | None = None, traffic_multiplier: float = 1.0
    ):
        self.blocked = blocked or set()
        self.traffic_multiplier = traffic_multiplier
        self.graph = nx.DiGraph()

    def route(self, source: dict, destination: dict, at: datetime) -> Route:
        pair = (int(source["id"]), int(destination["id"]))
        if pair in self.blocked or (pair[1], pair[0]) in self.blocked:
            return Route(0, 0, self.routing_source, False, "route blocked")
        lat1, lat2 = math.radians(source["lat"]), math.radians(destination["lat"])
        dlat = lat2 - lat1
        dlng = math.radians(destination["lng"] - source["lng"])
        a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlng / 2) ** 2
        km = 6371 * 2 * math.asin(math.sqrt(a)) * 1.28
        self.graph.clear()  # Direct routes only; no multi-stop paths.
        self.graph.add_edge(pair[0], pair[1], distance_km=km)
        km = nx.shortest_path_length(self.graph, pair[0], pair[1], weight="distance_km")
        hour = (at + IST).hour
        rush = 1.45 if hour in range(8, 11) or hour in range(17, 21) else 1.0
        minutes = km / 32 * 60 * rush * self.traffic_multiplier
        return Route(round(km, 2), max(1, round(minutes)), self.routing_source)


class GoogleRoutesProvider:
    """Routes API adapter. Requires a server-side key and is never selected implicitly."""

    routing_source = "google_live"
    endpoint = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix"
    field_mask = "originIndex,destinationIndex,duration,distanceMeters,status,condition"
    _matrix_cache: dict[tuple, tuple[float, dict[tuple[int, int], Route]]] = {}

    def __init__(self, api_key: str):
        self.api_key = api_key

    @staticmethod
    def parse_element(element: dict) -> Route:
        if (
            element.get("condition") != "ROUTE_EXISTS"
            or (element.get("status") or {}).get("code")
            or "duration" not in element
            or "distanceMeters" not in element
        ):
            return Route(0, 0, "google_live", False, element.get("condition", "no route"))
        return Route(
            float(element["distanceMeters"]) / 1000,
            max(1, math.ceil(float(element["duration"].removesuffix("s")) / 60)),
            "google_live",
        )

    def route_matrix_sync(self, institutions: list[dict]) -> dict[tuple[int, int], Route]:
        import httpx

        cache_key = tuple((x["id"], x["lat"], x["lng"]) for x in institutions)
        cached = self._matrix_cache.get(cache_key)
        if cached and monotonic() - cached[0] < MATRIX_MAX_AGE_S:
            return dict(cached[1])
        headers = {"X-Goog-Api-Key": self.api_key, "X-Goog-FieldMask": self.field_mask}
        points = [
            {"waypoint": {"location": {"latLng": {"latitude": x["lat"], "longitude": x["lng"]}}}}
            for x in institutions
        ]
        body = {
            "origins": points,
            "destinations": points,
            "travelMode": "DRIVE",
            "routingPreference": "TRAFFIC_AWARE",
        }
        result = {}
        # The 15x15 demo matrix fits in one Routes API request; larger networks should be chunked.
        with httpx.Client(timeout=8) as client:
            response = client.post(self.endpoint, json=body, headers=headers)
            response.raise_for_status()
            for element in response.json():
                i, j = element.get("originIndex"), element.get("destinationIndex")
                if i is not None and j is not None:
                    result[(institutions[i]["id"], institutions[j]["id"])] = self.parse_element(
                        element
                    )
        if not result:
            raise ValueError("No route results")
        self._matrix_cache[cache_key] = (monotonic(), dict(result))
        return result

    async def route_matrix(
        self, origins: list[dict], destinations: list[dict], client=None
    ) -> list[Route]:
        import httpx

        own_client = client is None
        client = client or httpx.AsyncClient(timeout=12)
        headers = {"X-Goog-Api-Key": self.api_key, "X-Goog-FieldMask": self.field_mask}
        body = {
            "origins": [
                {
                    "waypoint": {
                        "location": {"latLng": {"latitude": x["lat"], "longitude": x["lng"]}}
                    }
                }
                for x in origins
            ],
            "destinations": [
                {
                    "waypoint": {
                        "location": {"latLng": {"latitude": x["lat"], "longitude": x["lng"]}}
                    }
                }
                for x in destinations
            ],
            "travelMode": "DRIVE",
            "routingPreference": "TRAFFIC_AWARE",
        }
        try:
            response = await client.post(self.endpoint, json=body, headers=headers)
            response.raise_for_status()
            return [self.parse_element(x) for x in response.json()]
        finally:
            if own_client:
                await client.aclose()


def selected_provider(blocked=None, traffic_multiplier=1.0):
    mode = os.getenv("ROUTING_MODE", "demo").lower()
    key = os.getenv("GOOGLE_MAPS_SERVER_API_KEY")
    if mode == "google" and key:
        return GoogleRoutesProvider(key)
    return DemoRoutesProvider(blocked, traffic_multiplier)
