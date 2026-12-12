"""External booking handoffs and per-search street geometry."""
import asyncio
import json
import logging
import re
from math import ceil
from dataclasses import dataclass
from urllib.parse import parse_qs, urlencode, urlsplit

import httpx

from .config import IST, METRO_WHATSAPP_URL, RAPIDO_INFO, UBER_ID, VALHALLA_URL, WATER_INFO
from .geo import coords, decode_polyline, distance
from .schemas import FareModel, Place

log = logging.getLogger(__name__)
NAMES = {"walk":"Walking", "auto":"Local auto-rickshaw", "taxi":"Uber Taxi",
         "uber_auto":"Uber Auto", "bike":"Rapido Bike", "rapido_auto":"Rapido Auto"}
BOOKING_HOSTS = {
    "metro": {"wa.me", "api.whatsapp.com"},
    "water": {"watermetro.co.in", "www.watermetro.co.in", "kochimetro.org"},
    "bike": {"rapido.bike", "www.rapido.bike"}, "rapido_auto": {"rapido.bike", "www.rapido.bike"},
    "taxi": {"m.uber.com"}, "uber_auto": {"m.uber.com"},
}


def safe_link(mode, url):
    try:
        parsed = urlsplit(url)
        valid = (parsed.scheme == "https" and parsed.hostname in BOOKING_HOSTS.get(mode, set())
                 and parsed.netloc == parsed.hostname and not any(ch.isspace() or ch == "\\" for ch in url))
        if not valid:
            return None
        if mode == "metro":
            if parsed.hostname == "wa.me":
                return url if re.fullmatch(r"/[1-9]\d{7,14}/?", parsed.path) else None
            phones = parse_qs(parsed.query).get("phone", [])
            return url if parsed.path == "/send" and len(phones) == 1 and re.fullmatch(r"[1-9]\d{7,14}", phones[0]) else None
        return url
    except ValueError:
        return None


def metro_ticket_url(cfg):
    return safe_link("metro", cfg.booking_links.get("metro", "")) or METRO_WHATSAPP_URL


def booking(mode, a, b, cfg, demo=False):
    if mode == "metro":
        return metro_ticket_url(cfg), "Book Metro Ticket on WhatsApp"
    if demo:
        return {
            "taxi": ("https://m.uber.com/", "Visit Uber"),
            "uber_auto": ("https://m.uber.com/", "Visit Uber"),
            "bike": (RAPIDO_INFO, "Visit Rapido"),
            "rapido_auto": (RAPIDO_INFO, "Visit Rapido"),
            "water": (WATER_INFO, "Water Metro timetable"),
        }.get(mode, (None, None))
    url = safe_link(mode, cfg.booking_links.get(mode, ""))
    if mode in ("taxi", "uber_auto"):
        if url:
            return url, "Open Uber"
        if not UBER_ID:
            return "https://m.uber.com/", "Open Uber"
        def point(p):
            return json.dumps({"latitude": p.lat, "longitude": p.lng, "addressLine1": p.name})
        query = urlencode({"client_id": UBER_ID, "pickup": point(a), "drop[0]": point(b)})
        return f"https://m.uber.com/looking?{query}", "Open Uber"
    if mode in ("bike", "rapido_auto"):
        return url or RAPIDO_INFO, "Open Rapido"
    if mode == "water":
        return url or WATER_INFO, "Water Metro ticket options" if url else "Water Metro timetable"
    return None, None


def estimate_fare(model: FareModel, meters: int, seconds: int, wait: int, at) -> float:
    hour = at.astimezone(IST).hour
    excess_m = max(0, meters - model.included_km * 1000)
    if model.distance_step_m:
        excess_m = ceil(excess_m / model.distance_step_m) * model.distance_step_m
    basic = (model.minimum + excess_m / 1000 * model.per_km
             + seconds / 60 * model.per_minute + wait / 60 * model.waiting_per_minute)
    return round(basic * (model.night_multiplier if hour >= 22 or hour < 5 else 1) + model.surcharge, 2)


@dataclass(frozen=True)
class Geometry:
    meters: int
    seconds: int
    path: list[tuple[float, float]]
    source: str
    note: str = ""


class Streets:
    def __init__(self, client, demo):
        self.client = client
        self.demo = demo
        self.tasks = {}
        self.failed = False
        self.limit = asyncio.Semaphore(10)

    async def get(self, a, b, kind):
        key = (coords(a), coords(b), kind)
        if key not in self.tasks:
            self.tasks[key] = asyncio.create_task(self._get(a, b, kind))
        return await self.tasks[key]

    async def close(self):
        for task in self.tasks.values():
            if not task.done():
                task.cancel()
        await asyncio.gather(*self.tasks.values(), return_exceptions=True)

    async def _get(self, a, b, kind):
        air = distance(a, b)
        if self.demo:
            # Approximate the main channels so demo walking legs don't cross the harbour.
            west, east = sorted([a, b], key=lambda p: p.lng)
            south, north = sorted([a, b], key=lambda p: p.lat)
            harbour = west.lng < 76.268 and east.lng >= 76.268 and min(a.lat, b.lat) > 9.949
            fort_vypin = east.lng < 76.251 and 9.962 < south.lat < 9.9725 <= north.lat < 9.985
            mattancherry_channel = (9.953 < south.lat <= north.lat < 9.968 and
                                     76.257 < west.lng < 76.2617 <= east.lng < 76.266)
            eloor_channel = (76.279 < west.lng <= east.lng < 76.286 and
                             10.069 < south.lat < 10.0729 <= north.lat < 10.077)
            crossing = harbour or fort_vypin or mattancherry_channel or eloor_channel
            if crossing and kind == "WALK":
                return None
            path = [coords(a), coords(b)]
            meters = round(air * (1.45 if kind == "DRIVE" else 1.18))
            if crossing:
                bridge = (10.066, 76.296) if eloor_channel else (9.934, 76.283)
                path[1:1] = [bridge]
                via = Place(name="Demo bridge", lat=bridge[0], lng=bridge[1])
                meters = round((distance(a, via) + distance(via, b)) * 1.15)
            return Geometry(meters, max(35, round(meters / (1.25 if kind == "WALK" else 7.7))),
                            path, "Illustrative street estimate")
        if air < 4:
            return Geometry(round(air), 10, [coords(a), coords(b)], "Colocated access points")
        try:
            async with self.limit:
                response = await self.client.post(f"{VALHALLA_URL}/route", json={
                    "locations":[{"lat":p.lat, "lon":p.lng} for p in (a,b)],
                    "costing":"pedestrian" if kind == "WALK" else "auto", "units":"kilometers",
                })
            if response.status_code == 400 and response.json().get("error_code") in {170,171,442}:
                return None
            response.raise_for_status()
            trip = response.json()["trip"]
            meters = round(float(trip["summary"]["length"]) * 1000)
            seconds = round(float(trip["summary"]["time"]))
            path = decode_polyline(trip["legs"][0]["shape"], precision=6)
            if meters < air * .75 or seconds <= 0 or len(path) < 2:
                raise ValueError("Invalid road geometry")
            return Geometry(meters, seconds, path, "Valhalla · OpenStreetMap")
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as exc:
            self.failed = True
            log.warning("Street route unavailable (%s)", type(exc).__name__)
            return None
