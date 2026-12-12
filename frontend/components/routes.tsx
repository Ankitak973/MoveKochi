"use client";

import {useId,useState} from "react";
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronDown, ChevronRight, ChevronUp, Clock3, Footprints, GitCompareArrows, MapPin, Navigation, Route as RouteIcon, Sparkles, Ticket, TriangleAlert} from "lucide-react";
import {motion, useReducedMotion} from "framer-motion";
import {distanceText,minutes,money} from "@/lib/client";
import {mapDirectionsUrl,mapLinkProvider} from "@/lib/openstreetmap";
import {googleMapUrl} from "@/lib/google-maps";
import {modes} from "@/lib/modes";
import {isGoogleWalk} from "@/lib/walking-route";
import type {Journey,Mode,Place,Preference,Result,Segment} from "@/lib/types";

export const preferences: {id:Preference;label:string}[] = [
  {id:"balanced",label:"Balanced"},{id:"cheapest",label:"Cheapest"},{id:"fastest",label:"Fastest"},{id:"comfort",label:"Comfort"},
];
const recommendationHeading: Record<Preference,string> = {
  balanced:"Best overall",cheapest:"Best for saving money",fastest:"Best for saving time",comfort:"Best for comfort",
};
const confidence: Record<string,string> = {demo:"Illustrative fare",estimated:"Estimated fare",published:"Published fare",unknown:"Fare unavailable",live:"Live fare"};
const rideModes=new Set<Mode>(["taxi","uber_auto","bike","rapido_auto"]);
const metroTickets="/api/transport/metro/tickets";
const dedupeModes=(route:Journey)=>route.segments.map(leg=>leg.mode).filter((mode,i,all)=>i===0||mode!==all[i-1]);
const sequence=(route:Journey)=>dedupeModes(route).map(mode=>modes[mode].title).join(" + ");
const routePageSize=12;

function routeOrder(routes:Journey[]){
  const featured:Journey[]=[];
  const remaining:Journey[]=[];
  const seen=new Set<string>();
  for(const route of routes){
    const key=sequence(route);
    if(seen.has(key))remaining.push(route);
    else{
      seen.add(key);
      featured.push(route);
    }
  }
  const direct=featured.slice(1).filter(route=>route.segments.length===1);
  const transfers=featured.slice(1).filter(route=>route.segments.length>1);
  return [...featured.slice(0,1),...direct,...transfers,...remaining];
}

function routeStops(route:Journey){
  const stops=route.segments.filter(leg=>leg.mode!=="walk").flatMap(leg=>[leg.origin.name,leg.destination.name]);
  return stops.filter((name,index)=>index===0||name!==stops[index-1]).join(" → ");
}
const usesMode=(route:Journey,mode:Mode)=>route.segments.some(leg=>leg.mode===mode);
const usesWater=(route:Journey)=>usesMode(route,"water");
const filters=[
  {id:"all",label:"All routes"},
  {id:"transit",label:"Public transport"},
  {id:"direct",label:"Direct rides"},
  {id:"metro",label:"Metro"},
  {id:"water",label:"Water Metro"},
  {id:"both",label:"Metro + Water Metro"},
] as const;
type RouteFilter=typeof filters[number]["id"];
function matchesFilter(route:Journey,filter:RouteFilter){
  if(filter==="all")return true;
  if(filter==="transit")return route.involves_transit;
  if(filter==="direct")return route.segments.length===1&&route.segments[0].mode!=="walk"&&!route.involves_transit;
  if(filter==="both")return usesMode(route,"metro")&&usesWater(route);
  return usesMode(route,filter);
}
const simulated=(route:Journey,result:Result)=>!isGoogleWalk(route)&&
  (result.mode==="demo"||route.segments.some(leg=>leg.availability==="illustrative"));

