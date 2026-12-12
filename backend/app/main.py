import asyncio
import logging
import os
import secrets
from collections import Counter, OrderedDict
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from threading import RLock
from time import monotonic
from uuid import UUID, uuid4

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import delete, select, text
from sqlalchemy.exc import SQLAlchemyError

from . import storage
from .config import DEFAULTS, IST, MODE, TRIP_MODES, TRIP_TRANSIT_MODES, UBER_ID, VALHALLA_URL
from .place_search import catalogue_ids, demo_search
from .providers import estimate_fare, metro_ticket_url, safe_link
from .ranking import rank
from .routing import airport_trip, search_routes
from .schemas import Compare, Configuration, Journey, Place, Prediction, Preferences, SavedCommute, SavedPlace, SaveJourney, Search, SearchResult
from .transit import get_network, places, transport_map

log = logging.getLogger(__name__)
TOKEN = HTTPBearer(auto_error=False)
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON = os.getenv("SUPABASE_ANON_KEY", "")
ADMIN_TOKEN = os.getenv("MOVEKOCHI_ADMIN_TOKEN", "")
ADMIN_USERS = set(os.getenv("SUPABASE_ADMIN_USER_IDS", "").split(",")) - {""}
SEARCHES = OrderedDict()
SEARCH_LOCK = RLock()
LIMITS = OrderedDict()
USAGE = Counter()
SEARCH_CONCURRENCY = asyncio.Semaphore(6)
SEARCH_TTL = 30 * 60


@asynccontextmanager
async def lifespan(app):
    storage.initialize()
    get_network()
    async with httpx.AsyncClient(timeout=httpx.Timeout(3.5, connect=2), limits=httpx.Limits(max_connections=40)) as client:
        app.state.http = client
        yield


