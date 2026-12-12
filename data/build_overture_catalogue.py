"""Convert an Overture Places GeoJSON extract to MoveKochi's search format."""
import argparse
import json
from pathlib import Path


def catalogue_row(feature):
    properties = feature["properties"]
    if properties.get("operating_status") in {"closed", "permanently_closed"}:
        return None
    confidence = properties.get("confidence")
    if confidence is not None and confidence < .35:
        return None
    names = properties.get("names") or {}
    name = " ".join((names.get("primary") or "").split())
    geometry = feature.get("geometry") or {}
    if not name or geometry.get("type") != "Point":
        return None
    lng, lat = geometry["coordinates"]
    if not (9.75 <= lat <= 10.35 and 75.9 <= lng <= 76.65):
        return None
    taxonomy = properties.get("taxonomy") or {}
    category = taxonomy.get("primary") or properties.get("basic_category") or ""
    hierarchy = taxonomy.get("hierarchy") or []
    aliases = {
        "coffee_shop": "Café", "service_apartment": "Apartment", "shopping_mall": "Mall",
        "fashion_and_apparel_store": "Clothing store", "corporate_or_business_office": "Office",
    }
    category_label = aliases.get(category, category.replace("_", " ").capitalize())
    keywords = [
        value.replace("_", " ") for value in (*hierarchy, *(taxonomy.get("alternates") or []))
    ]
    keywords.extend((names.get("common") or {}).values())
    if any(value in hierarchy for value in ("shopping", "retail")):
        keywords.append("shop store retail")
    if "coffee_shop" == category:
        keywords.append("cafe")
    if "building" in category or category in {"apartment", "service_apartment"}:
        keywords.append("building")
    addresses = properties.get("addresses") or []
    address = next((item for item in addresses if item.get("freeform")), addresses[0] if addresses else {})
    context = [address.get(key) for key in ("freeform", "locality", "postcode")]
    area = " · ".join(dict.fromkeys(item.strip() for item in (category_label, *context)
                                   if item and item.strip() and item.casefold() != name.casefold()))
    return [
        f"overture-{feature.get('id') or properties['id']}", name[:160], round(lat, 6), round(lng, 6), area[:160],
        " ".join(dict.fromkeys(keywords))[:300],
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("extract", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    features = json.loads(args.extract.read_text())["features"]
    rows = [row for feature in features if (row := catalogue_row(feature))]
    rows.sort(key=lambda row: row[0])
    args.out.write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")))
    print(f"Indexed {len(rows)} Overture places")


if __name__ == "__main__":
    main()