function routeAction(leg:Segment){
  if(leg.mode==="metro")return {href:metroTickets,label:"Book on WhatsApp",Icon:Ticket};
  if(leg.mode==="water")return {href:mapDirectionsUrl(leg.origin,null),label:"View boarding terminal",Icon:MapPin};
  const label=leg.mode==="walk"?`Walk to ${leg.destination.name}`:rideModes.has(leg.mode)?"Open road directions":`Directions for ${modes[leg.mode].title}`;
  return {href:mapDirectionsUrl(leg.origin,leg.destination,[leg]),label,Icon:leg.mode==="walk"?Footprints:Navigation};
}

export function ModeIcon({mode,size=17}:{mode:Mode;size?:number}){
  const info=modes[mode],Icon=info.icon;
  return <span className="mode-icon" style={{color:info.color,backgroundColor:info.soft}}><Icon size={size}/></span>;
}

export function ModeSequence({journey}:{journey:Journey}){
  return <div className="mode-sequence" aria-label={sequence(journey)}>
    {dedupeModes(journey).map((mode,index)=><span key={`${mode}-${index}`}>
      {index>0&&<ChevronRight aria-hidden="true" size={12}/>}<ModeIcon mode={mode} size={14}/>
      <b>{modes[mode].title}</b></span>)}
  </div>;
}

type Props = {
  result: Result; pickup:Place; destination:Place; preference:Preference; onPreference:(p:Preference)=>void;
  onEdit:()=>void; onSelect:(j:Journey)=>void; onInspect:(j:Journey)=>void; active:Journey|null;
  onCompare:(ids:string[])=>void; compared:Journey[]|null; onCloseCompare:()=>void; reranking:boolean;
};

