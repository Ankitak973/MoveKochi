"use client";

import {useId,useState} from "react";
import {ArrowUpRight,MapPin} from "lucide-react";
import {mapDirectionsUrl,mapLinkProvider} from "@/lib/openstreetmap";
import type {Place} from "@/lib/types";

export type NetworkInfo = {
  source?: {status:string; publisher?:string; source:string; valid_to?:string};
  stops: Place[];
  routes: {name:string; stops:string[]; trips:number}[];
};

export function TransitNetwork({network,mode,onUse}:{
  network:NetworkInfo; mode:"metro"|"water"; onUse:(place:Place,endpoint:"pickup"|"destination")=>void;
}){
  const [selected,setSelected]=useState("");
  const stopInput=useId();
  const stopById=new Map(network.stops.map(place=>[place.id,place]));
  const place=stopById.get(selected);
  const corridors=new Map<string, string[]>();
  for(const route of network.routes){
    const key=[...route.stops].sort().join("|");
    if(!corridors.has(key))corridors.set(key,route.stops.map(id=>stopById.get(id)?.name??id));
  }
  const label=mode==="metro"?"Metro station":"Water Metro terminal";
  const orderedStops=[...network.stops].sort((first,second)=>first.name.localeCompare(second.name));

  return <div className="transit-network">
    <div className="transit-stop-select">
      <label htmlFor={stopInput}>{label}</label>
      <select id={stopInput} value={selected} onChange={event=>setSelected(event.target.value)}>
        <option value="">Choose a stop</option>
        {orderedStops.map(stop=><option key={stop.id} value={stop.id??""}>{stop.name}</option>)}
      </select>
    </div>
    {place&&<div className="stop-actions">
      <button type="button" className="secondary-button" onClick={()=>onUse(place,"pickup")}><MapPin size={14}/>Use as pickup</button>
      <button type="button" className="secondary-button" onClick={()=>onUse(place,"destination")}><MapPin size={14}/>Use as destination</button>
      <a className="text-button" href={mapDirectionsUrl(place)} target="_blank" rel="noreferrer">View on {mapLinkProvider} <ArrowUpRight size={14}/></a>
    </div>}
    {corridors.size>0&&<details>
      <summary>{mode==="metro"?"Rail lines":"Ferry routes"}</summary>
      <ul>{[...corridors].map(([key,stops])=><li key={key}>
        <strong>{stops[0]} → {stops.at(-1)}</strong>
        {stops.length>2&&<p className="muted">Via {stops.slice(1,-1).join(" · ")}</p>}
      </li>)}</ul>
    </details>}
  </div>;
}
