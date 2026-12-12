import asyncio
from datetime import datetime

import httpx
import pytest
from pydantic import ValidationError

from app.config import DEFAULTS, IST
from app.geo import decode_polyline
from app.providers import Geometry, Streets, booking, estimate_fare, safe_link
from app.ranking import rank
from app.routing import AIRPORT_CAR_WAIT, Leg, Planner, as_journey, search_routes
from app.schemas import FareModel, Place, Search
from app.transit import demo_network, places

DAY = datetime(2026,12,5,10,0,tzinfo=IST)


def place(key):
    return next(p for p in places() if p.id == key)


def calculate(start="ernakulam",end="lulu",at=DAY,config=DEFAULTS,network=None,**kwargs):
    stops = network.stops if network else {}
    query = Search(pickup=stops[start] if start in stops else place(start),
                   destination=stops[end] if end in stops else place(end), time=at,
                   time_mode=kwargs.pop("time_mode","depart"),**kwargs)
    return asyncio.run(search_routes(query,config,None,network or demo_network(),True))[0]


def test_validation():
    with pytest.raises(ValidationError):
        Place(name="Outside Kochi",lat=56,lng=7)
    with pytest.raises(ValidationError):
        Search(pickup=place("lulu"),destination=place("lulu"))
    with pytest.raises(ValidationError):
        Search(pickup=place("lulu"),destination=place("fort"),time_mode="depart")
    with pytest.raises(ValidationError):
        Search(pickup=place("lulu"),destination=place("fort"),time_mode="depart",time=DAY.replace(tzinfo=None))


def test_demo_multimodal_and_route_accounting():
    routes = calculate()
    assert routes[0].score is not None
    assert any([s.mode for s in j.segments]==["walk","metro","walk"] for j in routes)
    assert all(s.mode not in {"bus", "auto"} for j in routes for s in j.segments)
    assert any(j.involves_transit and any(s.mode=="bike" for s in j.segments) for j in routes)
    for j in routes:
        assert j.departure >= DAY
        assert j.seconds == (j.arrival-j.departure).total_seconds()
        assert j.seconds == sum(s.seconds+s.wait_seconds+s.transfer_seconds for s in j.segments)
        assert j.wait_seconds == sum(s.wait_seconds for s in j.segments)
        assert j.fare == pytest.approx(sum(s.fare for s in j.segments))
        assert all(a.destination == b.origin and a.arrival <= b.departure for a,b in zip(j.segments,j.segments[1:]))
        assert all(s.availability=="illustrative" and s.fare_confidence=="demo" for s in j.segments)


@pytest.mark.parametrize("max_walk", [300, 2400])
def test_short_street_trip_shows_direct_options_and_prefers_a_practical_walk(max_walk):
    network=demo_network()
    pickup=network.stops["ed"]
    drop=Place(name="Nearby pickup lane",lat=pickup.lat,lng=pickup.lng+.0055)
    query=Search(pickup=pickup,destination=drop,time_mode="estimate",max_walk=max_walk)
    routes,_=asyncio.run(search_routes(query,DEFAULTS,None,network,True))
    rides={"bike","rapido_auto","taxi","uber_auto"}
    assert all(len(journey.segments)==1 and not journey.involves_transit for journey in routes)
    assert {journey.segments[0].mode for journey in routes}==rides | ({"walk"} if max_walk>300 else set())
    if max_walk>300:
        assert routes[0].segments[0].mode=="walk" and routes[0].fare==0
        assert rank(routes,"balanced","any",DEFAULTS)[0].id==routes[0].id


def test_short_straight_line_distance_across_water_keeps_the_ferry():
    network=demo_network()
    routes=calculate("wi","ma",network=network,time_mode="estimate")
    assert any(any(leg.mode=="water" for leg in route.segments) for route in routes)
    assert all(len(route.segments)>1 and route.involves_transit for route in routes)


