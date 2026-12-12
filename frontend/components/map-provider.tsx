"use client";

import dynamic from "next/dynamic";
import {useState} from "react";
import {googleMapsKey} from "@/lib/google-maps";
import {isGoogleWalk} from "@/lib/walking-route";
import type {JourneyMapProps} from "./map";

const GoogleMap=dynamic(()=>import("./google-map").then(module=>module.GoogleJourneyMap));
const OfflineMap=dynamic(()=>import("./map").then(module=>module.JourneyMap));

export function JourneyMap(props:JourneyMapProps){
  const [failed,setFailed]=useState(false);
  if(googleMapsKey&&!failed)return <GoogleMap {...props} onUnavailable={()=>setFailed(true)}/>;
  const journey=props.journey&&isGoogleWalk(props.journey)
    ? {...props.journey,segments:[{...props.journey.segments[0],path:[]}]} : props.journey;
  return <>
    {failed&&<p className="map-provider-status" role="status">Google Maps could not load. Showing MoveKochi’s offline map.</p>}
    <OfflineMap {...props} journey={journey}/>
  </>;
}