export function RouteResults({result,pickup,destination,preference,onPreference,onEdit,onSelect,onInspect,active,onCompare,compared,onCloseCompare,reranking}:Props){
  const [sort,setSort]=useState("recommended");
  const [checked,setChecked]=useState<string[]>([]);
  const [expanded,setExpanded]=useState(true);
  const [requestedFilter,setFilter]=useState<RouteFilter>("all");
  const [visibleCount,setVisibleCount]=useState(routePageSize);
  const sheetId=useId();
  const reduceMotion=useReducedMotion();
  const availableFilters=filters.filter(option=>option.id==="all"||result.routes.some(route=>matchesFilter(route,option.id)));
  const filter=availableFilters.some(option=>option.id===requestedFilter)?requestedFilter:"all";
  const best=result.routes.find(route=>route.score!==null);
  const candidates=result.routes.filter(route=>route.id!==best?.id);
  const alternate=candidates.find(route=>route.involves_transit!==best?.involves_transit)??candidates[0];
  const airportAlternatives=[
    {label:"Airport feeder connection",journey:candidates.find(route=>usesMode(route,"bus"))},
    {label:"Metro with a car connection",journey:candidates.find(route=>usesMode(route,"metro")&&usesMode(route,"taxi")&&!usesMode(route,"bus"))},
  ];
  const alternatives=result.airport_transfer&&airportAlternatives.some(option=>option.journey)?airportAlternatives:
    [{label:alternate?.involves_transit?"Public transport alternative":"Other travel option",journey:alternate}];
  const cheapest=[...result.routes].sort((a,b)=>(a.fare??Infinity)-(b.fare??Infinity))[0];
  const fastest=[...result.routes].sort((a,b)=>a.seconds-b.seconds)[0];
  const shortestWalk=[...result.routes].sort((a,b)=>a.walk_meters-b.walk_meters)[0];
  const sorts:Record<string,(a:Journey,b:Journey)=>number> = {
    cheapest:(a,b)=>(a.fare??Infinity)-(b.fare??Infinity),fastest:(a,b)=>a.seconds-b.seconds,
    walk:(a,b)=>a.walk_meters-b.walk_meters,transfers:(a,b)=>a.transfers-b.transfers,
  };
  const matching=result.routes.filter(route=>matchesFilter(route,filter));
  const routes=sorts[sort]?[...matching].sort(sorts[sort]):routeOrder(matching);

  function showRoutes(next:RouteFilter){
    setFilter(next);
    setVisibleCount(routePageSize);
    const top=result.routes.find(route=>matchesFilter(route,next));
    if(top&&(!active||!matchesFilter(active,next)))onSelect(top);
  }

  return <section className="result-panel route-sheet" data-expanded={expanded}>
    <button type="button" className="route-sheet-toggle" aria-expanded={expanded} aria-controls={sheetId}
      onClick={()=>setExpanded(value=>!value)}>
      <span><strong>{expanded?"Hide routes":"Compare routes"}</strong>
        <small>{active?`${sequence(active)} · ${minutes(active.seconds)} · ${money(active.fare)}`:`${result.routes.length} route options`}</small></span>
      {expanded?<ChevronDown size={18}/>:<ChevronUp size={18}/>}
    </button>
    <div id={sheetId} className="route-sheet-content">
    <button type="button" className="text-button back" onClick={onEdit}><ArrowLeft size={16}/> Edit journey</button>
    <h1>Best ways to get there</h1>
    <p className="journey-endpoints">{pickup.name} <ArrowRight size={14}/> {destination.name}</p>
    {result.airport_transfer?<p className="result-count">{result.routes.length} routes found · Airport car estimates include a 10-minute pickup allowance.</p>:
      result.routes.length>0&&<p className="result-count">{result.routes.length} routes found{result.routes.some(route=>route.involves_transit)&&" · Transit times assume typical service"}</p>}
    {result.warnings.length>0 && <div className="service-notices" role="status"><TriangleAlert size={16}/><div>{result.warnings.map(message=><p key={message}>{message}</p>)}</div></div>}
    {result.walking_directions_unavailable&&<div className="service-notices" role="status"><TriangleAlert size={16}/><div>
      <p>Google Maps walking directions are temporarily unavailable here.</p>
      <a className="text-button" href={googleMapUrl(pickup,destination,[{mode:"walk",destination}])} target="_blank" rel="noreferrer">Open walking directions in Google Maps <ArrowUpRight size={14}/></a>
    </div></div>}
    {result.routes.length>0 && <>
      <div className="preferences-tabs" aria-label="Route preference">{preferences.map(p=>
        <button key={p.id} aria-pressed={p.id===preference} disabled={reranking}
          onClick={()=>{setFilter("all");onPreference(p.id);}}>{p.label}</button>)}</div>
      {availableFilters.length>1&&<div className="preferences-tabs route-mode-tabs" role="group" aria-label="Route options">
        {availableFilters.map(option=><button key={option.id} type="button" aria-pressed={filter===option.id}
          onClick={()=>showRoutes(option.id)}>{option.label}</button>)}
      </div>}
      {best&&<section className="smart-comparison" aria-label="Automatic recommendation">
        <h2><Sparkles size={16}/> {recommendationHeading[preference]}</h2>
        <p><strong>{sequence(best)}</strong> · {minutes(best.seconds)} · {money(best.fare)}</p>
        <p>{distanceText(best.walk_meters)} walking · {best.transfers} {best.transfers===1?"transfer":"transfers"}</p>
        {alternatives.map(({label,journey})=>journey&&<p key={label} className="smart-alternative"><span>{label}</span><br/>
          <strong>{sequence(journey)}</strong> · {minutes(journey.seconds)} · {money(journey.fare)}
          {" "}<span>({distanceText(journey.walk_meters)} walking, {journey.transfers} {journey.transfers===1?"transfer":"transfers"})</span></p>)}
        {(simulated(best,result)||alternatives.some(({journey})=>journey&&simulated(journey,result)))&&<small>Comparison uses demo estimates.</small>}
        {active?.id!==best.id&&<button type="button" className="text-button" onClick={()=>{setFilter("all");onSelect(best);}}>Show recommended route <ArrowRight size={14}/></button>}
      </section>}
      <div className="results-tools">
        <label><ArrowDown size={14}/><span className="sr-only">Sort routes</span><select value={sort}
          onChange={event=>{setSort(event.target.value);setVisibleCount(routePageSize);}}>
          <option value="recommended">Recommended first</option><option value="cheapest">Cheapest</option><option value="fastest">Fastest</option>
          <option value="walk">Least walking</option><option value="transfers">Fewest transfers</option>
        </select><ChevronDown size={13}/></label>
        <button className="text-button" disabled={checked.length<2||reranking} onClick={()=>onCompare(checked)}>
          <GitCompareArrows size={15}/> Compare{checked.length ? ` (${checked.length})` : ""}
        </button>
      </div>
      {compared&&<section className="comparison">
        <div><h2>Compare journeys</h2><button className="text-button" onClick={onCloseCompare}>Close</button></div>
        <div className="table-scroll"><table><thead><tr><th>Journey</th>{compared.map(j=><th key={j.id}>{sequence(j)}</th>)}</tr></thead>
        <tbody>{[
          ["Fare", (j:Journey)=>money(j.fare)],["Total time",(j:Journey)=>minutes(j.seconds)],["Waiting",(j:Journey)=>minutes(j.wait_seconds)],
          ["Walking",(j:Journey)=>distanceText(j.walk_meters)],["Transfers",(j:Journey)=>j.transfers],
          ["Fare source",(j:Journey)=>confidence[j.fare_confidence]],
        ].map(([label,metric])=><tr key={String(label)}><th>{String(label)}</th>{compared.map(j=><td key={j.id}>{(metric as (x:Journey)=>string|number)(j)}</td>)}</tr>)}</tbody></table></div>
      </section>}
      <div className="route-list">
        {routes.slice(0,visibleCount).map((route,index)=>{
          const recommended=route.id===best?.id;
          const selected=active?.id===route.id;
          const sample=simulated(route,result);
          const next=selected?routeAction(route.segments[0]):null;
          const metroLater=route.segments[0].mode!=="metro"&&route.segments.some(leg=>leg.mode==="metro");
          const labels=[recommended?"Best overall":"",filter!=="all"&&route.id===matching[0]?.id&&!recommended?"Best match":"",
            route.id===cheapest?.id&&route.fare!==null?"Cheapest":"",
            route.id===fastest?.id?"Fastest":"",route.id===shortestWalk?.id?"Least walking":""].filter(Boolean);
          return <motion.article key={route.id} initial={reduceMotion?false:{y:5}}
            animate={{y:0}} transition={{duration:.18,delay:reduceMotion?0:Math.min(.12,index*.025)}}
            className={`route-card ${recommended?"recommended":""} ${active?.id===route.id?"selected":""}`}>
            <div className="route-labels">
              <div>{labels.map(label=><span className={label==="Best overall"?"best":""} key={label}>{label==="Best overall"&&<Sparkles size={12}/>} {label}</span>)}</div>
              <label className="compare-checkbox"><input type="checkbox" aria-label={`Compare ${sequence(route)}`} checked={checked.includes(route.id)}
                disabled={checked.length>=4&&!checked.includes(route.id)}
                onChange={event=>setChecked(event.target.checked?[...checked,route.id]:checked.filter(id=>id!==route.id))}/></label>
            </div>
            <button className="route-main" onClick={()=>onSelect(route)} aria-label={`Show ${sequence(route)} on map`} aria-pressed={active?.id===route.id}>
              <ModeSequence journey={route}/>
              {route.involves_transit&&<span className="route-stops">{routeStops(route)}</span>}
              <span className="route-main-metrics"><span><strong>{minutes(route.seconds)}</strong><small>Estimated journey time</small></span>
                <span><strong>{money(route.fare)}</strong><small>{confidence[route.fare_confidence]??"Fare estimate"}</small></span></span>
            </button>
            {sample&&<p className="route-data-label"><Clock3 size={13}/> Demo estimate</p>}
            {isGoogleWalk(route)&&<p className="route-data-label"><Footprints size={13}/> Google Maps walking directions</p>}
            <div className="route-meta"><span><Footprints size={13}/>{distanceText(route.walk_meters)} walk</span><span><RouteIcon size={13}/>{distanceText(route.meters)}</span>
              <span>{route.transfers} {route.transfers===1?"transfer":"transfers"}</span></div>
            {recommended&&<p className="score"><Sparkles size={15}/><span><b>Smart Choice · {route.score}/100</b>{route.explanation}</span></p>}
            {route.score===null&&!recommended&&<p className="muted route-no-score">Insufficient fare data for Smart Choice.</p>}
            <div className="route-card-actions">
              {next&&<a className="primary-button route-next-action" href={next.href} target="_blank" rel="noreferrer"><next.Icon size={15}/>{next.label}<ArrowUpRight size={13}/></a>}
              {selected&&metroLater&&<a className="text-button" href={metroTickets} target="_blank" rel="noreferrer"><Ticket size={15}/>Book on WhatsApp</a>}
              <button className="route-detail-link" onClick={()=>onInspect(route)}>Journey details <ArrowRight size={15}/></button>
            </div>
          </motion.article>;
        })}
      </div>
      {routes.length>visibleCount&&<div className="route-more">
        <small aria-live="polite">Showing {visibleCount} of {routes.length} routes</small>
        <button type="button" className="secondary-button" onClick={()=>setVisibleCount(count=>count+routePageSize)}>
          Show more routes <ChevronDown size={15}/>
        </button>
      </div>}
    </>}
    {!result.routes.length&&<div className="empty-state"><RouteIcon size={28}/><strong>No suitable routes found</strong>
      <p>{result.airport_transfer?"Check the airport terminal and pickup location.":"Try nearby locations or allow more walking or transfers in your preferences."}</p>
      <button className="secondary-button" onClick={onEdit}>Edit journey</button></div>}
    </div>
  </section>;
}