def test_google_direct_walk_uses_provider_metrics_in_demo_mode():
    network=demo_network()
    pickup=network.stops["ed"]
    drop=Place(name="Nearby entrance",lat=pickup.lat,lng=pickup.lng+.004)
    query=Search(pickup=pickup,destination=drop,time_mode="estimate",direct_walk={"meters":690,"seconds":592})
    routes,_=asyncio.run(search_routes(query,DEFAULTS,None,network,True))
    walk=routes[0]
    assert (walk.segments[0].mode,walk.meters,walk.walk_meters,walk.seconds,walk.fare)==("walk",690,690,592,0)
    assert walk.segments[0].time_source=="Google Maps walking directions"
    assert not walk.segments[0].path and walk.segments[0].availability=="available"
    unavailable=query.model_copy(update={"direct_walk":"unavailable"})
    routes,_=asyncio.run(search_routes(unavailable,DEFAULTS,None,network,True))
    assert routes and all(leg.mode!="walk" for route in routes for leg in route.segments)


def test_water_route_uses_terminal_and_does_not_walk_across_water():
    routes = calculate("highcourt","fort")
    ferry = next(j for j in routes if any(s.mode=="water" for s in j.segments))
    leg = next(s for s in ferry.segments if s.mode=="water")
    assert leg.origin.id=="hc" and leg.destination.id=="fk"
    assert all(j.segments[0].mode != "walk" for j in routes if len(j.segments)==1)


def test_metro_to_water_metro_keeps_the_walk_transfer_at_vyttila():
    network = demo_network()
    routes = calculate(end="kk", network=network)
    combined = next(j for j in routes if {"metro", "water"} <= {leg.mode for leg in j.segments})
    train = next(leg for leg in combined.segments if leg.mode == "metro")
    ferry = next(leg for leg in combined.segments if leg.mode == "water")
    walk = combined.segments[combined.segments.index(train) + 1]
    assert train.destination.id == walk.origin.id == "vy"
    assert walk.mode == "walk" and walk.destination.id == ferry.origin.id == "wm"
    assert train.arrival <= walk.departure < walk.arrival <= ferry.departure
    assert ferry.destination.id == "kk" and combined.transfers == 1
    assert train.toward == "Tripunithura Metro"


@pytest.mark.parametrize("time_mode", ["depart", "arrive"])
def test_lulu_to_fort_includes_ride_hail_interchange_and_direct_choices(time_mode):
    routes = calculate("lulu", "fort", time_mode=time_mode)
    assert len(routes) > 12
    assert {"taxi", "uber_auto", "bike", "rapido_auto"} <= {
        j.segments[0].mode for j in routes if len(j.segments) == 1
    }
    journey = next(j for j in routes if [leg.mode for leg in j.segments]==["walk","metro","bike","water","walk"]
                   and j.segments[1].origin.id=="ed" and j.segments[-2].destination.id=="fk")
    assert journey.transfers == 2 and journey.fare == pytest.approx(sum(leg.fare for leg in journey.segments))
    assert journey.seconds == sum(leg.seconds + leg.wait_seconds + leg.transfer_seconds for leg in journey.segments)
    assert all(a.arrival <= b.departure for a, b in zip(journey.segments, journey.segments[1:]))


def test_after_hours_and_closed_stops():
    late=calculate(at=DAY.replace(hour=23))
    assert late and not any(j.involves_transit for j in late)
    config=DEFAULTS.model_copy(update={"closed_stops":["ed"],"enabled":["walk","metro"]})
    assert not any(j.involves_transit for j in calculate(config=config,max_walk=700))
    restricted=DEFAULTS.model_copy(update={"operating_hours":{"metro":(6,9)}})
    assert not any(s.mode=="metro" for r in calculate(config=restricted) for s in r.segments)


@pytest.mark.parametrize(("start", "end", "modes"), [
    ("ernakulam", "lulu", {"metro"}),
    ("mattancherry", "marine", {"water"}),
    ("es", "kk", {"metro", "water"}),
])
def test_typical_estimates_include_transit_across_kochi_after_hours(start, end, modes):
    network = demo_network()
    locations = {**network.stops, **{p.id: p for p in places()}}
    query = Search(pickup=locations[start], destination=locations[end], time_mode="estimate")
    routes, warnings = asyncio.run(search_routes(query, DEFAULTS, None, network, True, now=DAY.replace(hour=23)))
    assert not warnings
    transit = next(journey for journey in routes if modes <= {leg.mode for leg in journey.segments})
    assert any(len(journey.segments) == 1 and journey.segments[0].mode == "taxi" for journey in routes)
    assert transit.seconds == sum(leg.seconds + leg.wait_seconds + leg.transfer_seconds for leg in transit.segments)


