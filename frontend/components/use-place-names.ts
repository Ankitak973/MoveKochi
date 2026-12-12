"use client";

import {useEffect,useState} from "react";
import {resolvePlace} from "@/lib/client";
import type {PlaceRef} from "@/lib/types";

export function usePlaceNames(places:PlaceRef[]){
  const [names,setNames]=useState<Record<string,string>>({});
  const ids=[...new Set(places.flatMap(place=>!("name" in place)&&place.source==="google"?[place.id]:[]))].sort().join(",");
  useEffect(()=>{
    if(!ids)return;
    let active=true;
    Promise.all(ids.split(",").map(async id=>{
      const place=await resolvePlace({id,source:"google"}).catch(()=>null);
      return [id,place?.name] as const;
    })).then(entries=>{
      if(active)setNames(Object.fromEntries(entries.filter((entry):entry is readonly [string,string]=>Boolean(entry[1]))));
    });
    return ()=>{active=false;};
  },[ids]);
  return (place:PlaceRef)=>"name" in place?place.name:names[place.id]??"Saved place";
}