export function JourneyDetails({journey,onBack,onSave,demo}:{journey:Journey;onBack:()=>void;onSave:()=>void;demo:boolean}){
  const first=journey.segments[0].origin,last=journey.segments.at(-1)!.destination;
  const external=mapDirectionsUrl(first,last,journey.segments);
  const firstLeg=journey.segments[0];
  const start=mapDirectionsUrl(firstLeg.origin,firstLeg.destination,[firstLeg]);
  return <section className="detail-panel">
    <button className="text-button back" onClick={onBack}><ArrowLeft size={16}/> Back to routes</button>
    <h1>Journey details</h1>
    <p className="journey-endpoints">{first.name} <ArrowRight size={14}/> {last.name}</p>
    <ModeSequence journey={journey}/>
    <div className="detail-summary">
      <span><small>Estimated time</small><b>{minutes(journey.seconds)}</b></span>
      <span><small>{confidence[journey.fare_confidence]}</small><b>{money(journey.fare)}</b></span>
      <span><small>Walking</small><b>{distanceText(journey.walk_meters)}</b></span>
    </div>
    <div className="route-meta"><span><Clock3 size={14}/> {minutes(journey.wait_seconds)} waiting</span>
      <span><RouteIcon size={14}/> {journey.transfers} {journey.transfers===1?"transfer":"transfers"}</span></div>
    {journey.time_saved!==null&&<p className="muted detail-savings">{journey.time_saved} min faster than the slowest option considered.</p>}
    <div className="timeline">
      <div className="timeline-end"><MapPin size={17}/><div><strong>{first.name}</strong><small>Pickup</small></div></div>
      {journey.segments.map((leg,index)=>{
        const transit=leg.mode==="metro"||leg.mode==="water"||leg.mode==="bus";
        const intermediate=leg.stops.slice(1,-1);
        const booking=leg.booking_url&&leg.booking_label!=="Water Metro timetable";
        return <article className="timeline-leg" key={`${leg.mode}-${index}`}>
        <ModeIcon mode={leg.mode}/>
        <div><h3>{leg.provider}</h3>
          {leg.transfer_seconds>0&&<p>Connection time · {minutes(leg.transfer_seconds)}</p>}
          {leg.wait_seconds>0&&<p>Estimated wait · {minutes(leg.wait_seconds)}</p>}
          {transit?<div className="boarding-details">
            {leg.toward&&<strong>Toward {leg.toward}</strong>}
            <p>Board at {leg.origin.name}</p>
            <p>Get off at {leg.destination.name}</p>
            {intermediate.length>0&&<details>
              <summary>{intermediate.length} {intermediate.length===1?"stop":"stops"} along the way</summary>
              <ol>{intermediate.map((place,i)=><li key={`${place.id}-${i}`}>{place.name}</li>)}</ol>
            </details>}
          </div>:<p>{leg.origin.name} → {leg.destination.name}</p>}
          <p>About {minutes(leg.seconds)} · {distanceText(leg.meters)}</p>
          <p><b>{money(leg.fare)}</b> · {confidence[leg.fare_confidence]}</p>
          <small>Time source: {leg.time_source}. Fare source: {leg.fare_source}.</small>
          {leg.time_note&&<small>{leg.time_note}</small>}
          {leg.availability==="unconfirmed"&&<small>Check current availability and pricing with the provider.</small>}
          {(leg.mode==="metro"||leg.mode==="walk"||rideModes.has(leg.mode)||booking)&&<div className="segment-actions">
            {leg.mode==="walk"&&leg.meters>0&&<a className="text-button" href={mapDirectionsUrl(leg.origin,leg.destination,[leg])}
              target="_blank" rel="noreferrer"><Footprints size={15}/>Walking directions <ArrowUpRight size={13}/></a>}
            {rideModes.has(leg.mode)&&<a className="secondary-button" href={mapDirectionsUrl(leg.origin,leg.destination,[leg])}
              target="_blank" rel="noreferrer"><Navigation size={15}/>Open road directions <ArrowUpRight size={13}/></a>}
            {leg.mode==="metro"?<a className="text-button detail-book" href="/api/transport/metro/tickets" target="_blank" rel="noreferrer">
              <Ticket size={15}/>Book Metro Ticket on WhatsApp <ArrowUpRight size={13}/></a>:
              booking&&leg.booking_url&&<a className="text-button detail-book" href={leg.booking_url} target="_blank" rel="noreferrer">
              <Ticket size={15}/>{leg.booking_label}<ArrowUpRight size={13}/></a>}
            {(leg.mode==="taxi"||leg.mode==="uber_auto")&&leg.booking_url?.includes("/looking")&&<a className="text-button detail-book" href={leg.booking_url.replace("/looking?","/?")} target="_blank" rel="noreferrer">Uber web fallback <ArrowUpRight size={13}/></a>}
          </div>}
          {leg.mode==="metro"&&<small>Send “Hi” in WhatsApp and choose QR Ticket.</small>}
        </div>
      </article>;})}
      <div className="timeline-end"><Check size={16}/><div><strong>{last.name}</strong><small>Destination</small></div></div>
    </div>
    <div className="detail-actions">
      {!demo&&<a href={start} target="_blank" rel="noreferrer" className="primary-button">Start journey <ArrowUpRight size={16}/></a>}
      <a href={external} target="_blank" rel="noreferrer" className="secondary-button">View on {mapLinkProvider} <ArrowUpRight size={15}/></a>
      <button className="secondary-button" onClick={onSave}>Save journey</button>
    </div>
    {demo&&!isGoogleWalk(journey)&&<p className="muted">Illustrative journey. Street times and fares are estimates.</p>}
  </section>;
}