def test_arrive_by_and_transfer_bounds():
    routes=calculate(time_mode="arrive")
    assert any(j.involves_transit for j in routes)
    for j in routes:
        assert j.arrival <= DAY
        assert j.seconds == sum(s.seconds+s.wait_seconds+s.transfer_seconds for s in j.segments)
    assert all(j.transfers==0 for j in calculate(max_transfers=0))
    assert all(j.walk_meters<=300 for j in calculate(max_walk=300))


def test_minimum_transfer_and_forbidden_stop_pairs():
    async def candidate_routes(forbidden):
        n=demo_network()
        n.patterns=[p for p in n.patterns if p.name in {"M1","W3"}]
        n.transfers["vy","wm"]=forbidden
        n.transfers["wm","vy"]=forbidden
        query=Search(pickup=place("ernakulam"),destination=n.stops["kk"],time=DAY,time_mode="depart",max_walk=1100)
        config=DEFAULTS.model_copy(update={"enabled":["walk","metro","water"], "closed_stops":["tk"]})
        return await search_routes(query,config,None,n,True)
    available,_=asyncio.run(candidate_routes(300))
    journey=next(j for j in available if {"metro","water"} <= {s.mode for s in j.segments})
    metro=next(s for s in journey.segments if s.mode=="metro")
    ferry=next(s for s in journey.segments if s.mode=="water")
    assert (ferry.departure-metro.arrival).total_seconds()>=300
    prohibited,_=asyncio.run(candidate_routes(None))
    assert not any({"metro","water"} <= {s.mode for s in j.segments} for j in prohibited)


def test_reversed_clock_and_disconnected_segments_are_rejected():
    routes=calculate()
    leg=routes[0].segments[0]
    start=int(leg.departure.timestamp())
    shifted=leg.model_copy(update={"origin":place("fort")})
    assert as_journey([Leg(leg,start,start+leg.seconds),Leg(shifted,start+leg.seconds,start+leg.seconds*2)]) is None
    assert as_journey([Leg(leg,start,start+leg.seconds)],start+1) is None


def test_fare_included_distance_rounding_and_links():
    fare=FareModel(minimum=30,included_km=1.5,per_km=15,distance_step_m=100,night_multiplier=1.5)
    assert estimate_fare(fare,1200,350,0,DAY)==30
    assert estimate_fare(fare,2500,600,0,DAY)==45
    assert estimate_fare(fare,1501,350,0,DAY)==31.5
    assert estimate_fare(fare,2500,600,0,DAY.replace(hour=23))==67.5
    assert not safe_link("metro","https://wa.me@evil.test/123")
    assert not safe_link("metro","javascript:alert(1)")
    assert not safe_link("metro","https://wa.me.evil.test/123")
    assert booking("bike",place("lulu"),place("fort"),DEFAULTS,True)[0].startswith("https://www.rapido.bike")


def test_station_access_prefers_walkable_distance_and_ignores_closed_stops():
    class StreetsWithCrossings:
        demo = True

        async def get(self, origin, destination, kind):
            meters = {"ed":1450, "ch":700}.get(destination.id)
            return Geometry(meters, meters, [], "Test walking geometry") if meters else None

    network = demo_network()
    pickup = Place(name="Near Edappally Junction", lat=10.023, lng=76.307)
    query = Search(pickup=pickup, destination=place("ernakulam"), time_mode="estimate")
    config = DEFAULTS.model_copy(update={"enabled":["walk", "metro"]})
    planner = Planner(query, config, StreetsWithCrossings(), network, DAY)
    planner.make_indexes()
    assert list(asyncio.run(planner.access(pickup, True)))==["ch","ed"]
    closed = Planner(query, config.model_copy(update={"closed_stops":["ch"]}), StreetsWithCrossings(), network, DAY)
    closed.make_indexes()
    assert list(asyncio.run(closed.access(pickup, True)))==["ed"]


