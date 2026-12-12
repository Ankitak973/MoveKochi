"""Bounded time-dependent graph search with forward and reverse schedule traversal."""
import asyncio
import heapq
import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from itertools import count
from time import monotonic
from uuid import uuid4

from .config import IST, MAX_DEPTH, MAX_DETOUR, MODE, RIDE_MODES, SEARCH_TIMEOUT, TRIP_MODES, TRIP_TRANSIT_MODES
from .geo import coordinate_distance, coords, distance
from .providers import Geometry, NAMES, Streets, booking, estimate_fare
from .ranking import SHORT_RIDE_METERS, rank, short_direct
from .schemas import DirectWalk, Journey, Search, Segment
from .transit import AIRPORT_FEEDER, Network, PROVIDERS, TRANSIT, Timetable, get_network, places, with_airport_feeder

WAIT = {"walk":0, "taxi":240, "uber_auto":240, "bike":180, "rapido_auto":240}
TRANSFER_BUFFER = 90
MAX_WAIT = 45 * 60
AIRPORT_CAR_WAIT = 10 * 60
GOOGLE_WALK_SOURCE = "Google Maps walking directions"


def stamp(value):
    return datetime.fromtimestamp(value, IST)


def airport_trip(query: Search) -> bool:
    airport = next(place for place in places() if place.id == "airport")
    for endpoint in (query.pickup, query.destination):
        meters = distance(endpoint, airport)
        if endpoint.id == airport.id or meters <= 600:
            return True
        if meters <= 1800 and re.search(r"\b(airport|terminal|cok|cial)\b", endpoint.name, re.IGNORECASE):
            return True
    return False


@dataclass(frozen=True)
class Leg:
    segment: Segment
    start: int
    end: int
    pattern: int | None = None


@dataclass
class Label:
    stop: str
    clock: int
    legs: tuple[Leg, ...]
    walked: int = 0
    meters: int = 0
    rides: int = 0


def as_journey(legs, start=None):
    if not legs:
        return None
    boardings = sum(leg.segment.mode != "walk" for leg in legs)
    segments = []
    previous = legs[0].start - legs[0].segment.wait_seconds if start is None else start
    begins = previous
    for index, leg in enumerate(legs):
        gap = leg.start - previous
        if gap < leg.segment.wait_seconds + leg.segment.transfer_seconds or (index and coords(legs[index-1].segment.destination) != coords(leg.segment.origin)):
            return None
        transfer = leg.segment.transfer_seconds
        segments.append(leg.segment.model_copy(update={
            "wait_seconds": gap - transfer, "transfer_seconds":transfer,
            "departure":stamp(leg.start), "arrival":stamp(leg.end),
        }))
        previous = leg.end
    fares = [segment.fare for segment in segments]
    confidences = {segment.fare_confidence for segment in segments if segment.mode != "walk"}
    confidence = ("demo" if any(s.fare_confidence == "demo" for s in segments) else
                  next((v for v in ("unknown", "estimated", "published", "live") if v in confidences), "published"))
    return Journey(id=uuid4(), segments=segments, fare=None if None in fares else round(sum(fares), 2),
                   seconds=previous-begins, meters=sum(s.meters for s in segments),
                   walk_meters=sum(s.meters for s in segments if s.mode == "walk"),
                   transfers=max(0, boardings-1), wait_seconds=sum(s.wait_seconds for s in segments),
                   departure=stamp(begins), arrival=stamp(previous), fare_confidence=confidence,
                   involves_transit=any(s.mode in TRANSIT for s in segments))


