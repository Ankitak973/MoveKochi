import asyncio
from uuid import uuid4

from fastapi import Header
from fastapi.testclient import TestClient

from app import main
from app.config import DEFAULTS
from app.routing import search_routes
from app.schemas import Search
from app.transit import demo_network, places


def test_combined_transit_and_route_filters():
    network=demo_network()
    pickup=next(place for place in places() if place.id=="ernakulam")
    query=Search(pickup=pickup,destination=network.stops["kk"],time_mode="estimate",
                 required_modes=["metro","water"],objective="walking",avoid_modes=["bike"])
    routes,_=asyncio.run(search_routes(query,DEFAULTS,None,network,True))
    assert routes
    for route in routes:
        modes={leg.mode for leg in route.segments}
        assert {"metro","water"}<=modes and "bike" not in modes
    assert routes[0].walk_meters==min(route.walk_meters for route in routes)
    over_budget=query.model_copy(update={"budget":0})
    assert not asyncio.run(search_routes(over_budget,DEFAULTS,None,network,True))[0]


def test_commute_crud_is_private_and_schedules_are_validated(database):
    def user(authorization:str=Header()):
        return authorization.removeprefix("Bearer ")
    main.app.dependency_overrides[main.get_user]=user
    a={"Authorization":"Bearer first"}
    b={"Authorization":"Bearer second"}
    commute={"id":str(uuid4()),"name":"Office","pickup":{"id":"google-test","source":"google"},
             "destination":{"name":"Work","lat":10.04,"lng":76.35},
             "schedule":{"days":[0,1,2,3,4],"departure":"08:30","arrival":"09:30","reminder":15}}
    try:
        with TestClient(main.app) as client:
            target="/api/users/commutes"
            assert client.put(target,json=commute,headers=a).status_code==200
            bad={**commute,"schedule":{**commute["schedule"],"days":[8]}}
            assert client.put(target,json=bad,headers=a).status_code==422
            commute["name"]="Weekday office"
            assert client.put(target,json=commute,headers=a).status_code==200
            records=client.get(target,headers=a).json()
            assert len(records)==1 and records[0]["name"]=="Weekday office"
            assert records[0]["schedule"]["reminder"]==15
            assert client.get(target,headers=b).json()==[]
            assert client.delete(f"{target}/{commute['id']}",headers=b).status_code==204
            assert client.get(target,headers=a).json()==records
            assert client.delete(f"{target}/{commute['id']}",headers=a).status_code==204
            assert client.get(target,headers=a).json()==[]
    finally:
        main.app.dependency_overrides.clear()
