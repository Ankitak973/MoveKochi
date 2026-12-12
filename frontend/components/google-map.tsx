"use client";

import {useEffect,useRef,useState} from "react";
import {Compass,Crosshair,Layers3,LocateFixed,MapPin,Minus,Moon,Plus,RotateCw,Search,Sun,X} from "lucide-react";
import {api,validPoint} from "@/lib/client";
import {googleAuthFailure,kochiBounds,kochiCenter,loadGoogleMaps,resolveGooglePlace,searchGoogleMap} from "@/lib/google-maps";
import {categories,layerKeys,type LayerKey,type MapTheme,type NetworkMap} from "@/lib/kochi-map";
import {modes} from "@/lib/modes";
import type {Place,Point} from "@/lib/types";
import type {JourneyMapProps} from "./map";
import {PlaceAttribution} from "./place-attribution";
import {MapSelectionCard,type MapPinSelection} from "./map-selection-card";

type Props=JourneyMapProps & {onUnavailable:()=>void};
type GoogleView={map:google.maps.Map;Marker:typeof google.maps.marker.AdvancedMarkerElement};
const defaultLayers:Record<LayerKey,boolean>={metro:true,water:true,bus:false,railway:false,airport:false,ferry:false,hub:false};

function marker({map,Marker}:GoogleView,place:Place,label:string,color:string,kind:string,choose?:(place:Place)=>void){
  const overlay=new Marker({map,position:place,anchorTop:"-50%",gmpClickable:Boolean(choose),title:choose?`Select ${place.name} on map`:place.name,zIndex:
    kind==="endpoint-marker"?200:kind==="selected-marker"?300:kind==="search-marker"?100:10});
  const pin=document.createElement("span");
  pin.className=`kochi-marker ${kind}`;
  pin.style.setProperty("--marker-color",color);
  pin.textContent=label;
  pin.setAttribute("aria-hidden","true");
  overlay.append(pin);
  if(choose)overlay.addEventListener("gmp-click",()=>choose(place));
  return overlay;
}

function line(map:google.maps.Map,path:Point[],color:string,width:number,dashed=false){
  return new google.maps.Polyline({
    map,path:path.map(([lat,lng])=>({lat,lng})),strokeColor:color,strokeWeight:width,clickable:false,
    strokeOpacity:dashed?0:.88,zIndex:width>3?20:1,
    icons:dashed?[{icon:{path:"M 0,-1 0,1",strokeColor:color,strokeOpacity:1,scale:2},repeat:"9px"}]:undefined,
  });
}

function fit(map:google.maps.Map,points:{lat:number;lng:number}[]){
  if(points.length===1){map.panTo(points[0]);map.setZoom(15);return;}
  const bounds=new google.maps.LatLngBounds();
  points.forEach(point=>bounds.extend(point));
  map.fitBounds(bounds,{left:44,right:55,top:70,bottom:65});
  const listener=map.addListener("idle",()=>{listener.remove();if((map.getZoom()??0)>16)map.setZoom(16);});
}

