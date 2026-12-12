from math import asin, cos, radians, sin, sqrt

from .schemas import Place


def distance(a: Place, b: Place) -> float:
    return coordinate_distance(coords(a),coords(b))


def coordinate_distance(a, b) -> float:
    lat1, lat2 = radians(a[0]), radians(b[0])
    dlat, dlng = lat2 - lat1, radians(b[1] - a[1])
    return 12_742_000 * asin(sqrt(min(1, sin(dlat / 2)**2 + cos(lat1) * cos(lat2) * sin(dlng / 2)**2)))


def coords(place: Place) -> tuple[float, float]:
    return place.lat, place.lng


def decode_polyline(value: str, precision: int = 5) -> list[tuple[float, float]]:
    result = []
    current, shift = 0, 0
    lat, lng = 0, 0
    pending = None
    for char in value:
        number = ord(char) - 63
        if not 0 <= number <= 63 or shift > 30:
            raise ValueError("Malformed encoded polyline")
        current |= (number & 31) << shift
        if number >= 32:
            shift += 5
            continue
        delta = ~(current >> 1) if current & 1 else current >> 1
        if pending is None:
            pending = delta
        else:
            lat += pending
            lng += delta
            result.append((lat / 10**precision, lng / 10**precision))
            pending = None
        current, shift = 0, 0
    if shift or pending is not None or not result:
        raise ValueError("Incomplete encoded polyline")
    return result
