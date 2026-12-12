export type Mode = "walk" | "metro" | "water" | "bus" | "taxi" | "uber_auto" | "bike" | "rapido_auto";
export type Preference = "balanced" | "cheapest" | "fastest" | "comfort";
export type Point = [number, number];
export type Place = {id?: string | null; name: string; lat: number; lng: number; area?: string; source?: "manual" | "catalogue" | "transit" | "google" | "osm" | "overture"};
export type Prediction = {id: string; name: string; area: string; place?: Place | null; source?: Place["source"]};
export type Preferences = {preference: Preference; max_walk: number; max_transfers: number; priority: "any" | "transit" | "direct"};
export type Segment = {
  mode: Mode; provider: string; origin: Place; destination: Place; seconds: number; wait_seconds: number;
  transfer_seconds: number; meters: number; fare: number | null; fare_source: string; fare_confidence: string;
  availability: string; time_source: string; time_note: string; booking_url: string | null; booking_label: string | null;
  toward?: string | null;
  path: Point[]; stops: Place[]; departure: string; arrival: string;
};
export type Journey = {
  id: string; segments: Segment[]; fare: number | null; seconds: number; meters: number; walk_meters: number;
  transfers: number; wait_seconds: number; departure: string; arrival: string; fare_confidence: string; score: number | null;
  explanation: string; savings: number | null; time_saved: number | null; involves_transit: boolean;
};
export type Result = {id: string; mode: "demo" | "live"; routes: Journey[]; warnings: string[]; airport_transfer?: boolean; walking_directions_unavailable?: boolean};
export type PlaceRef = Place | {id: string;source?:"google"};
export type Saved = {label: string; place: PlaceRef};
export type Recent = {pickup: PlaceRef; destination: PlaceRef; id?: string; created_at?: string; completed_at?: string};

export type RouteOptions={
  objective?:"walking"|"transfers"|null; public_only?:boolean; required_modes?:Mode[]; avoid_modes?:Mode[]; budget?:number|null;
};
export type Schedule={days:number[]; departure:string; arrival?:string|null; reminder:0|5|10|15|30|60};
export type Commute={
  id:string; name:string; pickup:PlaceRef; destination:PlaceRef; preference:Preference; options:RouteOptions;
  preferred_modes:Mode[]; seconds?:number|null; fare?:number|null; schedule?:Schedule|null;
};
export type PlanRequest={pickup:Place;destination:Place;options?:RouteOptions;preference?:Preference;preferredModes?:Mode[];
  timing?:{mode:"depart"|"arrive";time:string}};
export type PlanResult={request:PlanRequest; result:Result; walkingPath:Point[]; checkedAt:string};
