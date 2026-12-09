import asyncio

import httpx

from backend.app.routing.provider import GoogleRoutesProvider


def test_google_route_matrix_response_parsing_with_mocked_http():
    captured = {}

    def handler(request):
        captured["mask"] = request.headers["X-Goog-FieldMask"]
        captured["body"] = request.read().decode()
        return httpx.Response(
            200,
            json=[
                {
                    "originIndex": 0,
                    "destinationIndex": 0,
                    "condition": "ROUTE_EXISTS",
                    "distanceMeters": 12500,
                    "duration": "900s",
                }
            ],
        )

    async def fetch():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            provider = GoogleRoutesProvider("test-key")
            return await provider.route_matrix(
                [{"lat": 28.6, "lng": 77.2}], [{"lat": 28.6, "lng": 77.2}], client
            )

    route = asyncio.run(fetch())[0]
    assert (
        route.routing_source == "google_live"
        and route.distance_km == 12.5
        and route.eta_minutes == 15
    )
    assert "distanceMeters" in captured["mask"] and "TRAFFIC_AWARE" in captured["body"]
    blocked = GoogleRoutesProvider.parse_element({"condition": "ROUTE_NOT_FOUND"})
    assert not blocked.allowed
