"use client";

import {PlaceAttribution} from "./place-attribution";
import {MapSelectionCard,type MapPinSelection} from "./map-selection-card";

import {useEffect,useRef,useState} from "react";
import * as maplibre from "maplibre-gl";
import type {GeoJSONSource,Map as MapLibreMap} from "maplibre-gl";
import {Compass, Crosshair, Layers3, LocateFixed, MapPin, Minus, Moon, Plus, RotateCw, Search, Sun, X} from "lucide-react";
import {api,displayError,validPoint} from "@/lib/client";
import {applyTheme,categories,cityBounds,cityFeatures,cityView,journeyFeatures,layerKeys,mapStyle,position,transportFeatures,
  type CityGeography,type LayerKey,type MapTheme,type NetworkMap} from "@/lib/kochi-map";
import {labels} from "@/lib/map-data";
import {modes} from "@/lib/modes";
import type {Journey,Place} from "@/lib/types";

export type JourneyMapProps={
  pickup:Place|null; destination:Place|null; journey:Journey|null; routeSelection:number; demo:boolean; picking:boolean; busy:boolean;
  onStartPicking:()=>void; onUsePlace:(place:Place,endpoint:"pickup"|"destination")=>void; onCancel:()=>void; onClear:()=>void; onSavePlace?:(place:Place)=>void;
};
const defaultLayers:Record<LayerKey,boolean>={metro:true,water:true,bus:false,railway:false,airport:false,ferry:false,hub:false};

function marker(map:MapLibreMap,place:Place,label:string,color:string,kind:string,choose:(place:Place)=>void){
  const button=document.createElement("button");
  button.type="button";
  button.className=`kochi-marker ${kind}`;
  button.style.setProperty("--marker-color",color);
  button.textContent=label;
  button.title=place.name;
  button.setAttribute("aria-label",`Select ${place.name} on map`);
  button.addEventListener("click",event=>{event.stopPropagation();choose(place);});
  return new maplibre.Marker({element:button}).setLngLat(position(place)).addTo(map);
}

function cameraPadding(map:MapLibreMap){
  const cover=map.getContainer().closest(".workspace-grid")?.querySelector(".planner-column");
  const left=window.innerWidth>=960?(cover?.getBoundingClientRect().width??0)+55:45;
  return {left,right:55,top:72,bottom:56};
}

function motionTime(){
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches?0:440;
}

