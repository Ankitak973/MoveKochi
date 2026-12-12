from datetime import datetime, time
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

Mode = Literal["walk", "metro", "water", "bus", "auto", "taxi", "uber_auto", "bike", "rapido_auto"]
Preference = Literal["balanced", "cheapest", "fastest", "comfort"]
Objective = Literal["walking", "transfers"]
PlaceSource = Literal["catalogue","manual","google","transit","osm","overture"]


class Place(BaseModel):
    name: str = Field(min_length=1, max_length=160, pattern=r"\S")
    lat: float = Field(ge=9.75, le=10.35)
    lng: float = Field(ge=75.9, le=76.65)
    id: str | None = Field(default=None, max_length=250)
    area: str = Field(default="", max_length=160)
    source: PlaceSource = "manual"


class Prediction(BaseModel):
    id: str
    name: str
    area: str = ""
    source: PlaceSource
    place: Place | None = None


class Preferences(BaseModel):
    preference: Preference = "balanced"
    max_walk: int = Field(default=2400, ge=300, le=6000)
    max_transfers: int = Field(default=2, ge=0, le=3)
    priority: Literal["any", "transit", "direct"] = "any"


class DirectWalk(BaseModel):
    meters: int = Field(ge=0, le=6000)
    seconds: int = Field(gt=0, le=4*3600)


class RouteOptions(BaseModel):
    objective: Objective | None = None
    public_only: bool = False
    required_modes: list[Mode] = Field(default_factory=list, max_length=8)
    avoid_modes: list[Mode] = Field(default_factory=list, max_length=8)
    budget: float | None = Field(default=None, ge=0, le=100000)


class Search(Preferences, RouteOptions):
    pickup: Place
    destination: Place
    time_mode: Literal["estimate", "now", "depart", "arrive"] = "now"
    time: datetime | None = None
    direct_walk: DirectWalk | Literal["unavailable","outside_limit"] | None = None

    @model_validator(mode="after")
    def valid_trip(self):
        if self.time_mode in {"depart", "arrive"} and (self.time is None or self.time.utcoffset() is None):
            raise ValueError("Provide a departure or arrival time with a time zone.")
        if (self.pickup.lat, self.pickup.lng) == (self.destination.lat, self.destination.lng):
            raise ValueError("Choose different pickup and destination locations.")
        return self


class Segment(BaseModel):
    mode: Mode
    provider: str
    origin: Place
    destination: Place
    seconds: int = Field(gt=0)
    wait_seconds: int = Field(default=0, ge=0)
    transfer_seconds: int = Field(default=0, ge=0)
    meters: int = Field(ge=0)
    fare: float | None = Field(default=None, ge=0)
    fare_source: str
    fare_confidence: Literal["demo", "published", "estimated", "unknown", "live"]
    availability: Literal["illustrative", "scheduled", "estimated", "unconfirmed", "available"]
    time_source: str
    time_note: str = ""
    toward: str | None = None
    booking_url: str | None = None
    booking_label: str | None = None
    path: list[tuple[float, float]] = Field(default_factory=list)
    stops: list[Place] = Field(default_factory=list)
    departure: datetime | None = None
    arrival: datetime | None = None


class Journey(BaseModel):
    id: UUID
    segments: list[Segment] = Field(min_length=1)
    fare: float | None
    seconds: int
    meters: int
    walk_meters: int
    transfers: int
    wait_seconds: int
    departure: datetime
    arrival: datetime
    fare_confidence: str
    score: float | None = None
    explanation: str = ""
    savings: float | None = None
    time_saved: int | None = None
    involves_transit: bool


class SearchResult(BaseModel):
    id: UUID
    mode: Literal["demo", "live"]
    routes: list[Journey]
    warnings: list[str] = Field(default_factory=list)
    airport_transfer: bool = False
    walking_directions_unavailable: bool = False
    objective: Objective | None = None


class Compare(BaseModel):
    search_id: UUID
    journey_ids: list[UUID] = Field(default_factory=list, max_length=4)
    preference: Preference = "balanced"
    priority: Literal["any", "transit", "direct"] = "any"


class FareModel(BaseModel):
    minimum: float = Field(ge=0, le=5000)
    included_km: float = Field(default=0, ge=0, le=100)
    per_km: float = Field(ge=0, le=500)
    distance_step_m: int = Field(default=0, ge=0, le=1000)
    per_minute: float = Field(default=0, ge=0, le=50)
    waiting_per_minute: float = Field(default=0, ge=0, le=50)
    night_multiplier: float = Field(default=1, ge=1, le=5)
    surcharge: float = Field(default=0, ge=0, le=5000)


class Configuration(BaseModel):
    weights: dict[Preference, tuple[float, float, float, float]]
    fares: dict[Mode, FareModel]
    enabled: list[Mode]
    closed_stops: list[str] = Field(default_factory=list, max_length=500)
    booking_links: dict[Mode, str] = Field(default_factory=dict)
    fare_sources: dict[Mode, str] = Field(default_factory=dict)
    operating_hours: dict[Mode, tuple[int, int]] = Field(default_factory=dict)

    @field_validator("weights")
    @classmethod
    def valid_weights(cls, weights):
        if set(weights) != {"balanced", "cheapest", "fastest", "comfort"} or any(
            abs(sum(row) - 100) > 1e-6 or not all(0 <= v <= 100 for v in row)
            for row in weights.values()
        ):
            raise ValueError("Each preference requires four weights totaling 100.")
        return weights

    @field_validator("operating_hours")
    @classmethod
    def valid_hours(cls, hours):
        if any(not 0 <= start < end <= 24 for start, end in hours.values()):
            raise ValueError("Operating hours must be a same-day interval from 0 to 24.")
        return hours


class GooglePlaceRef(BaseModel):
    id: str = Field(min_length=1,max_length=250,pattern=r"\S")
    source: Literal["google"]


class SavedPlace(BaseModel):
    label: str = Field(min_length=1, max_length=50, pattern=r"\S")
    place: Place | GooglePlaceRef
    previous_label: str | None = Field(default=None,min_length=1,max_length=50)


class CommuteSchedule(BaseModel):
    days: list[int] = Field(min_length=1, max_length=7)
    departure: time
    arrival: time | None = None
    reminder: Literal[0, 5, 10, 15, 30, 60] = 0

    @field_validator("days")
    @classmethod
    def valid_days(cls, days):
        if any(day not in range(7) for day in days) or len(set(days)) != len(days):
            raise ValueError("Choose distinct weekdays.")
        return sorted(days)


class SavedCommute(BaseModel):
    id: UUID
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    pickup: Place | GooglePlaceRef
    destination: Place | GooglePlaceRef
    preference: Preference = "balanced"
    options: RouteOptions = Field(default_factory=RouteOptions)
    preferred_modes: list[Mode] = Field(default_factory=list, max_length=9)
    seconds: int | None = Field(default=None, gt=0, le=24*3600)
    fare: float | None = Field(default=None, ge=0, le=100000)
    schedule: CommuteSchedule | None = None


class SaveJourney(BaseModel):
    search_id: UUID
    journey_id: UUID