@pytest.mark.parametrize("outbound", [True, False])
def test_airport_terminal_pin_prioritizes_car_keeps_metro_and_feeder_alternatives(outbound):
    terminal = place("airport").model_copy(update={"id": None, "name": "Map pin", "lng": 76.394})
    mall = place("lulu")
    pickup, destination = (terminal,mall) if outbound else (mall,terminal)
    query = Search(pickup=pickup, destination=destination, time_mode="estimate")
    routes, warnings = asyncio.run(search_routes(query, DEFAULTS, None, demo_network(), True, now=DAY))
    assert not warnings
    assert [leg.mode for leg in routes[0].segments] == ["taxi"]
    assert routes[0].wait_seconds == AIRPORT_CAR_WAIT
    assert not any(leg.mode in {"bike","rapido_auto","uber_auto"} for route in routes for leg in route.segments)
    feeder_route = next(route for route in routes if {"metro","bus"} <= {leg.mode for leg in route.segments})
    feeder = next(leg for leg in feeder_route.segments if leg.mode == "bus")
    assert {feeder.origin.id, feeder.destination.id} == {"al","feeder:cial"}
    assert feeder.fare == 80 and feeder.fare_confidence == "published"
    assert any({"metro","taxi"} <= {leg.mode for leg in route.segments} for route in routes)


def test_balanced_and_comfort_prefer_options_without_bikes():
    routes = calculate(time_mode="estimate", max_transfers=0)
    bike = next(route for route in routes if route.segments[0].mode=="bike")
    taxi = next(route for route in routes if route.segments[0].mode=="taxi")
    for preference in ("balanced", "comfort"):
        assert rank([bike,taxi],preference,"any",DEFAULTS)[0].id == taxi.id
    assert rank([bike,taxi],"fastest","any",DEFAULTS)[0].id == bike.id


def test_ranking_modes_and_missing_data():
    base=next(j for j in calculate() if len(j.segments)==1)
    from uuid import uuid4
    a=base.model_copy(update={"id":uuid4(),"fare":55,"seconds":1350,"walk_meters":300,"transfers":0})
    b=base.model_copy(update={"id":uuid4(),"fare":100,"seconds":800,"walk_meters":0,"transfers":0})
    c=base.model_copy(update={"id":uuid4(),"fare":25,"seconds":1900,"walk_meters":1600,"transfers":2})
    missing=base.model_copy(update={"id":uuid4(),"fare":None,"seconds":1100})
    broken=base.model_copy(update={"id":uuid4(),"seconds":0})
    data=[a,b,c,missing,broken]
    assert rank(data,"balanced","any",DEFAULTS)[0].id in {a.id,b.id}
    assert rank(data,"cheapest","any",DEFAULTS)[0].id==c.id
    assert rank(data,"fastest","any",DEFAULTS)[0].id==b.id
    assert rank(data,"comfort","any",DEFAULTS)[0].id==b.id
    ranked=rank(data,"balanced","any",DEFAULTS)
    assert ranked[-1].id==missing.id and ranked[-1].score is None and len(ranked)==4
    twin=b.model_copy(update={"id":uuid4(),"fare_confidence":"live"})
    pair=rank([b,twin],"balanced","any",DEFAULTS)
    assert pair[0].score==pair[1].score and {j.fare_confidence for j in pair}=={"demo","live"}
    free=a.model_copy(update={"id":uuid4(),"fare":0})
    assert rank([a,free],"cheapest","any",DEFAULTS)[0].id==free.id


def test_cheapest_ranks_the_lowest_fare_before_a_faster_route():
    base = calculate()[0]
    lower_fare = base.model_copy(update={"fare": 24, "seconds": 2460})
    faster = base.model_copy(update={"fare": 26, "seconds": 1800})

    ranked = rank([faster, lower_fare], "cheapest", "any", DEFAULTS)

    assert [route.fare for route in ranked] == [24, 26]


def test_google_invalid_route_does_not_create_live_geometry():
    async def verify():
        transport=httpx.MockTransport(lambda _request:httpx.Response(200,json={"routes":[{"duration":"0s","distanceMeters":3}]}))
        async with httpx.AsyncClient(transport=transport) as client:
            streets=Streets(client,False)
            a,b=await asyncio.gather(*(streets.get(place("fort"),place("lulu"),"DRIVE") for _ in range(2)))
            assert a is b is None
            assert len(streets.tasks)==1 and streets.failed
    asyncio.run(verify())
    with pytest.raises(ValueError):
        decode_polyline("~")
