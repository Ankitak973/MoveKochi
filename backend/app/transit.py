"""GTFS import and indexed, scheduled transit edges shared by all three modes."""
import argparse
import csv
import io
import json
import re
from bisect import bisect_left, bisect_right
from dataclasses import dataclass, field, replace
from datetime import date, datetime, time, timedelta
from functools import lru_cache
from pathlib import Path
from statistics import median
from zipfile import ZipFile

from .config import DATA_DIR, IST, MODE, ROOT, TRIP_TRANSIT_MODES
from .geo import coords, distance
from .schemas import Place

TRANSIT = {"metro", "water", "bus"}
PROVIDERS = {"metro": "Kochi Metro", "water": "Kochi Water Metro", "bus": "Public Bus"}
ROUTE_TYPES = {"metro": {0, 1, 2}, "bus": {3}, "water": {4}}
AIRPORT_FEEDER = "Aluva–CIAL"


@dataclass(frozen=True)
class Run:
    service: str
    arrivals: tuple[int, ...]
    departures: tuple[int, ...]


@dataclass
class Pattern:
    name: str
    mode: str
    stops: tuple[str, ...]
    board: tuple[bool, ...]
    alight: tuple[bool, ...]
    runs: list[Run]
    source: str
    base_fare: float | None = None
    stop_fare: float = 0
    fares: dict[str, float] = field(default_factory=dict)
    track: list[tuple[float, float]] = field(default_factory=list)
    track_stops: list[int] = field(default_factory=list)
    fixed_distance: int | None = None


@dataclass
class Network:
    stops: dict[str, Place] = field(default_factory=dict)
    patterns: list[Pattern] = field(default_factory=list)
    services: dict = field(default_factory=dict)
    transfers: dict[tuple[str, str], int | None] = field(default_factory=dict)
    sources: dict = field(default_factory=dict)


@lru_cache(maxsize=1)
def places() -> tuple[Place, ...]:
    return tuple(Place.model_validate({**row, "source":"catalogue"}) for row in json.loads((ROOT / "data/places.json").read_text()))


def with_airport_feeder(network: Network) -> Network:
    airport = next(place for place in places() if place.id == "airport").model_copy(
        update={"id": "feeder:cial", "name": "Cochin Airport feeder stop", "source": "transit"})
    aluva = Place(id="feeder:aluva", name="Aluva Metro", lat=10.10987, lng=76.34951, source="transit")
    rail_stops = {key for pattern in network.patterns if pattern.mode == "metro" for key in pattern.stops}
    closest = min((network.stops[key] for key in rail_stops), key=lambda stop: distance(aluva, stop), default=None)
    if closest is not None and distance(aluva, closest) <= 500:
        aluva = closest

    # KMRL's published Aluva–CIAL poster. Use its ₹80 fare and estimate a 30-minute ride.
    service = "feeder:cial"
    patterns = []
    for origin, destination, departure_times in (
        (aluva, airport, "06:15 06:45 07:15 07:45 08:05 08:35 08:55 09:15 09:35 09:55 10:15 10:35 11:05 11:35 12:05 12:20 12:50 13:20 13:50 14:20 14:50 15:20 15:40 16:00 16:20 16:40 17:00 17:20 17:40 18:15 18:35 19:05 19:30 19:50 20:10 20:30 21:00 21:35 22:05 22:45"),
        (airport, aluva, "06:45 07:25 07:55 08:25 08:45 09:15 09:35 09:55 10:15 10:35 10:55 11:15 11:45 12:15 12:45 13:00 13:30 14:00 14:30 15:00 15:30 16:00 16:20 16:40 17:00 17:20 17:40 18:00 18:20 18:55 19:15 19:45 20:10 20:30 20:50 21:10 21:40 22:05 22:45 23:15"),
    ):
        starts = [parse_clock(value + ":00") for value in departure_times.split()]
        patterns.append(Pattern(
            name=AIRPORT_FEEDER, mode="bus", stops=(origin.id, destination.id),
            board=(True, False), alight=(False, True),
            runs=[Run(service, (start, start + 1800), (start, start + 1800)) for start in starts],
            source="KMRL Metro Connect airport feeder",
            fares={f"{origin.id}>{destination.id}": 80}, fixed_distance=12000,
        ))
    return replace(
        network, stops={**network.stops, airport.id: airport, aluva.id: aluva},
        patterns=[*network.patterns, *patterns],
        services={**network.services, service:{"days":[True]*7, "start":"20250916", "end":"20991231"}},
    )


