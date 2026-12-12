"""Kochi place catalogue and credential-free search adapter."""
import json
import logging
import os
import re
import unicodedata
from collections import OrderedDict
from functools import lru_cache
from time import monotonic

import httpx
from pydantic import ValidationError

from .config import ROOT
from .schemas import Place, Prediction
from .transit import get_network, places

log = logging.getLogger(__name__)
PHOTON_URL = os.getenv("PHOTON_URL","").rstrip("/")
BOUNDS = "75.9,9.75,76.65,10.35"
MAX_RESULTS = 20
LOCAL = ROOT / "data/place_catalogue.json"
OVERTURE = ROOT / "data/overture_place_catalogue.json"
CACHE: OrderedDict[str, tuple[float, list[Prediction]]] = OrderedDict()
SEARCH_ALIASES = {
    "hostels":"hostel", "dorms":"hostel", "dormitory":"hostel", "dormitories":"hostel", "pgs":"pg",
    "apartments":"apartment", "flats":"apartment", "flat":"apartment",
    "buildings":"building", "shops":"shop", "stores":"shop", "store":"shop",
    "hotels":"hotel", "restaurants":"restaurant", "cafes":"cafe", "coffeehouses":"cafe",
    "accommodation":"lodging", "guesthouses":"guesthouse",
    "offices":"office", "malls":"mall", "parks":"park", "supermarkets":"supermarket",
    "cochin":"kochi", "edapally":"edappally", "edapalli":"edappally", "edappalli":"edappally",
    "kakanad":"kakkanad", "tripunittura":"tripunithura", "thripunithura":"tripunithura",
}
NON_WORD_ASCII = re.compile(r"[^a-z0-9]+")


def normalize(text):
    text = unicodedata.normalize("NFKC",text).casefold().replace("’","").replace("'","")
    if text.isascii():
        return NON_WORD_ASCII.sub(" ",text).strip()
    text = "".join(
        "".join(part for part in unicodedata.normalize("NFD",char) if not unicodedata.combining(part))
        if not char.isascii() and "LATIN" in unicodedata.name(char,"") else char for char in text
    )
    return " ".join("".join(ch if unicodedata.category(ch)[0] in "LNM" else " " for ch in text).split())


def search_terms(text):
    return tuple(SEARCH_ALIASES.get(word,word) for word in text.split())


@lru_cache(maxsize=1)
def catalogue():
    entries = [(p,normalize(p.area)) for p in (*places(), *get_network().stops.values())]
    for path,source in ((LOCAL,"osm"),(OVERTURE,"overture")):
        for pid,name,lat,lng,area,other in json.loads(path.read_text()):
            place = Place(id=pid, name=name, area=area, lat=lat, lng=lng, source=source)
            entries.append((place,normalize(f"{other} {area}")))
    return entries


@lru_cache(maxsize=1)
def catalogue_ids():
    return {place.id:place for place,_ in catalogue()}


def prediction(place):
    return Prediction(id=place.id,name=place.name,area=place.area,place=place,source=place.source)


@lru_cache(maxsize=1)
def search_index():
    rows = []
    for place,keywords in catalogue():
        name = " ".join(search_terms(normalize(place.name)))
        category = search_terms(normalize(place.area.split(" · ",1)[0]))
        name_words = tuple(name.split())
        terms = set((*name_words,*search_terms(keywords),*category))
        if "hostel" in category or "hostel" in name_words:
            terms.update(("pg","lodging"))
        if "hotel" in category:
            terms.add("lodging")
        if category == ("guest","house"):
            terms.update(("guesthouse","lodging"))
        if "cafe" in category:
            terms.add("coffee")
        if "apartment" in category or "apartment" in name_words:
            terms.add("building")
        rows.append((place,name,category,name_words,terms))
    return rows


def matches_words(words, terms):
    return all(word in terms or any(term.startswith(word) for term in terms) for word in words)