export function GoogleJourneyMap({pickup,destination,journey,routeSelection,demo,picking,busy,onStartPicking,onUsePlace,onCancel,onClear,onSavePlace,onUnavailable}:Props){
  const surface=useRef<HTMLDivElement>(null);
  const unavailable=useRef(onUnavailable);
  const pickMode=useRef(picking);
  const tapVersion=useRef(0);
  const searchVersion=useRef(0);
  const [view,setView]=useState<GoogleView|null>(null);
  const [theme,setTheme]=useState<MapTheme>("light");
  const [network,setNetwork]=useState<NetworkMap|null>(null);
  const [layers,setLayers]=useState(defaultLayers);
  const [layersOpen,setLayersOpen]=useState(false);
  const [pin,setPin]=useState<MapPinSelection|null>(null);
  const [input,setInput]=useState("");
  const [hits,setHits]=useState<Place[]>([]);
  const [searching,setSearching]=useState(false);
  const [notice,setNotice]=useState("");
  const [canRotate,setCanRotate]=useState(false);
  const map=view?.map;
  const ready=Boolean(view);

  useEffect(()=>{unavailable.current=onUnavailable;},[onUnavailable]);
  useEffect(()=>{pickMode.current=picking;},[picking]);
  useEffect(()=>{
    const element=surface.current;
    if(!element)return;
    const controller=new AbortController();
    let instance:google.maps.Map|undefined;
    let click:google.maps.MapsEventListener|undefined;
    let rendering:google.maps.MapsEventListener|undefined;
    const fail=()=>{if(!controller.signal.aborted)unavailable.current();};
    window.addEventListener(googleAuthFailure,fail);
    loadGoogleMaps().then(async maps=>{
      const [{Map},{AdvancedMarkerElement}]=await Promise.all([
        maps.importLibrary("maps") as Promise<google.maps.MapsLibrary>,
        maps.importLibrary("marker") as Promise<google.maps.MarkerLibrary>,
      ]);
      if(controller.signal.aborted)return;
      const mapId=process.env.NEXT_PUBLIC_GOOGLE_MAP_ID;
      instance=new Map(element,{
        mapId:mapId||"DEMO_MAP_ID",center:kochiCenter,zoom:12,minZoom:10,maxZoom:19,
        renderingType:mapId?undefined:maps.RenderingType.RASTER,headingInteractionEnabled:true,colorScheme:theme==="dark"?"DARK":"LIGHT",
        restriction:{latLngBounds:kochiBounds,strictBounds:false},disableDefaultUI:true,clickableIcons:true,gestureHandling:"cooperative",
      });
      const updateRotation=()=>setCanRotate(instance?.getRenderingType()===maps.RenderingType.VECTOR);
      rendering=instance.addListener("renderingtype_changed",updateRotation);
      updateRotation();
      click=instance.addListener("click",(event:google.maps.MapMouseEvent|google.maps.IconMouseEvent)=>{
        const placeId="placeId" in event?event.placeId:undefined;
        if(!placeId&&!pickMode.current)return;
        if(!event.latLng)return;
        const {lat,lng}=event.latLng.toJSON();
        if(!validPoint(lat,lng))return;
        const version=++tapVersion.current;
        const point:Place={name:"Map pin",lat,lng,source:"manual"};
        if(placeId){
          event.stop();
          resolveGooglePlace(placeId).then(place=>{
            if(!controller.signal.aborted&&version===tapVersion.current)setPin({place});
          }).catch(()=>{
            if(!controller.signal.aborted&&version===tapVersion.current)setPin({place:point});
          });
        }else setPin({place:point});
      });
      setView({map:instance,Marker:AdvancedMarkerElement});
    }).catch(fail);
    return ()=>{
      controller.abort();
      click?.remove();
      rendering?.remove();
      if(instance)google.maps.event.clearInstanceListeners(instance);
      element.replaceChildren();
      window.removeEventListener(googleAuthFailure,fail);
    };
  },[theme]);

  useEffect(()=>{
    const controller=new AbortController();
    api<NetworkMap>("/transport/map",{signal:controller.signal}).then(setNetwork).catch(()=>{
      if(!controller.signal.aborted)setNotice("MoveKochi transport layers are temporarily unavailable.");
    });
    return ()=>controller.abort();
  },[]);

  useEffect(()=>{
    if(!view||!network)return;
    const overlays=layerKeys.filter(key=>layers[key]).flatMap(key=>{
      const {places,lines}=network[key];
      return [
        ...places.map(place=>marker(view,place,categories[key].symbol,categories[key].color,"transport-marker",selected=>{
          tapVersion.current++;setPin({place:selected,category:key});
        })),
        ...lines.map(track=>line(view.map,track.path,categories[key].color,3,key==="water")),
      ];
    });
    return ()=>overlays.forEach(overlay=>{if(overlay instanceof google.maps.Polyline)overlay.setMap(null);else overlay.map=null;});
  },[view,network,layers]);

  useEffect(()=>{
    if(!view)return;
    const endpoints=[pickup,destination].filter((place):place is Place=>Boolean(place));
    const markers=endpoints.map(place=>marker(view,place,place===pickup?"A":"B",place===pickup?"#11664f":"#203c57",
      "endpoint-marker",selected=>{tapVersion.current++;setPin({place:selected});}));
    const stops=new Set(endpoints.map(place=>`${place.lat},${place.lng}`));
    const lines=(journey?.segments??[]).flatMap(leg=>{
      for(const place of [leg.origin,leg.destination]){
        const id=`${place.lat},${place.lng}`;
        if(stops.has(id))continue;
        stops.add(id);
        markers.push(marker(view,place,"",modes[leg.mode].color,"interchange-marker",selected=>{tapVersion.current++;setPin({place:selected});}));
      }
      return leg.path.length>1?[line(view.map,leg.path,modes[leg.mode].color,5,leg.mode==="walk")]:[];
    });
    if(endpoints.length)fit(view.map,[...endpoints,...(journey?.segments.flatMap(leg=>[
      leg.origin,leg.destination,...leg.path.map(([lat,lng])=>({lat,lng})),
    ])??[])]);
    return ()=>{markers.forEach(overlay=>{overlay.map=null;});lines.forEach(overlay=>overlay.setMap(null));};
  },[view,pickup,destination,journey,routeSelection]);

  useEffect(()=>{
    if(!view)return;
    const markers=hits.map(place=>marker(view,place,"•","#126957","search-marker",selected=>{
      tapVersion.current++;setPin({place:selected});setHits([]);
    }));
    const selected=pin?marker(view,pin.place,"•","#09775d","selected-marker"):null;
    return ()=>{markers.forEach(overlay=>{overlay.map=null;});if(selected)selected.map=null;};
  },[view,hits,pin]);

  async function search(event:React.FormEvent){
    event.preventDefault();
    const term=input.trim();
    if(term.length<2)return;
    const version=++searchVersion.current;
    tapVersion.current++;
    setSearching(true);setNotice("");setHits([]);setPin(null);
    try{
      const places=await searchGoogleMap(term);
      if(version!==searchVersion.current)return;
      setHits(places);
      if(!places.length)setNotice("No Google Maps matches in the Kochi service area. Try the place name and neighbourhood.");
      else if(map)fit(map,places.slice(0,10));
    }catch{
      if(version===searchVersion.current)setNotice("Google place search is unavailable. Try again or pick a point on the map.");
    }finally{if(version===searchVersion.current)setSearching(false);}
  }

  function locate(){
    if(!navigator.geolocation){setNotice("This browser could not access your location.");return;}
    setNotice("Finding your location…");
    const version=++tapVersion.current;
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(version!==tapVersion.current)return;
      const {latitude:lat,longitude:lng}=coords;
      if(!validPoint(lat,lng)){setNotice("Your location is outside the Kochi service area.");return;}
      const place:Place={name:"Current location",lat,lng,area:"Device location",source:"manual"};
      setNotice("");setPin({place});map?.panTo(place);map?.setZoom(15);
    },()=>setNotice("Location permission was denied or your position is unavailable."),{timeout:10000,maximumAge:30000});
  }

  return <section className={`map-panel kochi-map google-map-panel ${theme} ${picking?"picking":""}`} aria-label="Journey map">
    <div className="live-map google-map-surface" ref={surface} aria-label="Google Maps of Kochi"/>
    <div className="kochi-map-toolbar">
      <form className="map-place-search" onSubmit={search}>
        <Search size={17} aria-hidden="true"/>
        <input aria-label="Search places on the map" type="search" autoComplete="off" maxLength={160}
          placeholder="Search Kochi" value={input} onChange={event=>setInput(event.target.value)}/>
        {(input||hits.length>0)&&<button type="button" className="map-search-clear" aria-label="Clear map search"
          onClick={()=>{searchVersion.current++;setSearching(false);setHits([]);setInput("");setNotice("");}}><X size={16}/></button>}
        <button type="submit" disabled={searching||input.trim().length<2}>{searching?"Searching…":"Search"}</button>
      </form>
      {hits.length>0&&<div className="kochi-map-matches"><ul aria-label="Map search results">{hits.map(place=><li key={place.id??`${place.lat},${place.lng}`}>
        <button type="button" onClick={()=>{tapVersion.current++;setPin({place});setHits([]);map?.panTo(place);map?.setZoom(15);}}>
          <MapPin size={15}/><span><strong>{place.name}</strong>{place.area&&<small>{place.area}</small>}</span>
        </button>
      </li>)}</ul><PlaceAttribution sources={hits.map(place=>place.source)}/></div>}
      {picking&&<div className="map-instruction"><Crosshair size={16}/> Tap a point or station
        <button type="button" className="icon-button tiny" onClick={()=>{setPin(null);onCancel();}} aria-label="Cancel map selection"><X size={15}/></button>
      </div>}
      {(notice)&&<p className="kochi-map-notice" role="status">{notice}</p>}
    </div>

    {!ready&&<p className="map-loading" role="status">Loading Google Maps…</p>}

    {ready&&<div className="map-controls kochi-map-controls">
      <button type="button" aria-label="Map layers" aria-expanded={layersOpen} onClick={()=>setLayersOpen(show=>!show)}><Layers3 size={18}/></button>
      <button type="button" aria-label={theme==="light"?"Use dark map":"Use light map"} onClick={()=>setTheme(theme==="light"?"dark":"light")}>
        {theme==="light"?<Moon size={18}/>:<Sun size={18}/>}
      </button>
      <div>
        <button type="button" aria-label="Zoom in" onClick={()=>map?.setZoom(Math.min(19,(map.getZoom()??12)+1))}><Plus size={18}/></button>
        <button type="button" aria-label="Zoom out" onClick={()=>map?.setZoom(Math.max(10,(map.getZoom()??12)-1))}><Minus size={18}/></button>
      </div>
      {canRotate&&<button type="button" aria-label="Rotate map" onClick={()=>map?.setHeading(((map.getHeading()??0)+30)%360)}><RotateCw size={17}/></button>}
      <button type="button" aria-label="Reset map to Kochi" onClick={()=>{map?.setHeading(0);map?.panTo(kochiCenter);map?.setZoom(12);}}><Compass size={18}/></button>
      <button type="button" aria-label="Find my location on the map" onClick={locate}><LocateFixed size={18}/></button>
      <button type="button" aria-label="Pick a place on map" aria-pressed={picking} disabled={busy} onClick={()=>picking?onCancel():onStartPicking()}><Crosshair size={18}/></button>
    </div>}

    {ready&&layersOpen&&<fieldset className="kochi-map-layers"><legend>Transport layers</legend>
      {layerKeys.map(key=><label key={key}><input type="checkbox" checked={layers[key]}
        onChange={event=>setLayers(old=>({...old,[key]:event.target.checked}))}/>
        <i style={{background:categories[key].color}}/>{categories[key].name}</label>)}
    </fieldset>}

    <MapSelectionCard pin={pin} journey={journey} busy={busy} demo={demo} onSavePlace={onSavePlace}
      onDismiss={()=>{tapVersion.current++;setPin(null);}} onChoose={(place,endpoint)=>{onUsePlace(place,endpoint);setPin(null);}} onClear={()=>{setPin(null);onClear();}}/>
  </section>;
}
