import asyncio
import json
from urllib.parse import parse_qs, urlsplit

import httpx

from app import providers
from app.config import DEFAULTS
from app.schemas import Place


def test_valhalla_resolves_walk_geometry_without_credentials(monkeypatch):
    monkeypatch.setattr(providers,"VALHALLA_URL","https://valhalla.example.test")
    def response(req):
        assert req.method=="POST" and req.url.path=="/route"
        assert json.loads(req.content)["costing"]=="pedestrian"
        return httpx.Response(200,json={"trip":{"summary":{"length":.8,"time":640},
            "legs":[{"shape":"_wk_R_|jopCo}@_vJ"}]}})
    async def verify():
        async with httpx.AsyncClient(transport=httpx.MockTransport(response)) as client:
            start=Place(name="Start",lat=9.968,lng=76.29)
            end=Place(name="End",lat=9.969,lng=76.296)
            result=await providers.Streets(client,False).get(start,end,"WALK")
            assert result.meters==800 and result.seconds==640
            assert result.path==[(9.968,76.29),(9.969,76.296)]
    asyncio.run(verify())


def test_documented_external_handoffs(monkeypatch):
    monkeypatch.setattr(providers,"UBER_ID","public-client-id")
    a=Place(name="Pickup",lat=9.96,lng=76.26)
    b=Place(name="Drop",lat=9.99,lng=76.32)
    uber,label=providers.booking("taxi",a,b,DEFAULTS)
    assert urlsplit(uber).hostname=="m.uber.com" and "drop[0]" in parse_qs(urlsplit(uber).query)
    assert label=="Open Uber"
    assert providers.booking("metro",a,b,DEFAULTS)[1]=="Book Metro Ticket on WhatsApp"
    rapido,label=providers.booking("bike",a,b,DEFAULTS)
    assert urlsplit(rapido).hostname=="www.rapido.bike" and not urlsplit(rapido).query
    assert label=="Open Rapido"


def test_metro_uses_whatsapp_in_both_modes_and_replaces_legacy_ticket_urls():
    default=("https://wa.me/919188957488?text=Hi","Book Metro Ticket on WhatsApp")
    legacy=DEFAULTS.model_copy(update={"booking_links":{"metro":"https://metro.ondc.tech/kochi/"}})
    whatsapp="https://api.whatsapp.com/send?phone=919188957488&text=Hi"
    configured=DEFAULTS.model_copy(update={"booking_links":{"metro":whatsapp}})
    assert providers.safe_link("metro","https://metro.ondc.tech/kochi/") is None
    assert providers.safe_link("metro","https://wa.me/settings") is None
    for demo in (True,False):
        assert providers.booking("metro",None,None,legacy,demo)==default
        assert providers.booking("metro",None,None,configured,demo)==(whatsapp,default[1])