class Planner:
    def __init__(self, query: Search, cfg, streets: Streets, network: Network, now: datetime):
        self.query = query
        self.cfg = cfg
        self.streets = streets
        self.airport = airport_trip(query)
        self.network = with_airport_feeder(network) if self.airport else network
        self.demo = streets.demo
        self.reverse = query.time_mode == "arrive"
        self.estimate = query.time_mode == "estimate"
        self.anchor = (now.astimezone(IST).replace(hour=10, minute=0, second=0, microsecond=0) if self.estimate
                       else query.time.astimezone(IST) if query.time_mode != "now" else now)
        self.at = int(self.anchor.timestamp())
        self.timetable = Timetable(self.network, self.anchor, self.estimate)
        self.from_stop, self.to_stop = (query.destination, query.pickup) if self.reverse else (query.pickup, query.destination)
        self.max_walk = query.max_walk
        self.endpoint_distance = distance(query.pickup, query.destination)
        self.max_detour = self.endpoint_distance * MAX_DETOUR + 2200
        self.active = TRIP_MODES.intersection(cfg.enabled)
        self.transit_modes = set(TRIP_TRANSIT_MODES)
        if self.airport:
            self.active &= {"taxi", "walk", *TRIP_TRANSIT_MODES}
            self.active.add("bus")
            self.transit_modes.add("bus")
        if query.public_only:
            self.active &= {*self.transit_modes, "walk"}
        self.active.difference_update(query.avoid_modes)
        self.ride_modes = [mode for mode in RIDE_MODES if mode in self.active]
        self.closed = set(cfg.closed_stops)
        self.adj = defaultdict(list)
        self.stop_modes = defaultdict(set)
        self.exit_modes = defaultdict(set)
        self.active_services = (set().union(*self.timetable.service_sets) if self.estimate else
                                {service for service, dates in self.timetable.active.items() if dates})
        self.links = {}
        self.results = []
        self.visited = defaultdict(list)
        self.started = monotonic()
        self.limit_hit = False

    def operating(self, mode, start, end):
        if mode not in self.cfg.operating_hours:
            return True
        low, high = self.cfg.operating_hours[mode]
        a, b = stamp(start), stamp(end-1)
        return a.date() == b.date() and low <= a.hour <= b.hour < high

    def road_leg(self, mode, origin, dest, geometry: Geometry, at):
        sample = self.demo and geometry.source != GOOGLE_WALK_SOURCE
        wait = AIRPORT_CAR_WAIT if self.airport and mode == "taxi" else WAIT[mode]
        start = at - geometry.seconds if self.reverse else at + wait
        finish = start + geometry.seconds
        if not self.operating(mode, start, finish):
            return None
        fare = 0 if mode == "walk" else (
            estimate_fare(self.cfg.fares[mode], geometry.meters, geometry.seconds, wait, stamp(start))
            if mode in self.cfg.fares else None)
        url, label = booking(mode, origin, dest, self.cfg, self.demo)
        return Leg(Segment(
            mode=mode, provider=NAMES[mode], origin=origin, destination=dest,
            seconds=geometry.seconds, wait_seconds=wait, meters=geometry.meters, fare=fare,
            fare_source="MoveKochi demo model" if sample else ("Walking is free" if mode == "walk" else
                        self.cfg.fare_sources.get(mode, "MoveKochi indicative fare model")),
            fare_confidence="demo" if sample else ("unknown" if fare is None else ("published" if mode == "walk" else "estimated")),
            availability="illustrative" if sample else ("available" if mode == "walk" else "unconfirmed"),
            time_source=geometry.source, time_note=geometry.note, path=geometry.path, booking_url=url, booking_label=label,
        ), start, finish)

    def make_indexes(self):
        for index, pattern in enumerate(self.network.patterns):
            if pattern.mode not in self.active or not any(run.service in self.active_services for run in pattern.runs):
                continue
            if pattern.mode == "bus" and pattern.name != AIRPORT_FEEDER:
                continue
            indexes = list(range(len(pattern.stops)))
            if self.reverse:
                indexes.reverse()
            boards = pattern.alight if self.reverse else pattern.board
            exits = pattern.board if self.reverse else pattern.alight
            for pos, i in enumerate(indexes):
                stop = pattern.stops[i]
                if stop in self.closed:
                    continue
                if boards[i] and any(exits[j] and pattern.stops[j] not in self.closed for j in indexes[pos+1:]):
                    self.adj[stop].append((index, i))
                    self.stop_modes[stop].add(pattern.mode)
                if exits[i] and any(boards[j] and pattern.stops[j] not in self.closed for j in indexes[:pos]):
                    self.exit_modes[stop].add(pattern.mode)

    def nearby(self, place, stations, mode, exclude=None):
        return sorted((distance(place, self.network.stops[key]), key)
                      for key, modes in stations.items() if mode in modes and key != exclude)

    async def connect(self, start, end, mode, walk_limit):
        if mode not in self.active or (mode == "walk" and distance(start, end) > walk_limit):
            return None
        geom = await self.streets.get(start, end, "WALK" if mode == "walk" else "DRIVE")
        if geom and geom.meters <= self.max_detour and (mode != "walk" or geom.meters <= walk_limit):
            return mode, start, end, geom
        return None

    async def access(self, point, entering):
        toward_stop = entering != self.reverse
        stations = self.stop_modes if entering else self.exit_modes
        candidates = {}
        for mode in sorted(self.transit_modes & self.active):
            nearest = self.nearby(point, stations, mode)
            nearby = [key for meters, key in nearest[:5] if meters <= 3400]
            if not nearby and self.ride_modes:
                nearby = [key for meters, key in nearest[:2] if meters <= min(18000, self.max_detour)]
            candidates[mode] = nearby

        async def links(s):
            stop = self.network.stops[s]
            a, b = (point, stop) if toward_stop else (stop, point)
            return s, await self.station_links(a, b, min(1500, self.max_walk), 18000, 200)

        keys = list(dict.fromkeys(key for group in candidates.values() for key in group))
        resolved = dict(await asyncio.gather(*(links(key) for key in keys)))
        selected = defaultdict(list)
        for group in candidates.values():
            by_access_mode = defaultdict(list)
            for key in group:
                for link in resolved[key]:
                    by_access_mode[link[0]].append((key, link))
            for options in by_access_mode.values():
                for key, link in sorted(options, key=lambda option: option[1][3].meters)[:3]:
                    if link not in selected[key]:
                        selected[key].append(link)
        return selected

    async def station_links(self, origin, destination, walk_limit, ride_limit, minimum_ride):
        links = [self.connect(origin, destination, "walk", walk_limit)]
        if self.ride_modes and minimum_ride <= distance(origin, destination) <= ride_limit:
            links.append(self.connect(origin, destination, self.ride_modes[0], 0))
        walk, *rides = await asyncio.gather(*links)
        result = [walk] if walk else []
        if rides and (drive := rides[0]) and drive[3].meters <= ride_limit:
            result.extend((mode, origin, destination, drive[3]) for mode in self.ride_modes)
        return result

    async def direct(self):
        a, b = self.query.pickup, self.query.destination
        pedestrian = self.query.direct_walk
        use_walk_provider = pedestrian is None or (pedestrian == "unavailable" and not self.demo)
        modes = self.ride_modes + (["walk"] if use_walk_provider else [])
        values = await asyncio.gather(*(self.connect(a, b, mode, self.max_walk) for mode in modes))
        if (isinstance(pedestrian, DirectWalk) and "walk" in self.active
                and self.endpoint_distance*.75 <= pedestrian.meters <= self.max_walk):
            # Only the browser keeps the provider's route path for display on Google Maps.
            values.append(("walk", a, b, Geometry(pedestrian.meters,pedestrian.seconds,[],GOOGLE_WALK_SOURCE)))
        for item in values:
            if item and (leg := self.road_leg(*item, self.at)):
                self.results.append(as_journey([leg]))

    def advance(self, node, label, leg):
        return Label(node, leg.start - leg.segment.wait_seconds if self.reverse else leg.end, (*label.legs, leg),
                     label.walked + (leg.segment.meters if leg.segment.mode == "walk" else 0),
                     label.meters + leg.segment.meters, label.rides + (leg.segment.mode != "walk"))

    def legs_in_order(self, trail):
        return trail[::-1] if self.reverse else trail

    def valid_label(self, label):
        return (len(label.legs) <= MAX_DEPTH and label.walked <= self.max_walk and label.meters <= self.max_detour
                and label.rides <= self.query.max_transfers + 1 and abs(label.clock - self.at) <= 4 * 3600)

    def transit(self, label):
        stop = label.stop
        previous = next((leg for leg in reversed(label.legs) if leg.pattern is not None), None)
        point = self.network.stops[stop]
        for index, pos in self.adj[stop]:
            pattern = self.network.patterns[index]
            if previous and previous.pattern == index:
                continue
            transfer = 0
            minimum = None
            if previous:
                previous_stop = previous.segment.origin.id if self.reverse else previous.segment.destination.id
                ends = (stop, previous_stop) if self.reverse else (previous_stop, stop)
                minimum = self.network.transfers.get(ends, TRANSFER_BUFFER)
                if minimum is None:
                    continue
                elapsed = abs(label.clock - (previous.start if self.reverse else previous.end))
                transfer = max(0, minimum - elapsed)
            elif label.rides:
                transfer = TRANSFER_BUFFER
            indexes = range(pos-1,-1,-1) if self.reverse else range(pos+1,len(pattern.stops))
            for i in indexes:
                key = pattern.stops[i]
                if key in self.closed:
                    break
                if key == stop or not (pattern.board[i] if self.reverse else pattern.alight[i]):
                    continue
                origin, dest = (self.network.stops[key], point) if self.reverse else (point, self.network.stops[key])
                start, end = (i,pos) if self.reverse else (pos,i)
                time = label.clock + (-transfer if self.reverse else transfer)
                slot = (self.timetable.typical_ride(index, start, end, time, self.cfg.operating_hours.get(pattern.mode))
                        if self.estimate else self.timetable.ride(index, start, end, time, self.reverse, MAX_WAIT))
                if slot is None:
                    continue
                depart, arrive = slot
                if not self.estimate and not self.operating(pattern.mode, depart, arrive):
                    continue
                visited_stops = {leg.segment.origin.id for leg in label.legs if self.reverse and leg.segment.origin.id}
                visited_stops.update(leg.segment.destination.id for leg in label.legs if not self.reverse and leg.segment.destination.id)
                if key in visited_stops:
                    continue
                if previous and pattern.name == self.network.patterns[previous.pattern].name:
                    prior_stops = {p.id for p in previous.segment.stops} - {stop}
                    if prior_stops.intersection(pattern.stops[start:end+1]):
                        continue
                passed = [self.network.stops[s] for s in pattern.stops[start:end+1]]
                path = []
                distance_points = [coords(p) for p in passed]
                if pattern.track_stops:
                    shape = pattern.track[pattern.track_stops[start]:pattern.track_stops[end]+1]
                    path = [coords(origin), *shape, coords(dest)]
                    distance_points = path
                meters = pattern.fixed_distance or round(sum(coordinate_distance(a,b) for a,b in zip(distance_points, distance_points[1:])))
                fare = pattern.fares.get(f"{origin.id}>{dest.id}")
                config_fare = self.cfg.fares.get(pattern.mode)
                if config_fare and fare is None:
                    fare = estimate_fare(config_fare, meters, arrive-depart, 0, stamp(depart))
                    confidence = "estimated"
                else:
                    confidence = "published" if fare is not None else "unknown"
                if self.demo and pattern.base_fare is not None:
                    fare = pattern.base_fare + pattern.stop_fare * (end-start-1)
                url, booking_label = booking(pattern.mode, origin, dest, self.cfg, self.demo)
                leg = Leg(Segment(
                    mode=pattern.mode, provider=("KMRL Airport Feeder" if pattern.name == AIRPORT_FEEDER
                                                 else f"{PROVIDERS[pattern.mode]} · {pattern.name}"), origin=origin,
                    destination=dest, seconds=arrive-depart, meters=meters, fare=fare,
                    fare_source=(pattern.source if pattern.name == AIRPORT_FEEDER else "MoveKochi demo fare model" if self.demo else
                                 self.cfg.fare_sources.get(pattern.mode, "MoveKochi indicative fare model" if confidence=="estimated" else pattern.source)
                                 if fare is not None else "Fare not supplied by the published data"),
                    fare_confidence="demo" if self.demo and pattern.name != AIRPORT_FEEDER else confidence,
                    availability="illustrative" if self.demo else "estimated" if self.estimate else "scheduled",
                    time_source="Typical service estimate" if self.estimate else pattern.source, path=path, stops=passed,
                    toward=self.network.stops[pattern.stops[-1]].name,
                    booking_url=url, booking_label=booking_label, transfer_seconds=transfer if not self.reverse else 0,
                ), depart, arrive, index)
                if self.reverse and transfer and label.legs:
                    last = label.legs[-1]
                    trail = (*label.legs[:-1], Leg(last.segment.model_copy(update={"transfer_seconds":transfer}),
                                                     last.start,last.end,last.pattern))
                    label_for_step = Label(label.stop,label.clock,trail,label.walked,label.meters,label.rides)
                else:
                    label_for_step = label
                yield self.advance(key, label_for_step, leg)

    async def transfer_links(self, stop):
        if stop in self.links:
            return self.links[stop]
        if len(self.links) >= (50 if self.demo else 12):
            return []
        here = self.network.stops[stop]
        arriving_modes = self.exit_modes[stop]
        nearby = {}
        for mode in sorted(self.transit_modes):
            across_modes = mode not in arriving_modes
            limit = 2200 if across_modes else 600
            for meters, key in self.nearby(here, self.stop_modes, mode, exclude=stop)[:4]:
                if meters <= limit:
                    nearby[key] = nearby.get(key, False) or across_modes

        async def one(key, across_modes):
            other = self.network.stops[key]
            a, b = (other,here) if self.reverse else (here,other)
            links = await self.station_links(a, b, min(1500 if across_modes else 650, self.max_walk),
                                             3200 if across_modes else 0, 400)
            return [(key, link) for link in links]

        candidates = await asyncio.gather(*(one(key, across) for key, across in nearby.items()))
        self.links[stop] = sorted((item for group in candidates for item in group), key=lambda item: item[1][3].meters)
        return self.links[stop]

    async def find(self):
        nearby = not self.airport and self.endpoint_distance <= SHORT_RIDE_METERS
        if nearby:
            await self.direct()
            if not (self.query.required_modes or self.query.public_only) and any(short_direct(route) for route in self.results):
                return
        self.make_indexes()
        direct = [] if nearby else [self.direct()]
        entries, exits, *_ = await asyncio.gather(self.access(self.from_stop, True), self.access(self.to_stop, False), *direct)
        seq = count()
        heap = []
        def push(label):
            if not self.valid_label(label):
                return
            clock = -label.clock if self.reverse else label.clock
            signature = tuple(leg.segment.mode for leg in label.legs)
            previous = next((leg for leg in reversed(label.legs) if leg.pattern is not None),None)
            previous_key = (previous.pattern, (previous.segment.origin if self.reverse else previous.segment.destination).id) if previous else None
            key = label.stop, signature, previous_key
            fare = sum(leg.segment.fare if leg.segment.fare is not None else 10000 for leg in label.legs)
            budget = clock, label.walked, fare, label.meters
            kept = self.visited[key]
            if any(all(old <= new for old,new in zip(existing,budget)) for existing in kept):
                return
            new = [p for p in kept if not all(a <= b for a,b in zip(budget,p))]
            if len(new) >= 4:
                return
            self.visited[key] = [*new, budget]
            heapq.heappush(heap,(clock,next(seq),label))
        for key, options in entries.items():
            for entry in options:
                if leg := self.road_leg(*entry, self.at):
                    push(self.advance(key,Label(key,self.at,()),leg))
        expanded = 0
        while heap:
            if expanded >= 3500 or monotonic() - self.started > SEARCH_TIMEOUT * .88:
                self.limit_hit = True
                break
            _, _, label = heapq.heappop(heap)
            expanded += 1
            contains_transit = any(leg.pattern is not None for leg in label.legs)
            if contains_transit and label.legs[-1].pattern is not None:
                for out in exits.get(label.stop, []):
                    connection = TRANSFER_BUFFER if out[0] != "walk" else 0
                    at = label.clock + (-connection if self.reverse else connection)
                    if last := self.road_leg(*out,at):
                        end_label = label
                        if not self.reverse and connection:
                            last = Leg(last.segment.model_copy(update={"transfer_seconds":connection}),last.start,last.end)
                        if self.reverse and connection:
                            transit = label.legs[-1]
                            ride = Leg(transit.segment.model_copy(update={"transfer_seconds":connection}),
                                       transit.start,transit.end,transit.pattern)
                            end_label = Label(label.stop,label.clock,(*label.legs[:-1],ride),label.walked,label.meters,label.rides)
                        candidate = self.advance("end",end_label,last)
                        if self.valid_label(candidate):
                            as_route = as_journey(self.legs_in_order(candidate.legs), None if self.reverse else self.at)
                            if as_route:
                                self.results.append(as_route)
            if len(label.legs) >= MAX_DEPTH - 1 or label.rides >= self.query.max_transfers + 1:
                continue
            for candidate in self.transit(label):
                push(candidate)
            if label.legs[-1].pattern is not None:
                for key, link in await self.transfer_links(label.stop):
                    if link[0] != "walk" and label.rides >= self.query.max_transfers:
                        continue
                    if link_leg := self.road_leg(*link, label.clock):
                        push(self.advance(key,label,link_leg))

    def result(self):
        unique = {}
        for route in self.results:
            if self.query.public_only and not route.involves_transit:
                continue
            if not set(self.query.required_modes).issubset(leg.mode for leg in route.segments):
                continue
            if self.query.budget is not None and (route.fare is None or route.fare > self.query.budget):
                continue
            route_key = tuple((s.mode, s.provider, s.origin.id, s.destination.id) for s in route.segments)
            current = unique.get(route_key)
            if current is None or route.seconds < current.seconds:
                unique[route_key] = route
        return rank(list(unique.values()),self.query.preference,self.query.priority,self.cfg,airport=self.airport,
                    objective=self.query.objective)


async def search_routes(query, cfg, client, network=None, demo=None, now=None):
    demo = MODE == "demo" if demo is None else demo
    streets = Streets(client, demo)
    planner = Planner(query,cfg,streets,network if network is not None else get_network(),now or datetime.now(IST))
    try:
        async with asyncio.timeout(SEARCH_TIMEOUT):
            await planner.find()
    except TimeoutError:
        planner.limit_hit = True
    finally:
        await streets.close()
    warnings = []
    if planner.limit_hit:
        warnings.append("The search limit was reached. These are the routes calculated so far.")
    if streets.failed:
        warnings.append("Some street directions are temporarily unavailable.")
    if not demo:
        missing = sorted(TRIP_TRANSIT_MODES - set(planner.network.sources))
        if missing:
            warnings.append("Schedule coverage is limited. Missing datasets: " + ", ".join(PROVIDERS[m] for m in missing) + ".")
        active = {p.mode for p in planner.network.patterns if any(r.service in planner.active_services for r in p.runs)}
        inactive = ({p.mode for p in planner.network.patterns} & TRIP_TRANSIT_MODES) - active
        warnings.extend(f"{PROVIDERS[m]} has no service calendar around this date." for m in sorted(inactive-active))
    return planner.result(), warnings
