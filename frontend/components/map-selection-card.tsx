import {MapPin,X} from "lucide-react";
import {distanceText,minutes,money} from "@/lib/client";
import {categories,type LayerKey} from "@/lib/kochi-map";
import {modes} from "@/lib/modes";
import type {Journey,Place} from "@/lib/types";
import {isGoogleWalk} from "@/lib/walking-route";
import {PlaceAttribution} from "./place-attribution";

export type MapPinSelection={place:Place;category?:LayerKey};
type Props={
  pin:MapPinSelection|null; journey:Journey|null; busy:boolean; demo:boolean;
  onDismiss:()=>void; onChoose:(place:Place,endpoint:"pickup"|"destination")=>void; onClear:()=>void; onSavePlace?:(place:Place)=>void;
};

export function MapSelectionCard({pin,journey,busy,demo,onDismiss,onChoose,onClear,onSavePlace}:Props){
  const summary=journey?Array.from(new Set(journey.segments.map(leg=>leg.mode))):[];
  const missingGeometry=journey?.segments.some(leg=>leg.path.length<2);
  const googleWalk=journey&&isGoogleWalk(journey);
  return pin?<div className="map-pin-card kochi-place-card" role="region" aria-label="Selected map place">
      <div><MapPin size={18}/><strong>{pin.place.name}</strong>
        <button type="button" className="icon-button tiny" aria-label="Clear selected pin" onClick={()=>{onDismiss();}}><X size={16}/></button></div>
      {pin.category&&<p>{categories[pin.category].name}</p>}
      {pin.place.area&&<small>{pin.place.area}</small>}
      <div className="map-pin-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={()=>{onChoose(pin.place,"pickup");}}>Use as pickup</button>
        <button type="button" className="primary-button" disabled={busy} onClick={()=>{onChoose(pin.place,"destination");}}>Use as destination</button>
      </div>
      {onSavePlace&&<button type="button" className="text-button" disabled={busy} onClick={()=>{onSavePlace(pin.place);onDismiss();}}>Save this place</button>}
      <PlaceAttribution sources={[pin.place.source]}/>
    </div>:journey&&<div className="kochi-route-summary" aria-label="Map route summary">
      <div><strong>{minutes(journey.seconds)} <span>·</span> {distanceText(journey.meters)}</strong>
        {journey.fare!==null&&<small>{googleWalk?"Free":`${money(journey.fare)} ${demo?"demo fare":"estimated fare"}`}</small>}
        <button type="button" className="icon-button tiny" aria-label="Clear route" onClick={()=>{onClear();}}><X size={16}/></button></div>
      <ul>{summary.map(mode=><li key={mode}><i style={{background:modes[mode].color}}/>{modes[mode].title}</li>)}</ul>
      {googleWalk?<small>Google Maps walking directions</small>:
        (demo||missingGeometry)&&<small>{missingGeometry?"Some legs have no verified line geometry.": "Illustrative route estimates."}</small>}
    </div>;
}