export function JourneyMap({pickup,destination,journey,routeSelection,demo,picking,busy,onStartPicking,onUsePlace,onCancel,onClear,onSavePlace}:JourneyMapProps){
  const surface=useRef<HTMLDivElement>(null);
  const map=useRef<MapLibreMap|null>(null);
  const pinMode=useRef(picking);
  const searchFlight=useRef<AbortController|null>(null);
  const [attempt,setAttempt]=useState(0);
  const [status,setStatus]=useState<"loading"|"ready"|"error">("loading");
  const [theme,setTheme]=useState<MapTheme>("light");
  const [network,setNetwork]=useState<NetworkMap|null>(null);
  const [layers,setLayers]=useState(defaultLayers);
  const [layersOpen,setLayersOpen]=useState(false);
  const [pin,setPin]=useState<MapPinSelection|null>(null);
  const [input,setInput]=useState("");
  const [hits,setHits]=useState<Place[]>([]);
  const [searching,setSearching]=useState(false);
  const [notice,setNotice]=useState("");
  const [dataNotice,setDataNotice]=useState("");
  const ready=status==="ready";

  useEffect(()=>{pinMode.current=picking;},[picking]);
  useEffect(()=>{
    if(!surface.current)return;
    let instance:MapLibreMap;
    try{
      maplibre.setWorkerUrl("/map-assets/maplibre-gl-worker.mjs");
      instance=new maplibre.Map({
        container:surface.current,style:mapStyle(),...cityView,maxBounds:cityBounds,minZoom:10,maxZoom:19,
        attributionControl:{compact:true},renderWorldCopies:false,
      });
    }catch{
      const report=setTimeout(()=>setStatus("error"),0);
      return ()=>clearTimeout(report);
    }
    map.current=instance;
    const controller=new AbortController();
    const resize=new ResizeObserver(()=>instance.resize());
    resize.observe(surface.current);
    instance.on("load",async()=>{
      instance.jumpTo({padding:cameraPadding(instance)});
      const streets=fetch("/kochi-map.json",{signal:controller.signal}).then(response=>{
        if(!response.ok)throw new Error();
        return response.json() as Promise<CityGeography>;
      }).then(data=>{if(!controller.signal.aborted)instance.getSource<GeoJSONSource>("city")?.setData(cityFeatures(data));})
        .catch(()=>{if(!controller.signal.aborted)setDataNotice("The street basemap is temporarily unavailable.");});
      const transport=api<NetworkMap>("/transport/map",{signal:controller.signal})
        .then(data=>{if(!controller.signal.aborted)setNetwork(data);})
        .catch(()=>{if(!controller.signal.aborted)setDataNotice("Transport layers are temporarily unavailable.");});
      await Promise.all([streets,transport]);
      if(controller.signal.aborted)return;
      const markReady=()=>{if(!controller.signal.aborted)setStatus("ready");};
      if(instance.loaded())markReady();
      else instance.once("idle",markReady);
    });
    instance.on("error",()=>{if(!instance.isStyleLoaded())setStatus("error");});
    instance.on("click",event=>{
      if(!pinMode.current)return;
      const {lat,lng}=event.lngLat;
      if(validPoint(lat,lng))setPin({place:{name:"Map pin",lat,lng,source:"manual"}});
    });
    return ()=>{
      controller.abort();
      searchFlight.current?.abort();
      resize.disconnect();
      map.current=null;
      instance.remove();
    };
  },[attempt]);

  useEffect(()=>{
    const instance=map.current;
    if(ready&&instance)applyTheme(instance,theme);
  },[ready,theme]);

  useEffect(()=>{
    const instance=map.current;
    if(!ready||!instance)return;
    const markers=labels.map(([name,lat,lng,weight])=>{
      const element=document.createElement("span");
      element.className=`kochi-map-label weight-${weight}`;
      element.textContent=name;
      return new maplibre.Marker({element,anchor:"center"}).setLngLat([lng,lat]).addTo(instance);
    });
    const visibility=()=>markers.forEach((item,index)=>{
      const weight=labels[index][3];
      item.getElement().hidden=(weight===2&&instance.getZoom()<12.2)||(weight===4&&instance.getZoom()<13);
    });
    instance.on("zoom",visibility);
    visibility();
    return ()=>{instance.off("zoom",visibility);markers.forEach(item=>item.remove());};
  },[ready]);

  useEffect(()=>{
    const instance=map.current;
    if(!ready||!instance||!network)return;
    instance.getSource<GeoJSONSource>("transport")?.setData(transportFeatures(network));
    const markers=layerKeys.flatMap(key=>{
      instance.setLayoutProperty(`transport-${key}`,"visibility",layers[key]?"visible":"none");
      return layers[key]?network[key].places.map(place=>marker(instance,place,categories[key].symbol,categories[key].color,
        "transport-marker",selected=>setPin({place:selected,category:key}))):[];
    });
    return ()=>markers.forEach(item=>item.remove());
  },[ready,network,layers]);

  useEffect(()=>{
    const instance=map.current;
    if(!ready||!instance)return;
    instance.getSource<GeoJSONSource>("journey")?.setData(journeyFeatures(journey));
    const markers:[Place|null,string,string,string][]=[
      [pickup,"A","#11664f","endpoint-marker"],[destination,"B","#203c57","endpoint-marker"],
    ];
    const bounds=new maplibre.LngLatBounds();
    const routeStops=new Set([pickup,destination].filter(Boolean).map(place=>`${place?.lat},${place?.lng}`));
    for(const leg of journey?.segments??[]){
      [leg.origin,leg.destination].forEach(place=>{
        bounds.extend(position(place));
        const key=`${place.lat},${place.lng}`;
        if(routeStops.has(key))return;
        routeStops.add(key);
        markers.push([place,"",modes[leg.mode].color,"interchange-marker"]);
      });
      leg.path.forEach(([lat,lng])=>bounds.extend([lng,lat]));
    }
    const displayed=markers.flatMap(([place,label,color,kind])=>{
      if(!place)return [];
      bounds.extend(position(place));
      return marker(instance,place,label,color,kind,selected=>setPin({place:selected}));
    });
    if(pickup&&destination)instance.fitBounds(bounds,{padding:cameraPadding(instance),maxZoom:15,duration:motionTime()});
    else if(pickup||destination)instance.easeTo({center:position((pickup??destination)!),zoom:14,
      padding:cameraPadding(instance),duration:motionTime()});
    return ()=>displayed.forEach(item=>item.remove());
  },[ready,pickup,destination,journey,routeSelection]);

  useEffect(()=>{
    const instance=map.current;
    if(!ready||!instance)return;
    const matches=hits.map(place=>marker(instance,place,"•","#126957","search-marker",selected=>setPin({place:selected})));
    const selected=pin?marker(instance,pin.place,"•","#09775d","selected-marker",()=>{}):null;
    if(selected)selected.getElement().tabIndex=-1;
    return ()=>{matches.forEach(item=>item.remove());selected?.remove();};
  },[ready,hits,pin]);

  async function search(event:React.FormEvent){
    event.preventDefault();
    const term=input.trim();
    if(term.length<2)return;
    searchFlight.current?.abort();
    const controller=new AbortController();
    searchFlight.current=controller;
    setSearching(true);setNotice("");setHits([]);setPin(null);
    try{
      const places=await api<Place[]>(`/locations/map-points?q=${encodeURIComponent(term)}`,{signal:controller.signal});
      if(controller.signal.aborted)return;
      setHits(places);
      if(!places.length)setNotice("No matches. Try the name with a neighbourhood or use Pick on map.");
      else if(map.current){
        const bounds=new maplibre.LngLatBounds();
        places.slice(0,10).forEach(place=>bounds.extend(position(place)));
        map.current.fitBounds(bounds,{padding:cameraPadding(map.current),maxZoom:15,duration:motionTime()});
      }
    }catch(error){if(!controller.signal.aborted)setNotice(displayError(error));}
    finally{if(!controller.signal.aborted)setSearching(false);}
  }

  function locate(){
    if(!navigator.geolocation){setNotice("This browser could not access your location.");return;}
    setNotice("Finding your location…");
    navigator.geolocation.getCurrentPosition(({coords})=>{
      const {latitude:lat,longitude:lng}=coords;
      if(!validPoint(lat,lng)){setNotice("Your location is outside the Kochi service area.");return;}
      const place:Place={name:"Current location",lat,lng,area:"Device location",source:"manual"};
      setNotice("");setPin({place});map.current?.easeTo({center:position(place),zoom:15,duration:motionTime()});
    },()=>setNotice("Location permission was denied or your position is unavailable."),{timeout:10000,maximumAge:30000});
  }

  return <section className={`map-panel kochi-map ${theme} ${picking?"picking":""}`} aria-label="Journey map">
    <div className="live-map maplibre-surface" ref={surface} aria-label="Interactive map of Kochi"/>
    <div className="kochi-map-toolbar">
      <form className="map-place-search" onSubmit={search}>
        <Search size={17} aria-hidden="true"/>
        <input aria-label="Search places on the map" type="search" autoComplete="off" maxLength={160}
          placeholder="Search Kochi" value={input} onChange={event=>setInput(event.target.value)}/>
        {(input||hits.length>0)&&<button type="button" className="map-search-clear" aria-label="Clear map search"
          onClick={()=>{searchFlight.current?.abort();setSearching(false);setHits([]);setInput("");setNotice("");}}><X size={16}/></button>}
        <button type="submit" disabled={searching||input.trim().length<2}>{searching?"Searching…":"Search"}</button>
      </form>
      {hits.length>0&&<div className="kochi-map-matches"><ul aria-label="Map search results">{hits.map(place=><li key={place.id??position(place).join(",")}>
        <button type="button" onClick={()=>{setPin({place});setHits([]);map.current?.easeTo({center:position(place),zoom:15,duration:motionTime()});}}>
          <MapPin size={15}/><span><strong>{place.name}</strong>{place.area&&<small>{place.area}</small>}</span>
        </button>
      </li>)}</ul><PlaceAttribution sources={hits.map(place=>place.source)}/></div>}
      {picking&&<div className="map-instruction"><Crosshair size={16}/> Tap a point or station
        <button type="button" className="icon-button tiny" onClick={()=>{setPin(null);onCancel();}} aria-label="Cancel map selection"><X size={15}/></button>
      </div>}
      {(notice||dataNotice)&&<p className="kochi-map-notice" role="status">{notice||dataNotice}</p>}
    </div>

    {status==="loading"&&<p className="map-loading" role="status">Loading Kochi map…</p>}
    {status==="error"&&<div className="map-unavailable"><strong>Interactive map unavailable</strong>
      <span>Try again with WebGL enabled. Address search and route results remain available.</span>
      <button type="button" className="secondary-button" onClick={()=>{setStatus("loading");setDataNotice("");setAttempt(value=>value+1);}}>Retry map</button>
    </div>}

    {ready&&<div className="map-controls kochi-map-controls">
      <button type="button" aria-label="Map layers" aria-expanded={layersOpen} onClick={()=>setLayersOpen(show=>!show)}><Layers3 size={18}/></button>
      <button type="button" aria-label={theme==="light"?"Use dark map":"Use light map"} onClick={()=>setTheme(theme==="light"?"dark":"light")}>
        {theme==="light"?<Moon size={18}/>:<Sun size={18}/>}
      </button>
      <div>
        <button type="button" aria-label="Zoom in" onClick={()=>map.current?.zoomIn({duration:motionTime()})}><Plus size={18}/></button>
        <button type="button" aria-label="Zoom out" onClick={()=>map.current?.zoomOut({duration:motionTime()})}><Minus size={18}/></button>
      </div>
      <button type="button" aria-label="Rotate map" onClick={()=>map.current?.rotateTo((map.current.getBearing()+30)%360,{duration:motionTime()})}><RotateCw size={17}/></button>
      <button type="button" aria-label="Reset map to Kochi" onClick={()=>{if(map.current)map.current.easeTo({...cityView,padding:cameraPadding(map.current),duration:motionTime()});}}><Compass size={18}/></button>
      <button type="button" aria-label="Find my location on the map" onClick={locate}><LocateFixed size={18}/></button>
      <button type="button" aria-label="Pick a place on map" aria-pressed={picking} disabled={busy} onClick={()=>picking?onCancel():onStartPicking()}><Crosshair size={18}/></button>
    </div>}

    {ready&&layersOpen&&<fieldset className="kochi-map-layers"><legend>Transport layers</legend>
      {layerKeys.map(key=><label key={key}><input type="checkbox" checked={layers[key]}
        onChange={event=>setLayers(old=>({...old,[key]:event.target.checked}))}/>
        <i style={{background:categories[key].color}}/>{categories[key].name}</label>)}
    </fieldset>}

    <MapSelectionCard pin={pin} journey={journey} busy={busy} demo={demo} onSavePlace={onSavePlace}
      onDismiss={()=>{setPin(null);}} onChoose={(place,endpoint)=>{onUsePlace(place,endpoint);setPin(null);}} onClear={()=>{setPin(null);onClear();}}/>
  </section>;
}
