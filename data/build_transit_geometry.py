"""Export reviewed Kochi shapes from an imported KMRL archive and OSM extracts."""
import argparse
import json
import xml.etree.ElementTree as ET
from pathlib import Path

WATER_WAYS = {
    "1275386264": "W1", "1275386267": "W2", "448623232": "W3",
    "1276018509": "W4", "1276027545": "W5", "1467650137": "W6-part",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--metro", type=Path, required=True, help="Imported KMRL GTFS snapshot")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("extracts", type=Path, nargs="+")
    args = parser.parse_args()
    metro = json.loads(args.metro.read_text())
    rail = next(p for p in metro["patterns"]
                if p["stops"][0] == "metro:ALVA" and p["stops"][-1] == "metro:TPHT" and p["track"])
    nodes, ways = {}, {}
    for extract in args.extracts:
        if extract.suffix == ".xml":
            root = ET.parse(extract).getroot()
            nodes.update({n.get("id"): [float(n.get("lat")), float(n.get("lon"))] for n in root.iter("node")})
            ways.update({w.get("id"): [n.get("ref") for n in w.iter("nd")]
                         for w in root.iter("way") if w.get("id") in WATER_WAYS})
        else:
            for element in json.loads(extract.read_text())["elements"]:
                key = str(element["id"])
                if element["type"] == "node":
                    nodes[key] = [element["lat"], element["lon"]]
                if element["type"] == "way" and key in WATER_WAYS:
                    ways[key] = [str(node) for node in element["nodes"]]
    data = {"M1": rail["track"][rail["track_stops"][0]:rail["track_stops"][-1]+1]}
    for key, name in WATER_WAYS.items():
        route = ways.get(key, [])
        if route and all(node in nodes for node in route):
            data[name] = [nodes[node] for node in route]
    args.out.write_text(json.dumps(data, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
