import {createClient} from "@supabase/supabase-js";
import type {Place, PlaceRef} from "./types";

export async function api<T>(path: string, init?: RequestInit, token?: string): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set("Content-Type","application/json");
  if (token) headers.set("Authorization",`Bearer ${token}`);
  const res = await fetch(`/api${path}`, {...init, headers, cache:"no-store"});
  if (res.ok) return res.status === 204 ? undefined as T : res.json();
  const error = await res.json().catch(() => null);
  const detail = error?.detail;
  if (typeof detail === "string") throw new Error(detail);
  if (Array.isArray(detail)) throw new Error("Check the locations and time selected for this journey.");
  throw new Error("MoveKochi is temporarily unavailable. Please try again.");
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const supabase = url && key ? createClient(url, key) : null;

export function displayError(error: unknown) { return error instanceof Error ? error.message : "Something went wrong. Please try again."; }
export const money = (fare: number | null) => fare === null ? "Fare unavailable" : `₹${fare.toLocaleString("en-IN",{maximumFractionDigits:2})}`;
export const minutes = (seconds: number) => `${Math.ceil(seconds / 60)} min`;
export const distanceText = (meters: number) => meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`;
export const coords = (place: Place) => `${place.lat},${place.lng}`;
export const validPoint = (lat: number,lng: number) => lat >= 9.75 && lat <= 10.35 && lng >= 75.9 && lng <= 76.65;
export async function resolvePlace(place: PlaceRef):Promise<Place>{
  if(place.source==="google"&&place.id){
    const {resolveGooglePlace}=await import("./google-maps");
    return resolveGooglePlace(place.id);
  }
  if("lat" in place)return place;
  try{
    return await api<Place>(`/locations/details?id=${encodeURIComponent(place.id)}`);
  }catch(error){
    if(error instanceof Error&&error.message==="Place not found.")throw new Error("Search for this saved place again to update its coordinates.");
    throw error;
  }
}
export function placeRef(place: Place): PlaceRef {
  return place.source==="google"&&place.id?{id:place.id,source:"google"}:place;
}