@lru_cache(maxsize=384)
def local_search(query):
    if not query:
        return []
    query = " ".join(search_terms(query))
    subject, separator, vicinity = query.replace("close to ","near ").partition(" near ")
    if not separator:
        subject, separator, vicinity = query.partition(" in ")
    anchor = None
    if separator and subject and vicinity:
        if vicinity != "kochi":
            candidates = [row for row in search_index() if row[1]==vicinity]
            closest = min(candidates,key=lambda row:(
                row[0].source not in {"catalogue","transit"},
                not bool(set(row[2]) & {"neighbourhood","locality","town","village","city","suburb"}),
                (row[0].lat-9.99)**2+(row[0].lng-76.29)**2),default=None)
            anchor = closest[0] if closest else None
    else:
        subject,vicinity = query,""
    words = tuple(word for word in subject.split() if word != "kochi") or tuple(subject.split())
    if words[:2] == ("coffee","shop"):
        words = ("cafe",*words[2:])
    matches = []
    for place,name,category,name_words,terms in search_index():
        named = name==query
        if not named and not matches_words(words,terms):
            continue
        if words==("pg",) and set(category) & {"office","pharmacy","medical","college","bank","consulting"}:
            continue
        distance = (place.lat-(anchor.lat if anchor else 9.99))**2+(place.lng-(anchor.lng if anchor else 76.29))**2
        if not named and vicinity not in {"","kochi"} and not (
            matches_words(vicinity.split(),terms) or (anchor and distance<=.027**2)
        ):
            continue
        match = (0 if named else 1 if tuple(words)==category else
                 2 if name.startswith(subject) else 3 if matches_words(words,name_words) else 4)
        ranking = (match, distance if anchor else 0, place.source not in {"catalogue","transit"},
                   len(name), place.source=="overture", distance)
        matches.append((ranking,place))
    return [prediction(place) for _,place in sorted(matches,key=lambda item:item[0])[:MAX_RESULTS*3]]


def read_photon(payload):
    if not isinstance(payload,dict) or not isinstance(payload.get("features"),list):
        raise ValueError("Invalid Photon response")
    results = []
    for item in payload["features"]:
        try:
            props = item["properties"]
            lng,lat = item["geometry"]["coordinates"]
            address = " ".join(str(props[key]) for key in ("housenumber","street") if props.get(key))
            name = props.get("name") or address
            if not isinstance(name,str) or not name.strip() or not props.get("osm_id"):
                continue
            context = [address if address != name else "",props.get("district"),props.get("city"),props.get("county"),props.get("postcode")]
            area = " · ".join(dict.fromkeys(str(value) for value in context if value and value != name))
            pid = f'photon-{props.get("osm_type","")}{props["osm_id"]}'
            place = Place(id=pid,name=name.strip()[:160],lat=lat,lng=lng,area=area[:160],source="osm")
        except (KeyError,TypeError,AttributeError,ValueError,ValidationError):
            continue
        results.append(prediction(place))
    return results


async def photon_search(client:httpx.AsyncClient, query:str, key:str):
    now = monotonic()
    if key in CACHE:
        timestamp, results = CACHE[key]
        if now-timestamp < 120:
            return results
    try:
        response = await client.get(
            f"{PHOTON_URL}/api/",
            params={"q":query,"limit":MAX_RESULTS,"bbox":BOUNDS,"lat":9.99,"lon":76.29,"lang":"en"},
            timeout=1.6,
            headers={"User-Agent":"MoveKochi/1.0 (Kochi journey planner)"},
        )
        response.raise_for_status()
        results = read_photon(response.json())
        CACHE[key] = now,results
        CACHE.move_to_end(key)
        if len(CACHE)>200:
            CACHE.popitem(last=False)
        return results
    except (httpx.HTTPError,ValueError) as exc:
        log.info("Online place lookup unavailable (%s)",type(exc).__name__)
        return []


async def demo_search(client, query):
    key = normalize(query)
    local = local_search(key)
    remote = await photon_search(client,query,key) if PHOTON_URL and len(key)>=3 and len(local)<8 else []
    curated = [item for item in local if item.source in {"catalogue","transit"}]
    matches = []
    seen_ids = set()
    seen_names = {}
    first = local[:1] if local and search_terms(normalize(local[0].name)) == search_terms(key) else []
    for item in [*first,*curated,*local,*remote]:
        if item.id in seen_ids:
            continue
        place = item.place
        name = "".join(search_terms(normalize(item.name)))
        radius = .005 if normalize(item.area) == "street" else .0013
        if any(max(abs(place.lat-other.lat),abs(place.lng-other.lng))<(.025 if other.id=="airport" else radius)
               for other in seen_names.get(name,())):
            continue
        seen_ids.add(item.id)
        seen_names.setdefault(name,[]).append(place)
        matches.append(item)
        if len(matches)>=MAX_RESULTS:
            break
    return matches
