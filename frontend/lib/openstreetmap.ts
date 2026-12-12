import {coords} from "./client";
import type {Place,Segment} from "./types";
import {googleMapsKey,googleMapUrl} from "./google-maps";

export const mapLinkProvider=googleMapsKey?"Google Maps":"OpenStreetMap";
export function mapDirectionsUrl(origin:Place,destination:Place|null=null,legs:Segment[]=[]){
  return googleMapsKey?googleMapUrl(origin,destination,legs):openStreetMapUrl(origin,destination,legs);
}

export function openStreetMapUrl(origin:Place,destination:Place|null=null,legs:Segment[]=[]){
  const modes=legs.map(leg=>leg.mode);
  if(destination&&modes.length&&!modes.some(mode=>mode==="metro"||mode==="water"||mode==="bus")){
    const walking=modes.every(mode=>mode==="walk");
    const query=new URLSearchParams({engine:walking?"fossgis_valhalla_foot":"fossgis_osrm_car",route:`${coords(origin)};${coords(destination)}`});
    return `https://www.openstreetmap.org/directions?${query}`;
  }
  const place=destination??origin;
  return `https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lng}#map=16/${place.lat}/${place.lng}`;
}
