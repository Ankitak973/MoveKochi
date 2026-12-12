"""Create the simplified demo basemap from OpenStreetMap API XML extracts."""
import argparse
import json
import xml.etree.ElementTree as ET
from pathlib import Path

HIGHWAYS = {
    "motorway": 3, "trunk": 3, "primary": 3, "secondary": 2, "tertiary": 1,
    "residential": 0, "unclassified": 0, "living_street": 0, "pedestrian": 0,
}


def closed_rings(members, way_nodes, nodes):
    available = {key: way_nodes[key] for key in members if key in way_nodes}
    while available:
        _, first = available.popitem()
        ring = list(first)
        while ring[-1] != ring[0]:
            match = next((key for key, points in available.items()
                          if ring[-1] in (points[0], points[-1])), None)
            if match is None:
                break
            points = available.pop(match)
            ring.extend((points if points[0] == ring[-1] else points[::-1])[1:])
        if len(ring) > 3 and ring[0] == ring[-1] and all(key in nodes for key in ring):
            yield [nodes[key] for key in ring]


def contains(ring, point):
    lat, lng = point
    crossings = 0
    for (lat1, lng1), (lat2, lng2) in zip(ring, ring[1:]):
        if (lat1 > lat) != (lat2 > lat) and lng < lng1 + (lat-lat1)*(lng2-lng1)/(lat2-lat1):
            crossings += 1
    return crossings % 2 == 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("extracts", type=Path, nargs="+")
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    nodes, ways, way_nodes, water_relations = {}, {}, {}, {}
    for source in args.extracts:
        root = ET.parse(source).getroot()
        for node in root.iter("node"):
            nodes[node.attrib["id"]] = tuple(round(float(node.attrib[key]),5) for key in ("lat","lon"))
        for way in root.iter("way"):
            tag = {t.attrib["k"]:t.attrib["v"] for t in way.iter("tag")}
            highway = HIGHWAYS.get(tag.get("highway",""))
            area = (0 if tag.get("natural") in {"water","bay"} or tag.get("waterway") == "riverbank" else
                    1 if tag.get("leisure") in {"park","nature_reserve","garden"} or tag.get("natural") in {"wood","wetland"} else
                    2 if tag.get("landuse") in {"grass","forest","farmland","orchard","recreation_ground"} else None)
            key = way.attrib["id"]
            ids = [node.attrib["ref"] for node in way.iter("nd")]
            if len(ids) > 1:
                way_nodes[key] = ids
            if highway is not None or area is not None:
                ways[key] = (highway,area,ids)
        for relation in root.iter("relation"):
            tag = {entry.attrib["k"]:entry.attrib["v"] for entry in relation.iter("tag")}
            if tag.get("type") != "multipolygon" or tag.get("natural") != "water":
                continue
            members = [member.attrib for member in relation.iter("member") if member.attrib["type"]=="way"]
            water_relations[relation.attrib["id"]] = members
    roads, areas = [], []
    for highway, area, ids in ways.values():
        points = [nodes[key] for key in ids if key in nodes]
        if len(points) < 2:
            continue
        if highway is not None:
            lanes = [points[0]]
            for point in points[1:-1]:
                if sum((point[k]-lanes[-1][k])**2 for k in (0,1)) > .00008**2:
                    lanes.append(point)
            lanes.append(points[-1])
            roads.append([highway,lanes])
        if area is not None and len(points) == len(ids) and len(points) > 3 and ids[0] == ids[-1]:
            areas.append([area,[points]])
    for members in water_relations.values():
        if any(member["ref"] not in way_nodes for member in members):
            continue
        outer = [member["ref"] for member in members if member["role"]=="outer"]
        inner = [member["ref"] for member in members if member["role"]=="inner"]
        holes = list(closed_rings(inner, way_nodes, nodes))
        for ring in closed_rings(outer, way_nodes, nodes):
            areas.append([0,[ring,*(hole for hole in holes if contains(ring,hole[0]))]])
    output = {"areas":sorted(areas,key=lambda row:-row[0]),"roads":sorted(roads,key=lambda row:row[0])}
    args.out.write_text(json.dumps(output,separators=(",",":")))
    print(f"{len(roads)} streets and {len(areas)} areas")


if __name__ == "__main__":
    main()
