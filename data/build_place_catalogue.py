"""Extract named places and addresses from OpenStreetMap XML snapshots."""
import argparse
import json
import xml.etree.ElementTree as ET
from pathlib import Path

CATEGORIES = {
    "restaurant":"Restaurant", "cafe":"Café", "hospital":"Hospital", "clinic":"Clinic",
    "school":"School", "college":"College", "university":"University", "marketplace":"Market",
    "bus_stop":"Bus stop", "bus_station":"Bus station", "station":"Station",
    "halt":"Railway halt", "ferry_terminal":"Ferry terminal", "subway_entrance":"Metro entrance",
    "place_of_worship":"Place of worship", "hotel":"Hotel", "park":"Park",
    "museum":"Museum", "mall":"Shopping centre", "suburb":"Neighbourhood",
    "neighbourhood":"Neighbourhood", "village":"Locality", "town":"Town",
    "city":"City", "dentist":"Dentist", "supermarket":"Supermarket",
    "pharmacy":"Pharmacy", "library":"Library", "stadium":"Stadium",
    "hostel":"Hostel", "dormitory":"Dormitory", "guest_house":"Guest house",
    "apartments":"Apartment", "apartment":"Apartment", "yes":"Building",
}
FEATURE_KEYS = ("amenity","shop","tourism","railway","public_transport","healthcare","place","leisure","office")


def descriptor(tags, prop):
    area = next((tags[key] for key in ("addr:suburb","addr:locality","addr:city","addr:place") if tags.get(key)), "")
    street = tags.get("addr:street","")
    category = CATEGORIES.get(prop, prop.replace("_"," ").capitalize())
    if prop == "yes":
        category = "Shop" if tags.get("shop") == "yes" else "Office" if tags.get("office") == "yes" else "Building"
    return " · ".join(dict.fromkeys(value for value in (category,street,area) if value))


def clean(text):
    return " ".join(text.split())


def entry(prefix,key,tags,position):
    values = [tags[t] for t in FEATURE_KEYS if tags.get(t)]
    kind = next((v for v in values if v in CATEGORIES),values[0] if values else "")
    if not kind and tags.get("building") not in (None,"no"):
        kind = tags["building"]
    if tags.get("highway") == "bus_stop":
        kind = "bus_stop"
    elif tags.get("highway") and not kind:
        kind = "Street"
    name = tags.get("name:en") or tags.get("name")
    if not name and (tags.get("shop") or tags.get("amenity") in {"restaurant","cafe","fast_food"}):
        name = tags.get("brand:en") or tags.get("brand")
    if not name and tags.get("addr:housenumber") and tags.get("addr:street"):
        name = f'{tags["addr:housenumber"]} {tags["addr:street"]}'
        kind = "Address"
    if not name or not (9.75 <= position[0] <= 10.35 and 75.9 <= position[1] <= 76.65):
        return None
    alt = " ".join(dict.fromkeys(tags[k] for k in ("name","alt_name","short_name","old_name","name:ml","brand","addr:street")
                                if tags.get(k) and tags[k] != name))
    alt += "".join(f" {label}" for key,label in (("shop","shop store retail"),("building","building"),("office","office"))
                   if tags.get(key) and tags[key] != "no")
    return [f"osm-{prefix}{key}",clean(name)[:160],*position,clean(descriptor(tags,kind))[:160],clean(alt)[:240]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("extracts",type=Path,nargs="+")
    parser.add_argument("--out",type=Path,required=True)
    args = parser.parse_args()
    positions, nodes, ways, relations = {}, {}, {}, {}
    for source in args.extracts:
        root = ET.parse(source).getroot()
        for node in root.iter("node"):
            key = node.attrib["id"]
            point = tuple(round(float(node.attrib[t]),6) for t in ("lat","lon"))
            positions[key] = point
            tags = {t.attrib["k"]:t.attrib["v"] for t in node.iter("tag")}
            if tags and (row := entry("n",key,tags,point)):
                nodes[key] = row
        for way in root.iter("way"):
            tags = {t.attrib["k"]:t.attrib["v"] for t in way.iter("tag")}
            if tags.get("name") or tags.get("name:en") or tags.get("addr:housenumber") or tags.get("brand"):
                ways[way.attrib["id"]] = (tags,[ref.attrib["ref"] for ref in way.iter("nd")])
        for relation in root.iter("relation"):
            tags = {t.attrib["k"]:t.attrib["v"] for t in relation.iter("tag")}
            if tags.get("type") in {"multipolygon","site"} and (tags.get("name") or tags.get("name:en")):
                members = [(member.attrib["type"],member.attrib["ref"]) for member in relation.iter("member")
                           if member.attrib["role"] != "inner"]
                relations[relation.attrib["id"]] = (tags,members)
    result = list(nodes.values())
    for key,(tags,refs) in ways.items():
        points = [positions[n] for n in refs if n in positions]
        if not points:
            continue
        point = representative_point(points)
        if row := entry("w",key,tags,point):
            result.append(row)
    for key,(tags,members) in relations.items():
        points = [positions[ref] for kind,member in members
                  for ref in ([member] if kind=="node" else ways.get(member,({},[]))[1] if kind=="way" else [])
                  if ref in positions]
        if points and (row := entry("r",key,tags,representative_point(points))):
            result.append(row)
    args.out.write_text(json.dumps(result,ensure_ascii=False,separators=(",",":")))
    print(f"Indexed {len(result)} entries")


def representative_point(points):
    lat = sum(p[0] for p in points)/len(points)
    lng = sum(p[1] for p in points)/len(points)
    return min(points,key=lambda p:(p[0]-lat)**2+(p[1]-lng)**2)


if __name__ == "__main__":
    main()
