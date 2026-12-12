import asyncio

import httpx

from app import place_search


def test_offline_catalogue_covers_named_streets_neighbourhoods_and_hospitals(monkeypatch):
    monkeypatch.setattr(place_search,"PHOTON_URL","")
    async def check():
        hospital = await place_search.demo_search(None,"Lisie Hos")
        neighbourhood = await place_search.demo_search(None,"Panampilly Nag")
        road = await place_search.demo_search(None,"Mahatma Gandhi Road")
        assert hospital[0].name=="Lisie Hospital"
        assert neighbourhood[0].name=="Panampilly Nagar"
        assert road[0].name=="Mahatma Gandhi Road"
        assert all(item.place and item.source in {"osm","overture"} for item in hospital+neighbourhood+road)
        assert len(await place_search.demo_search(None,"Hospital"))<=20
    asyncio.run(check())


def test_online_suggestions_resolve_coordinates_and_reject_invalid_results(monkeypatch):
    monkeypatch.setattr(place_search,"PHOTON_URL","https://example.test")
    def response(request):
        assert request.url.params["bbox"]==place_search.BOUNDS
        return httpx.Response(200,json={"features":[
            {"geometry":{"coordinates":[76.3882,10.0876]},"properties":{"osm_id":12,"osm_type":"W","name":"Photon Test Clinic","city":"Aluva"}},
            {"geometry":{"coordinates":[77,11]},"properties":{"osm_id":13,"name":"Out of area"}},
            {"properties":{"name":"Missing geometry"}},
        ]})
    async def check():
        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
            results = await place_search.demo_search(client,"Photon Test Clinic")
            assert len(results)==1
            assert (results[0].name,results[0].place.lat,results[0].source)==("Photon Test Clinic",10.0876,"osm")
    asyncio.run(check())


def test_offline_fallback_survives_geocoder_outage(monkeypatch):
    monkeypatch.setattr(place_search,"PHOTON_URL","https://example.test")
    async def check():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _: httpx.Response(503))) as client:
            results = await place_search.demo_search(client,"Subhash Park")
            assert results[0].name=="Subhash Bose Park"
    asyncio.run(check())


def test_business_and_accommodation_queries_return_named_mapped_places(monkeypatch):
    monkeypatch.setattr(place_search,"PHOTON_URL","")
    async def check():
        for query, category in (
            ("hostels in Kakkanad","hostel"), ("flats in Kakkanad","apartment"),
            ("buildings in Kalamassery","building"), ("shops in Edapally","shop"),
            ("hotels near Cochin Airport","hotel"), ("restaurants in Tripunithura","restaurant"),
            ("coffee shops near Fort Kochi","cafe"),
        ):
            matches = await place_search.demo_search(None,query)
            assert len(matches)>=3, query
            assert all(item.place and item.id in place_search.catalogue_ids() for item in matches), query
            assert any(category in place_search.normalize(item.area) for item in matches[:5]), query
        named = await place_search.demo_search(None,"Backpackers Hostel")
        assert (named[0].name,named[0].source)==("Backpackers Hostel","overture")
        airport = await place_search.demo_search(None,"Cochin International Airport")
        exact_airport = [item.id for item in airport if item.name.casefold()=="cochin international airport"]
        assert exact_airport==["airport"]
    asyncio.run(check())