app = FastAPI(title="MoveKochi API", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=os.getenv("FRONTEND_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(","),
                   allow_methods=["GET","POST","PUT","DELETE"], allow_headers=["Authorization","Content-Type"])


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/"):
        name = "search" if path == "/api/routes/search" else ("locations" if path.startswith("/api/locations") else "other")
        now = int(monotonic() // 60)
        ip = request.client.host if request.client else "local"
        key = now, ip, name
        LIMITS[key] = LIMITS.get(key, 0) + 1
        while LIMITS and (len(LIMITS) > 10000 or next(iter(LIMITS))[0] < now - 1):
            LIMITS.popitem(last=False)
        if LIMITS.get(key, 0) > {"search":20,"locations":85,"other":120}[name]:
            return JSONResponse({"detail":"Too many requests. Try again in a minute."},status_code=429,headers={"Retry-After":"60"})
        USAGE[name] += 1
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(SQLAlchemyError)
def database_error(request, exc):
    log.error("Database operation failed (%s)", type(exc).__name__)
    return JSONResponse({"detail":"MoveKochi storage is temporarily unavailable."}, status_code=503)


def cfg():
    return storage.get_config(DEFAULTS)


async def get_user(request: Request, auth: HTTPAuthorizationCredentials | None = Depends(TOKEN)):
    if not auth:
        raise HTTPException(401, "Sign in to use your MoveKochi account.")
    if not SUPABASE_URL or not SUPABASE_ANON:
        raise HTTPException(503, "Account sign-in has not been configured.")
    try:
        response = await request.app.state.http.get(f"{SUPABASE_URL}/auth/v1/user",
                            headers={"apikey":SUPABASE_ANON,"Authorization":f"Bearer {auth.credentials}"})
        response.raise_for_status()
        return str(UUID(response.json()["id"]))
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (401,403):
            raise HTTPException(401, "Session expired. Please sign in again.") from exc
        raise HTTPException(503, "Account verification is temporarily unavailable.") from exc
    except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(503, "Account verification is temporarily unavailable.") from exc


async def optional_user(request: Request, auth: HTTPAuthorizationCredentials | None = Depends(TOKEN)):
    return await get_user(request,auth) if auth else None


async def admin(request: Request, auth: HTTPAuthorizationCredentials | None = Depends(TOKEN)):
    if ADMIN_TOKEN and auth and secrets.compare_digest(auth.credentials,ADMIN_TOKEN):
        return "admin-token"
    if auth and ADMIN_USERS:
        user = await get_user(request,auth)
        if user in ADMIN_USERS:
            return user
    raise HTTPException(403, "Administrator access required.")


@app.get("/api/health")
def health():
    with storage.transaction() as db:
        db.execute(text("SELECT 1"))
    return {"status":"ok","mode":MODE,"accounts":bool(SUPABASE_URL and SUPABASE_ANON)}


@app.get("/api/locations/popular", response_model=list[Place])
def popular():
    return list(places())[:8]


@app.get("/api/locations/autocomplete", response_model=list[Prediction])
async def suggestions(request: Request, q: str = Query(min_length=1,max_length=160),
                      session: str = Query(default="",max_length=48,pattern=r"^[a-zA-Z0-9_-]*$")):
    try:
        return await demo_search(request.app.state.http,q)
    except (httpx.HTTPError,ValueError,TypeError,KeyError) as exc:
        log.warning("Location autocomplete unavailable (%s)",type(exc).__name__)
        raise HTTPException(502,"Location suggestions are temporarily unavailable.") from exc


@app.get("/api/locations/map-points", response_model=list[Place])
async def map_points(request: Request, q: str = Query(min_length=1,max_length=160)):
    matches = await demo_search(request.app.state.http,q)
    return [item.place for item in matches if item.place]


@app.get("/api/locations/details", response_model=Place)
def detail(id: str = Query(min_length=1,max_length=250)):
    place = catalogue_ids().get(id)
    if not place:
        raise HTTPException(404,"Place not found.")
    return place


def trim_cache():
    now = monotonic()
    while SEARCHES and (len(SEARCHES) > 300 or next(iter(SEARCHES.values()))[0] < now - SEARCH_TTL):
        SEARCHES.popitem(last=False)


def lookup(key,user=None):
    with SEARCH_LOCK:
        trim_cache()
        entry = SEARCHES.get(key)
    if not entry:
        raise HTTPException(404,"This search has expired. Run it again to refresh your routes.")
    if entry[2] and user!=entry[2]:
        raise HTTPException(404,"Journey search not found.")
    return entry[1]


def cached_route(search_id,journey_id,user=None):
    found = next((route for route in lookup(search_id,user).routes if route.id == journey_id),None)
    if not found:
        raise HTTPException(404,"Journey not found.")
    return found


def record_search(result, query, user):
    catalogue = {p.id:p.name for p in places()}
    with storage.transaction() as db:
        db.add(storage.SearchEvent(id=str(result.id),success=bool(result.routes),result_count=len(result.routes),
               pickup=catalogue.get(query.pickup.id),destination=catalogue.get(query.destination.id),warnings=result.warnings))
        if user and result.routes:
            record_history(db,user,result.id,query.pickup,query.destination)


@app.post("/api/routes/search", response_model=SearchResult)
async def search(request: Request, query: Search, config: Configuration = Depends(cfg),
                 user: str | None = Depends(optional_user)):
    if SEARCH_CONCURRENCY.locked():
        raise HTTPException(503,"The planner is busy. Please try again in a moment.")
    async with SEARCH_CONCURRENCY:
        routes, warnings = await search_routes(query,config,request.app.state.http)
    unavailable = query.direct_walk == "unavailable" and not any(
        len(route.segments)==1 and route.segments[0].mode=="walk" for route in routes
    )
    result = SearchResult(id=uuid4(),mode=MODE,routes=routes,warnings=warnings,airport_transfer=airport_trip(query),
                          walking_directions_unavailable=unavailable,objective=query.objective)
    if not routes and not warnings:
        result.warnings.append("No airport route estimate is available for these locations." if result.airport_transfer
                               else "No suitable routes found. Allow more walking or transfers in your preferences.")
    await run_in_threadpool(record_search,result,query,user)
    with SEARCH_LOCK:
        SEARCHES[result.id] = monotonic(), result, user
        trim_cache()
    return result


@app.post("/api/routes/compare", response_model=SearchResult)
def compare(query: Compare, config: Configuration = Depends(cfg),user: str | None = Depends(optional_user)):
    result = lookup(query.search_id,user)
    ranked = rank(result.routes,query.preference,query.priority,config,airport=result.airport_transfer,
                  objective=result.objective if not query.journey_ids and query.preference=="balanced" else None)
    selection = set(query.journey_ids)
    if selection and not selection <= {r.id for r in ranked}:
        raise HTTPException(404,"One or more journeys are unavailable.")
    return result.model_copy(update={"routes":[r for r in ranked if not selection or r.id in selection]})


@app.get("/api/journeys/{journey_id}", response_model=Journey)
def journey(journey_id: UUID, search_id: UUID,user: str | None = Depends(optional_user)):
    return cached_route(search_id,journey_id,user)


@app.post("/api/journeys/{journey_id}/select",status_code=204)
def selected(journey_id: UUID, search_id: UUID,user: str | None = Depends(optional_user)):
    item = cached_route(search_id,journey_id,user)
    with storage.transaction() as db:
        db.execute(storage.insert_row(storage.Selection).values(search_id=str(search_id),journey_id=str(journey_id),
                   modes=sorted({leg.mode for leg in item.segments})).on_conflict_do_nothing())
    return Response(status_code=204)


def compact_place(place):
    if place.source=="google" and place.id:
        return {"id":place.id,"source":"google"}
    return place.model_dump()


@app.get("/api/users/commutes",response_model=list[SavedCommute])
def list_commutes(user: str = Depends(get_user)):
    with storage.transaction() as db:
        return list(db.scalars(select(storage.Commute.data).where(storage.Commute.user_id==user)))


@app.put("/api/users/commutes",response_model=SavedCommute)
def save_commute(item: SavedCommute,user: str = Depends(get_user)):
    values=item.model_dump(mode="json")
    values.update(pickup=compact_place(item.pickup),destination=compact_place(item.destination))
    with storage.transaction() as db:
        storage.ensure_profile(db,user)
        db.execute(storage.insert_row(storage.Commute).values(user_id=user,id=str(item.id),data=values)
                   .on_conflict_do_update(index_elements=["user_id","id"],set_={"data":values}))
    return values


@app.delete("/api/users/commutes/{commute_id}",status_code=204)
def delete_commute(commute_id: UUID,user: str = Depends(get_user)):
    with storage.transaction() as db:
        db.execute(delete(storage.Commute).where(storage.Commute.user_id==user,storage.Commute.id==str(commute_id)))
    return Response(status_code=204)


def record_history(db,user,search_id,pickup,destination):
    storage.ensure_profile(db,user)
    db.execute(storage.insert_row(storage.RecentJourney).values(user_id=user,journey_id=str(search_id),data={
        "pickup":compact_place(pickup),"destination":compact_place(destination),
    }).on_conflict_do_nothing(index_elements=["user_id","journey_id"]))


@app.post("/api/journeys/save",status_code=204)
def save_journey(query: SaveJourney,user: str = Depends(get_user)):
    item = cached_route(query.search_id,query.journey_id,user)
    with storage.transaction() as db:
        record_history(db,user,query.search_id,item.segments[0].origin,item.segments[-1].destination)
    return Response(status_code=204)


@app.get("/api/journeys/saved/list")
def saved_journeys(user: str = Depends(get_user)):
    with storage.transaction() as db:
        rows = db.scalars(select(storage.RecentJourney).where(storage.RecentJourney.user_id == user)
                          .order_by(storage.RecentJourney.created_at.desc(),storage.RecentJourney.journey_id).limit(30))
        return [{**row.data,"id":row.journey_id,"created_at":row.created_at.replace(tzinfo=row.created_at.tzinfo or UTC)}
                for row in rows]


@app.delete("/api/journeys/history/{entry_id}",status_code=204)
@app.delete("/api/journeys/history",status_code=204)
def delete_history(entry_id: UUID | None = None,user: str = Depends(get_user)):
    statement=delete(storage.RecentJourney).where(storage.RecentJourney.user_id==user)
    with storage.transaction() as db:
        db.execute(statement.where(storage.RecentJourney.journey_id==str(entry_id)) if entry_id else statement)
    return Response(status_code=204)


@app.post("/api/journeys/history/{entry_id}/complete",status_code=204)
def complete_history(entry_id: UUID,user: str = Depends(get_user)):
    with storage.transaction() as db:
        row=db.get(storage.RecentJourney,(user,str(entry_id)),with_for_update=True)
        if not row:
            raise HTTPException(404,"Journey history entry not found.")
        row.data={**row.data,"completed_at":datetime.now(UTC).isoformat()}
    return Response(status_code=204)

@app.get("/api/users/preferences",response_model=Preferences)
def user_preferences(user: str = Depends(get_user)):
    with storage.transaction() as db:
        row = db.get(storage.UserPreferences,user)
        return row.data if row else Preferences()


@app.put("/api/users/preferences",response_model=Preferences)
def update_preferences(prefs: Preferences,user: str = Depends(get_user)):
    with storage.transaction() as db:
        storage.ensure_profile(db,user)
        values = prefs.model_dump()
        db.execute(storage.insert_row(storage.UserPreferences).values(user_id=user,data=values)
                   .on_conflict_do_update(index_elements=["user_id"],set_={"data":values}))
    return prefs


@app.get("/api/users/places")
def saved_places(user: str = Depends(get_user)):
    with storage.transaction() as db:
        return [{"label":r.label,"place":r.data} for r in db.scalars(select(storage.SavedLocation)
                .where(storage.SavedLocation.user_id == user).order_by(storage.SavedLocation.label).limit(50))]


@app.put("/api/users/places",status_code=204)
def update_place(item: SavedPlace,user: str = Depends(get_user)):
    with storage.transaction() as db:
        storage.ensure_profile(db,user)
        values = compact_place(item.place)
        db.execute(storage.insert_row(storage.SavedLocation).values(user_id=user,label=item.label,data=values)
                   .on_conflict_do_update(index_elements=["user_id","label"],set_={"data":values}))
        if item.previous_label and item.previous_label!=item.label:
            db.execute(delete(storage.SavedLocation).where(storage.SavedLocation.user_id==user,
                                                          storage.SavedLocation.label==item.previous_label))
    return Response(status_code=204)


@app.delete("/api/users/places/{label}",status_code=204)
def delete_place(label: str,user: str = Depends(get_user)):
    with storage.transaction() as db:
        db.execute(delete(storage.SavedLocation).where(storage.SavedLocation.user_id == user,storage.SavedLocation.label == label))
    return Response(status_code=204)


def transport(mode):
    network = get_network()
    patterns = [p for p in network.patterns if p.mode == mode]
    keys = sorted({key for p in patterns for key in p.stops})
    return {"source":network.sources.get(mode),"stops":[network.stops[key] for key in keys],
            "routes":[{"name":p.name,"stops":p.stops,"trips":len(p.runs)} for p in patterns]}


@app.get("/api/transport/map")
def map_transit():
    return transport_map()


@app.get("/api/transport/metro/tickets", response_class=RedirectResponse)
def metro_tickets(config: Configuration = Depends(cfg)):
    return RedirectResponse(metro_ticket_url(config))


@app.get("/api/transport/metro/stations")
def metro_stations():
    return transport("metro")["stops"]


@app.get("/api/transport/metro/routes")
def metro_routes():
    return transport("metro")


@app.get("/api/transport/metro/schedules")
def metro_schedules():
    network = get_network()
    return {"source":network.sources.get("metro"),"services":{k:v for k,v in network.services.items() if k.startswith("metro:") or k=="demo"},
            "routes":[{"name":p.name,"origin":p.stops[0],"terminus":p.stops[-1],
                       "departures":[{"service":r.service,"seconds_after_midnight":r.departures[0]} for r in p.runs]}
                      for p in network.patterns if p.mode=="metro"]}


@app.get("/api/transport/water-metro")
def water():
    return transport("water")


@app.get("/api/transport/bus/routes")
def buses():
    return transport("bus")


@app.get("/api/transport/bus/stops")
def bus_stops():
    return transport("bus")["stops"]


@app.get("/api/fares/estimate")
def fares(mode: str, meters: int = Query(ge=0,le=100000), seconds: int = Query(ge=0,le=30000),
          wait_seconds: int = Query(default=0,ge=0,le=3600), config: Configuration = Depends(cfg)):
    if mode not in TRIP_MODES or mode not in config.fares:
        raise HTTPException(404,"No fare estimate model is configured for this mode.")
    return {"fare":estimate_fare(config.fares[mode],meters,seconds,wait_seconds,datetime.now(IST)),
            "currency":"INR","confidence":"demo" if MODE=="demo" else "estimated",
            "source":config.fare_sources.get(mode,"MoveKochi indicative fare model")}


@app.get("/api/providers/status")
def status():
    sources = {mode: dict(value) for mode, value in get_network().sources.items()}
    today = datetime.now(IST).strftime("%Y%m%d")
    for source in sources.values():
        if source.get("valid_to") and source["valid_to"] < today:
            source["status"] = "expired"
    return {"mode":MODE,"street_routing":"Valhalla" if VALHALLA_URL and MODE=="live" else "illustrative",
            "uber":"coordinate handoff configured" if UBER_ID else "web handoff only","rapido":"official website handoff",
            "transit":{mode:sources.get(mode,{"status":"missing"}) for mode in sorted(TRIP_TRANSIT_MODES)}}


@app.get("/api/admin")
def dashboard(actor: str = Depends(admin),config: Configuration = Depends(cfg)):
    return {"metrics":storage.metrics(),"configuration":config,"providers":status(),"api_usage_since_start":dict(USAGE)}


@app.put("/api/admin/configuration",response_model=Configuration)
def update_config(config: Configuration,actor: str = Depends(admin)):
    if any(not safe_link(mode,url) for mode,url in config.booking_links.items()):
        raise HTTPException(422,"Booking links must use approved provider HTTPS sites.")
    storage.save_config(config,DEFAULTS,actor)
    return config