def add_document(network: Network, doc: dict) -> None:
    network.stops.update({key: Place(id=key, name=row[0], lat=row[1], lng=row[2], source="transit") for key, row in doc["stops"].items()})
    network.services.update(doc["services"])
    for line in doc["patterns"]:
        pattern = Pattern(**{**line, "runs": [Run(*row) for row in line["runs"]]})
        network.patterns.append(pattern)
    network.transfers.update({(a, b): seconds for a, b, seconds in doc.get("transfers", [])})
    network.sources[doc["mode"]] = doc["metadata"]


@lru_cache(maxsize=1)
def reference_geometry():
    return json.loads((ROOT / "data/transit_geometry.json").read_text())


def demo_network() -> Network:
    raw = json.loads((ROOT / "data/demo_network.json").read_text())
    network = Network()
    for mode in sorted(TRIP_TRANSIT_MODES):
        patterns = []
        for name, means, stops, minutes, interval, fare, step in raw["lines"]:
            if means != mode:
                continue
            for direction in (0, 1):
                ordered = stops[::-1] if direction else stops
                elapsed = [0]
                for value in minutes[::-1] if direction else minutes:
                    elapsed.append(elapsed[-1] + value * 60)
                runs = []
                for start in range((6 * 60 + 4 * direction) * 60, 22 * 3600 - elapsed[-1] + 1, interval * 60):
                    times = [start + dt for dt in elapsed]
                    runs.append(["demo", times, times])
                track = reference_geometry().get(name, [])
                if track and distance_to_point(raw["stops"][ordered[0]], track[-1]) < distance_to_point(raw["stops"][ordered[0]], track[0]):
                    track = track[::-1]
                track, track_stops = map_shape({name:track}, name, ordered, raw["stops"])
                patterns.append(dict(name=name, mode=mode, stops=ordered, board=[True] * len(stops),
                                     alight=[True] * len(stops), runs=runs, source="Illustrative demo timetable",
                                     base_fare=fare, stop_fare=step, track=track, track_stops=track_stops))
        add_document(network, {"mode": mode, "patterns": patterns, "stops": raw["stops"],
                               "services": {"demo": {"days": [True]*7, "start": "20000101", "end": "20991231"}},
                               "metadata": {"status": "illustrative", "source": "MoveKochi demo dataset",
                                            **({"publisher": "Kochi Metro Rail Limited"} if mode == "metro" else {})}})
    return network


def distance_to_point(stop, point):
    return (stop[1] - point[0]) ** 2 + (stop[2] - point[1]) ** 2


@lru_cache(maxsize=1)
def transport_map():
    network = demo_network()
    result = {}
    for mode in ("metro", "water"):
        patterns = [p for p in network.patterns if p.mode == mode]
        stops = {key: [] for p in patterns for key in p.stops}
        corridors = {}
        for p in patterns:
            if p.name in corridors:
                continue
            name = f"{network.stops[p.stops[0]].name} – {network.stops[p.stops[-1]].name}"
            for key in p.stops:
                stops[key].append(name)
            corridors[p.name] = {"name":name, "path":p.track}
        if mode == "water" and (partial := reference_geometry().get("W6-part")):
            corridors["W6"] = {"name":"Willingdon Island Water Metro – Mattancherry Water Metro","path":partial}
        result[mode] = {
            "places":[network.stops[key].model_copy(update={"area":" · ".join(lines)}) for key,lines in stops.items()],
            "lines":[value for value in corridors.values() if value["path"]],
        }
    airport = next(place for place in places() if place.id == "airport")
    feeder = with_airport_feeder(network)
    feeder_stops = feeder.patterns[-1].stops
    result["bus"] = {"places":[feeder.stops[key].model_copy(update={"id":f"bus:{key}",
                      "area":"KMRL airport feeder between Aluva Metro and Cochin Airport"}) for key in feeder_stops],
                     "lines":[]}
    catalogue = {row[0]: row for row in json.loads((ROOT / "data/place_catalogue.json").read_text())}
    def reviewed(key, label, area):
        _, _, lat, lng, *_ = catalogue[key]
        return Place(id=key,name=label,area=area,lat=lat,lng=lng,source="osm")
    result["railway"] = {"places":[
        reviewed("osm-n4760378949", "Ernakulam Junction", "Indian Railways"),
        reviewed("osm-n4760378948", "Ernakulam Town", "Indian Railways"),
    ],"lines":[]}
    result["airport"] = {"places":[airport],"lines":[]}
    result["ferry"] = {"places":[reviewed("osm-w265561508", "Ernakulam Boat Jetty", "Public ferry terminal")],"lines":[]}
    result["hub"] = {"places":[place for place in places() if place.id == "vyttila"],"lines":[]}
    return result


