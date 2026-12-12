import {coords,validPoint} from "./client";
import type {Place,Prediction,Segment} from "./types";

export const googleMapsKey=process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY;
export const googleAuthFailure="movekochi-google-auth-failure";
export const kochiBounds={south:9.75,west:75.9,north:10.35,east:76.65};
export const kochiCenter={lat:10.000,lng:76.292};
type GoogleHost=Window & {gm_authFailure?:()=>void; moveKochiMapsReady?:()=>void};
let loading:Promise<typeof google.maps>|undefined;
let authFailed=false;

export function loadGoogleMaps(){
  if(!googleMapsKey||authFailed)return Promise.reject(new Error("Google Maps is unavailable."));
  if(typeof window.google!=="undefined"&&typeof window.google.maps?.importLibrary==="function")return Promise.resolve(window.google.maps);
  if(loading)return loading;
  loading=new Promise((resolve,reject)=>{
    const host=window as GoogleHost;
    const script=document.createElement("script");
    const finish=(error?:Error)=>{
      clearTimeout(timer);
      delete host.moveKochiMapsReady;
      if(error){script.remove();loading=undefined;reject(error);}
      else resolve(window.google.maps);
    };
    const timer=window.setTimeout(()=>finish(new Error("Google Maps timed out.")),12000);
    host.moveKochiMapsReady=()=>finish();
    host.gm_authFailure=()=>{
      authFailed=true;
      window.dispatchEvent(new Event(googleAuthFailure));
      if(host.moveKochiMapsReady)finish(new Error("Google Maps rejected the configured key."));
    };
    const query=new URLSearchParams({key:googleMapsKey,v:"weekly",loading:"async",callback:"moveKochiMapsReady",region:"IN"});
    script.src=`https://maps.googleapis.com/maps/api/js?${query}`;
    script.async=true;
    script.onerror=()=>finish(new Error("Google Maps could not load."));
    document.head.appendChild(script);
  });
  return loading;
}

async function placesLibrary(){
  const maps=await loadGoogleMaps();
  return await maps.importLibrary("places") as google.maps.PlacesLibrary;
}

export type GoogleSession={token?:google.maps.places.AutocompleteSessionToken; predictions:Map<string,google.maps.places.PlacePrediction>};

export async function suggestGooglePlaces(query:string,session:GoogleSession,signal:AbortSignal):Promise<Prediction[]>{
  const {AutocompleteSessionToken,AutocompleteSuggestion}=await placesLibrary();
  if(signal.aborted)return [];
  session.token??=new AutocompleteSessionToken();
  const {suggestions}=await AutocompleteSuggestion.fetchAutocompleteSuggestions({
    input:query,locationRestriction:kochiBounds,origin:kochiCenter,region:"in",sessionToken:session.token,
  });
  if(signal.aborted)return [];
  session.predictions.clear();
  return suggestions.flatMap(({placePrediction:prediction})=>{
    if(!prediction)return [];
    session.predictions.set(prediction.placeId,prediction);
    return [{id:prediction.placeId,name:prediction.mainText?.text??prediction.text.text,
      area:prediction.secondaryText?.text??"",source:"google"} satisfies Prediction];
  });
}

function mappedPlace(place:google.maps.places.Place,fallbackName?:string):Place|null{
  const name=place.displayName||fallbackName||place.formattedAddress;
  if(!place.location||!name)return null;
  const {lat,lng}=place.location.toJSON();
  if(!validPoint(lat,lng))return null;
  return {id:place.id,name:name.slice(0,160),area:place.formattedAddress?.slice(0,160),lat,lng,source:"google"};
}

export async function resolveGooglePlace(id:string,session?:GoogleSession,fallbackName?:string){
  const {Place}=await placesLibrary();
  const place=session?.predictions.get(id)?.toPlace()??new Place({id});
  await place.fetchFields({fields:["location","displayName","formattedAddress"]});
  const result=mappedPlace(place,fallbackName);
  if(!result)throw new Error("Google Maps could not locate this place in the Kochi service area.");
  return result;
}

export async function searchGoogleMap(query:string){
  const {Place}=await placesLibrary();
  const {places}=await Place.searchByText({
    textQuery:/\b(?:kochi|cochin|ernakulam)\b/i.test(query)?query:`${query}, Kochi, Kerala`,
    fields:["id","displayName","formattedAddress","location"],locationBias:kochiBounds,maxResultCount:15,region:"in",
  });
  return places.flatMap(place=>{const result=mappedPlace(place);return result?[result]:[];});
}

export function googleMapUrl(origin:Place,destination:Place|null=null,legs:Pick<Segment,"mode"|"destination">[]=[]){
  if(!destination){
    const query=new URLSearchParams({api:"1",query:coords(origin)});
    if(origin.source==="google"&&origin.id)query.set("query_place_id",origin.id);
    return `https://www.google.com/maps/search/?${query}`;
  }
  const travelmode=!legs.length?"driving":legs.every(leg=>leg.mode==="walk")?"walking":
    legs.some(leg=>["metro","water","bus"].includes(leg.mode))?"transit":
    legs.every(leg=>leg.mode==="bike")?"two-wheeler":"driving";
  const query=new URLSearchParams({api:"1",origin:coords(origin),destination:coords(destination),travelmode});
  if(origin.source==="google"&&origin.id)query.set("origin_place_id",origin.id);
  if(destination.source==="google"&&destination.id)query.set("destination_place_id",destination.id);
  const waypoints=[...new Set(legs.slice(0,-1).map(leg=>coords(leg.destination)))].filter(
    point=>point!==coords(origin)&&point!==coords(destination)).slice(0,3);
  if(waypoints.length&&travelmode!=="transit")query.set("waypoints",waypoints.join("|"));
  return `https://www.google.com/maps/dir/?${query}`;
}
