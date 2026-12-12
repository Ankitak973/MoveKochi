import httpx
from fastapi.testclient import TestClient

from app import main
from app.config import DEFAULTS


def test_full_api_and_admin(database,monkeypatch):
    monkeypatch.setattr(main,"ADMIN_TOKEN","test-admin")
    query={"pickup":{"name":"Ernakulam Junction","lat":9.96755,"lng":76.29170,"id":"ernakulam"},
           "destination":{"name":"LuLu Mall","lat":10.02713,"lng":76.30842,"id":"lulu"},
           "time_mode":"depart","time":"2026-12-05T10:00:00+05:30"}
    headers={"Authorization":"Bearer test-admin"}
    with TestClient(main.app) as client:
        assert client.get("/api/health").json()["mode"]=="demo"
        assert client.get("/api/locations/autocomplete?q=LuLu").json()[0]["id"]=="lulu"
        assert client.get("/api/locations/details?id=lulu").status_code==200
        assert client.get("/api/admin").status_code==403
        assert client.get("/api/users/preferences").status_code==401
        assert client.post("/api/routes/search",json={**query,"pickup":query["destination"]}).status_code==422
        response=client.post("/api/routes/search",json=query)
        assert response.status_code==200
        data=response.json()
        routes=data["routes"]
        assert len(routes)>=5
        rerank=client.post("/api/routes/compare",json={"search_id":data["id"],"preference":"fastest"}).json()
        assert {j["id"] for j in rerank["routes"]}=={j["id"] for j in routes}
        journey_id=routes[0]["id"]
        assert client.get(f"/api/journeys/{journey_id}",params={"search_id":data["id"]}).json()["id"]==journey_id
        assert client.post(f"/api/journeys/{journey_id}/select",params={"search_id":data["id"]}).status_code==204
        assert client.post(f"/api/journeys/{journey_id}/select",params={"search_id":data["id"]}).status_code==204
        metrics=client.get("/api/admin",headers=headers).json()["metrics"]
        assert metrics["total_searches"]==1 and metrics["success_rate"]==100
        config=DEFAULTS.model_dump()
        assert client.put("/api/admin/configuration",headers=headers,json={**config,"booking_links":{"metro":"https://example.com/"}}).status_code==422
        assert client.put("/api/admin/configuration",headers=headers,json={**config,"closed_stops":["ed"]}).status_code==200
        assert len(client.get("/api/admin",headers=headers).json()["metrics"]["audits"])==1

def test_missing_place_and_verified_map_layers(database):
    with TestClient(main.app) as client:
        assert client.get("/api/locations/details?id=invalid").status_code==404
        layers=client.get("/api/transport/map").json()
        assert len(layers["metro"]["places"])==25
        assert len(layers["water"]["places"])==12
        assert len(layers["metro"]["lines"][0]["path"])>100
        assert not layers["bus"]["lines"]


def test_configured_accounts_are_isolated(database,monkeypatch):
    from fastapi import Header
    def user(authorization: str = Header()):
        return authorization.removeprefix("Bearer ")
    main.app.dependency_overrides[main.get_user]=user
    a={"Authorization":"Bearer test-a"}
    b={"Authorization":"Bearer test-b"}
    place={"name":"LuLu Mall","lat":10.02713,"lng":76.30842,"id":"lulu"}
    monkeypatch.setattr(main,"MODE","live")
    try:
        with TestClient(main.app) as client:
            assert client.put("/api/users/places",json={"label":"Home","place":place},headers=a).status_code==204
            assert client.put("/api/users/places",json={"label":"Work","place":{**place,"source":"google","id":"google123"}},headers=a).status_code==204
            places=client.get("/api/users/places",headers=a).json()
            assert [p["label"] for p in places]==["Home","Work"]
            assert places[0]["place"]["lat"]==place["lat"]
            assert places[1]["place"]=={"id":"google123","source":"google"}
            assert client.get("/api/users/places",headers=b).json()==[]
            assert client.put("/api/users/preferences",json={"preference":"comfort"},headers=a).json()["preference"]=="comfort"
            assert client.get("/api/users/preferences",headers=b).json()["preference"]=="balanced"
            assert client.delete("/api/users/places/Home",headers=b).status_code==204
            assert len(client.get("/api/users/places",headers=a).json())==2
    finally:
        main.app.dependency_overrides.clear()


def test_authenticated_searches_create_private_history(database,monkeypatch):
    users={"test-a":"10000000-0000-4000-8000-000000000001","test-b":"10000000-0000-4000-8000-000000000002"}
    async def user_response(url,headers):
        token=headers["Authorization"].removeprefix("Bearer ")
        return httpx.Response(200 if token in users else 401,json={"id":users.get(token)},request=httpx.Request("GET",url))
    monkeypatch.setattr(main,"SUPABASE_URL","https://move-auth.example.test")
    monkeypatch.setattr(main,"SUPABASE_ANON","test-public-key")
    pickup={"name":"A Google address","lat":10.024,"lng":76.323,"id":"sample-google-id","source":"google"}
    drop={"name":"Nearby destination","lat":10.025,"lng":76.327}
    query={"pickup":pickup,"destination":drop,"time_mode":"estimate"}
    a={"Authorization":"Bearer test-a"}
    b={"Authorization":"Bearer test-b"}
    history="/api/journeys/saved/list"
    with TestClient(main.app) as client:
        monkeypatch.setattr(main.app.state.http,"get",user_response)
        guest=client.post("/api/routes/search",json=query)
        assert guest.status_code==200
        assert client.get(history,headers=a).json()==[]
        assert client.post("/api/routes/search",json=query,headers={"Authorization":"Bearer invalid"}).status_code==401
        first=client.post("/api/routes/search",json=query,headers=a).json()
        second=client.post("/api/routes/search",json=query,headers=a).json()
        rows=client.get(history,headers=a).json()
        assert [row["id"] for row in rows]==[second["id"],first["id"]]
        assert rows[0]["pickup"]=={"id":"sample-google-id","source":"google"}
        assert rows[0]["destination"]["name"]==drop["name"]
        assert rows[0]["created_at"].endswith(("Z","+00:00"))
        assert client.post("/api/journeys/save",json={"search_id":first["id"],"journey_id":first["routes"][0]["id"]},headers=a).status_code==204
        assert client.get(history,headers=a).json()==rows
        assert client.get(history,headers=b).json()==[]
        assert client.get(history).status_code==401
        assert client.post("/api/routes/compare",json={"search_id":first["id"]},headers=b).status_code==404
        assert client.post("/api/routes/compare",json={"search_id":first["id"]},headers=a).status_code==200
        assert client.post(f"/api/journeys/history/{first['id']}/complete",headers=b).status_code==404
        assert client.post(f"/api/journeys/history/{first['id']}/complete",headers=a).status_code==204
        assert client.get(history,headers=a).json()[-1]["completed_at"]
        assert client.delete(f"/api/journeys/history/{first['id']}",headers=a).status_code==204
        assert [row["id"] for row in client.get(history,headers=a).json()]==[second["id"]]
        assert client.delete("/api/journeys/history",headers=a).status_code==204
        assert client.get(history,headers=a).json()==[]