@lru_cache(maxsize=1)
def get_network() -> Network:
    if MODE == "demo":
        return demo_network()
    network = Network()
    for mode in sorted(TRIP_TRANSIT_MODES):
        path = DATA_DIR / f"{mode}.json"
        if path.exists():
            add_document(network, json.loads(path.read_text()))
    return network


def service_active(service: dict, day: date) -> bool:
    key = day.strftime("%Y%m%d")
    if key in service.get("exceptions", {}):
        return service["exceptions"][key] == 1
    return service["start"] <= key <= service["end"] and service["days"][day.weekday()]


class Timetable:
    def __init__(self, network: Network, anchor: datetime, estimate: bool = False):
        self.network = network
        day = anchor.astimezone(IST).date()
        self.dates = [day + timedelta(days=i) for i in (-2, -1, 0, 1)]
        self.active = {
            key: [int(datetime.combine(d, time(), IST).timestamp()) for d in self.dates if service_active(row, d)]
            for key, row in network.services.items()
        }
        self.indexes: dict = {}
        self.service_sets = {
            frozenset(key for key, row in network.services.items() if service_active(row, day + timedelta(days=offset)))
            for offset in range(7)
        } - {frozenset()} if estimate else set()
        self.estimates = {}

    def typical_ride(self, index, start, end, at, hours=None):
        key = index, start, end, hours
        if key not in self.estimates:
            durations, intervals = [], []
            for services in self.service_sets:
                runs = sorted(
                    (run.departures[start], run.arrivals[end]) for run in self.network.patterns[index].runs
                    if run.service in services and run.arrivals[end] > run.departures[start]
                    and (hours is None or hours[0] * 3600 <= run.departures[start] < run.arrivals[end] <= hours[1] * 3600)
                )
                durations.extend(arrival - departure for departure, arrival in runs)
                departures = sorted({departure for departure, _ in runs})
                intervals.extend(b - a for a, b in zip(departures, departures[1:]))
            self.estimates[key] = (
                (round(median(durations)), round(median(intervals) / 2) if intervals else 0)
                if durations else None
            )
        if estimate := self.estimates[key]:
            duration, wait = estimate
            return at + wait, at + wait + duration

    def ride(self, index: int, start: int, end: int, at: int, reverse: bool, max_wait: int):
        key = index, start, end, reverse
        if key not in self.indexes:
            rows = [
                (midnight + run.departures[start], midnight + run.arrivals[end])
                for run in self.network.patterns[index].runs for midnight in self.active[run.service]
                if run.arrivals[end] > run.departures[start]
            ]
            axis = int(reverse)
            rows.sort(key=lambda row: row[axis])
            self.indexes[key] = [row[axis] for row in rows], rows
        times, rows = self.indexes[key]
        if reverse:
            window = rows[bisect_left(times, at - max_wait):bisect_right(times, at)]
            return max(window, key=lambda row: (row[0], row[1]), default=None)
        window = rows[bisect_left(times, at):bisect_right(times, at + max_wait)]
        return min(window, key=lambda row: (row[1], row[0]), default=None)


def parse_clock(value: str) -> int:
    hours, minutes, seconds = map(int, value.split(":"))
    if not (0 <= hours < 48 and 0 <= minutes < 60 and 0 <= seconds < 60):
        raise ValueError(f"Invalid GTFS time {value}")
    return hours * 3600 + minutes * 60 + seconds


def read_fares(attributes, rules):
    prices = {
        row["fare_id"]: float(row["price"]) for row in attributes
        if row.get("currency_type") == "INR" and row.get("price")
    }
    prices = {key: value for key, value in prices.items() if 0 <= value <= 5000}
    published = {}
    for row in rules:
        if row.get("contains_id") or not row.get("origin_id") or not row.get("destination_id") or row["fare_id"] not in prices:
            continue
        key = (row.get("route_id") or "", row["origin_id"], row["destination_id"])
        published.setdefault(key, set()).add(prices[row["fare_id"]])
    return published


def map_shape(shapes, shape_id, keys, stops):
    track = shapes.get(shape_id, [])
    if not track:
        return [], []
    indexes = []
    last = 0
    for key in keys:
        _, lat, lng = stops[key]
        remaining = range(last, len(track))
        nearest = min(remaining,key=lambda i:(track[i][0]-lat)**2+(track[i][1]-lng)**2)
        if (track[nearest][0]-lat)**2+(track[nearest][1]-lng)**2 > .003**2 or indexes and nearest <= last:
            return [], []
        indexes.append(nearest)
        last = nearest
    return track, indexes


