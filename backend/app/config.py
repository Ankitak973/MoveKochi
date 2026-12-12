import os
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

from .schemas import Configuration

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")
IST = ZoneInfo("Asia/Kolkata")

VALHALLA_URL = os.getenv("VALHALLA_URL", "").strip().rstrip("/")
requested_mode = os.getenv("MOVEKOCHI_MODE", "auto").lower()
if requested_mode not in {"auto", "demo", "live"}:
    raise RuntimeError("MOVEKOCHI_MODE must be auto, demo or live.")
if requested_mode == "live" and not VALHALLA_URL:
    raise RuntimeError("Live mode requires VALHALLA_URL for street routing.")
MODE = "live" if VALHALLA_URL and requested_mode != "demo" else "demo"
DATA_DIR = Path(os.getenv("TRANSIT_DATA_DIR") or ROOT / "data")
MAX_DEPTH = int(os.getenv("ROUTING_MAX_DEPTH") or 8)
MAX_DETOUR = float(os.getenv("ROUTING_MAX_DETOUR") or 4.5)
SEARCH_TIMEOUT = float(os.getenv("ROUTING_TIMEOUT_SECONDS") or 8)
UBER_ID = os.getenv("UBER_CLIENT_ID", "")
METRO_WHATSAPP_URL = "https://wa.me/919188957488?text=Hi"
WATER_INFO = "https://watermetro.co.in/boat-schedule"
RAPIDO_INFO = "https://www.rapido.bike/Kochi/main-page"
TRIP_TRANSIT_MODES = {"metro", "water"}
RIDE_MODES = ("bike", "rapido_auto", "taxi", "uber_auto")
TRIP_MODES = TRIP_TRANSIT_MODES | {"walk", *RIDE_MODES}

DEFAULTS = Configuration.model_validate({
    "weights": {
        "balanced": [35, 35, 20, 10],
        "cheapest": [65, 15, 10, 10],
        "fastest": [15, 65, 10, 10],
        "comfort": [15, 15, 40, 30],
    },
    "enabled": ["walk", "metro", "water", *RIDE_MODES],
    "fares": {
        "taxi": {"minimum": 57, "per_km": 14, "per_minute": 1.1},
        "uber_auto": {"minimum": 39, "per_km": 12, "per_minute": 0.8},
        "bike": {"minimum": 24, "per_km": 8, "per_minute": 0.6},
        "rapido_auto": {"minimum": 36, "per_km": 12, "per_minute": 0.75},
    },
    "booking_links": {
        mode: url for mode, url in {
            "metro": os.getenv("KMRL_WHATSAPP_URL") or METRO_WHATSAPP_URL,
            "water": os.getenv("WATER_METRO_BOOKING_URL"),
            "bike": os.getenv("RAPIDO_INTEGRATION_URL"),
            "rapido_auto": os.getenv("RAPIDO_INTEGRATION_URL"),
        }.items() if url
    },
})