def import_gtfs(path: Path, mode: str, publisher: str, source: str, fare_path: Path | None = None) -> dict:
    if mode not in TRANSIT:
        raise ValueError("Expected metro, water or bus.")
    with ZipFile(path) as archive:
        def rows(name):
            matching = [info for info in archive.infolist() if Path(info.filename).name == f"{name}.txt"]
            if not matching:
                return []
            if len(matching) != 1 or matching[0].file_size > 80_000_000:
                raise ValueError(f"Unsupported archive entry: {name}")
            with archive.open(matching[0]) as member:
                return list(csv.DictReader(io.TextIOWrapper(member, encoding="utf-8-sig")))

        agency = rows("agency")
        if any(row.get("agency_timezone") != "Asia/Kolkata" for row in agency):
            raise ValueError("Only Asia/Kolkata feeds are supported.")
        namespace = lambda value: f"{mode}:{value}"
        stops, stop_zones = {}, {}
        raw_stops = rows("stops")
        for row in raw_stops:
            try:
                key = namespace(row["stop_id"])
                place = Place(id=key, name=row["stop_name"], lat=float(row["stop_lat"]), lng=float(row["stop_lon"]))
                stops[key] = [place.name, place.lat, place.lng]
                stop_zones[key] = row.get("zone_id", "")
            except (ValueError, KeyError):
                continue
        routes = {r["route_id"]: r for r in rows("routes") if int(r["route_type"]) in ROUTE_TYPES[mode]}
        days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        def day_key(value):
            if not re.fullmatch(r"\d{8}", value):
                raise ValueError(f"Invalid GTFS date {value}")
            datetime.strptime(value, "%Y%m%d")
            return value
        services = {namespace(r["service_id"]): {"days": [r[d] == "1" for d in days],
                    "start": day_key(r["start_date"]), "end": day_key(r["end_date"]), "exceptions": {}}
                    for r in rows("calendar")}
        for row in rows("calendar_dates"):
            service = services.setdefault(namespace(row["service_id"]), {"days": [False]*7, "start": "00000000", "end": "00000000", "exceptions": {}})
            service["exceptions"][day_key(row["date"])] = int(row["exception_type"])
        by_trip = {}
        for row in rows("stop_times"):
            by_trip.setdefault(row["trip_id"], []).append(row)
        frequencies = {}
        for row in rows("frequencies"):
            frequencies.setdefault(row["trip_id"], []).append(row)
        info = next(iter(rows("feed_info")), {})
        for row in services.values():
            if info.get("feed_start_date") and any(row["days"]):
                row["start"] = max(row["start"], day_key(info["feed_start_date"]))
                row["exceptions"] = {d:v for d,v in row["exceptions"].items() if d >= info["feed_start_date"]}
            if info.get("feed_end_date"):
                row["end"] = min(row["end"], day_key(info["feed_end_date"]))
                row["exceptions"] = {d:v for d,v in row["exceptions"].items() if d <= info["feed_end_date"]}
        shapes = {}
        for row in rows("shapes"):
            try:
                p = Place(name="Track", lat=float(row["shape_pt_lat"]), lng=float(row["shape_pt_lon"]))
                shapes.setdefault(row["shape_id"], []).append((int(row["shape_pt_sequence"]), coords(p)))
            except (ValueError, KeyError):
                continue
        shapes = {key:[pt for _,pt in sorted(points)] for key,points in shapes.items()}
        published = read_fares(rows("fare_attributes"), rows("fare_rules"))
        fares = {}
        if fare_path:
            fare_data = json.loads(fare_path.read_text())
            for row in fare_data:
                fare = float(row["inr"])
                if not 0 <= fare <= 5000 or not row.get("route_id") or not row.get("from_stop") or not row.get("to_stop"):
                    raise ValueError("Invalid INR fare matrix row")
                fares.setdefault(row["route_id"], {})[f'{namespace(row["from_stop"])}>{namespace(row["to_stop"])}'] = fare
        patterns = {}
        for trip in rows("trips"):
            if trip["route_id"] not in routes or namespace(trip["service_id"]) not in services:
                continue
            sequence = sorted(by_trip.get(trip["trip_id"], []), key=lambda row: int(row["stop_sequence"]))
            keys = tuple(namespace(row["stop_id"]) for row in sequence)
            if len(keys) < 2 or any(key not in stops for key in keys):
                continue
            if any(not row.get("arrival_time") or not row.get("departure_time") for row in sequence):
                continue
            arrivals = [parse_clock(row["arrival_time"]) for row in sequence]
            departures = [parse_clock(row["departure_time"]) for row in sequence]
            if any(a > d for a, d in zip(arrivals, departures)) or any(d >= a for d, a in zip(departures, arrivals[1:])):
                continue
            board = tuple(row.get("pickup_type", "0") in ("", "0") for row in sequence)
            alight = tuple(row.get("drop_off_type", "0") in ("", "0") for row in sequence)
            route = routes[trip["route_id"]]
            shape_id = trip.get("shape_id")
            pattern_key = trip["route_id"], keys, board, alight, shape_id
            if pattern_key not in patterns:
                track, track_stops = map_shape(shapes, shape_id, keys, stops)
                matrix = {}
                if published:
                    for i, a in enumerate(keys):
                        for b in keys[i+1:]:
                            zones = stop_zones[a], stop_zones[b]
                            price = published.get((trip["route_id"], *zones)) or published.get(("", *zones), set())
                            if len(price) == 1:
                                matrix[f"{a}>{b}"] = next(iter(price))
                matrix.update(fares.get(trip["route_id"], {}))
                patterns[pattern_key] = {
                    "name": route.get("route_short_name") or route.get("route_long_name") or route["route_id"],
                    "mode": mode, "stops": keys, "board": board, "alight": alight, "runs": [],
                    "source": publisher, "fares": matrix, "track":track, "track_stops":track_stops,
                }
            pattern = patterns[pattern_key]
            offsets = [0]
            if trip["trip_id"] in frequencies:
                offsets = []
                for row in frequencies[trip["trip_id"]]:
                    if row.get("exact_times") == "1" and int(row["headway_secs"]) > 0:
                        offsets.extend(start - departures[0] for start in range(
                            parse_clock(row["start_time"]), parse_clock(row["end_time"]), int(row["headway_secs"])))
            pattern["runs"].extend([namespace(trip["service_id"]), [a + k for a in arrivals], [d + k for d in departures]] for k in offsets)
        transfers = []
        for row in rows("transfers"):
            a, b = namespace(row["from_stop_id"]), namespace(row["to_stop_id"])
            if a not in stops or b not in stops:
                continue
            kind = row.get("transfer_type", "0")
            scoped = any(row.get(key) for key in ("from_route_id", "to_route_id", "from_trip_id", "to_trip_id"))
            if scoped:
                # Conservatively exclude a stop pair when a scoped rule cannot be represented.
                transfers.append([a, b, None])
            elif kind == "3":
                transfers.append([a, b, None])
            elif kind == "2":
                transfers.append([a, b, int(row["min_transfer_time"])])
        constraints = {}
        for a, b, value in transfers:
            previous = constraints.get((a, b), 0)
            constraints[a, b] = None if previous is None or value is None else max(previous, value)
        patterns = [row for row in patterns.values() if row["runs"]]
        if not patterns:
            raise ValueError("Feed contains no usable scheduled trips of the selected mode.")
        used = {key for row in patterns for key in row["stops"]}
        return {
            "stops": {key: value for key, value in stops.items() if key in used},
            "patterns": patterns, "services": services,
            "transfers": [[a, b, seconds] for (a, b), seconds in constraints.items()], "mode": mode,
            "metadata": {"status": "schedule", "publisher": publisher, "source": source,
                         "imported_at": datetime.now(IST).isoformat(), "version": info.get("feed_version"),
                         "valid_to": max(max([row["end"], *[d for d, v in row.get("exceptions", {}).items() if v == 1]]) for row in services.values())},
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=sorted(TRANSIT))
    parser.add_argument("zip", type=Path)
    parser.add_argument("--publisher", required=True)
    parser.add_argument("--source", required=True)
    parser.add_argument("--fares", type=Path)
    parser.add_argument("--output", type=Path, default=DATA_DIR)
    args = parser.parse_args()
    content = import_gtfs(args.zip, args.mode, args.publisher, args.source, args.fares)
    args.output.mkdir(parents=True, exist_ok=True)
    target = args.output / f"{args.mode}.json"
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps(content, ensure_ascii=False))
    temp.replace(target)
    print(f"Imported {len(content['patterns'])} route patterns to {target}")


if __name__ == "__main__":
    main()
