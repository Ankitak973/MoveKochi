"use client";

import {useState} from "react";
import {ArrowRight, CalendarDays, Clock3, Pencil, Repeat, Trash2} from "lucide-react";
import {displayError,minutes,money,placeRef} from "@/lib/client";
import {downloadReminder,newCommuteId,weekdaySchedule,weekdays} from "@/lib/commute";
import {modes} from "@/lib/modes";
import type {Commute,Mode,Place,PlaceRef,Prediction,Schedule} from "@/lib/types";
import {usePlaceNames} from "./use-place-names";
import {LocationInput} from "./location-input";

const choices=Object.keys(modes) as Mode[];
export function placeName(place:PlaceRef){return "name" in place?place.name:"Google Maps place";}

type Props={items:Commute[]; draft:Commute|null; suggestions:Prediction[];
  onSave:(item:Commute)=>Promise<void>;onRemove:(id:string)=>Promise<void>;
  onOpen:(item:Commute,arrival?:boolean)=>void;onCloseDraft:()=>void};
export function CommutePanel({items,draft,suggestions,onSave,onRemove,onOpen,onCloseDraft}:Props){
  const [edit,setEdit]=useState<Commute|null>(null);
  const [status,setStatus]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const editing=edit??draft;
  const update=(values:Partial<Commute>)=>{if(editing)setEdit({...editing,...values});};
  const close=()=>{setEdit(null);onCloseDraft();};
  const [creating,setCreating]=useState(false);
  const [confirming,setConfirming]=useState<string|null>(null);
  const [from,setFrom]=useState<Place|null>(null),[to,setTo]=useState<Place|null>(null);
  const [newName,setNewName]=useState("");
  const schedule=editing?.schedule;
  const [limit,setLimit]=useState(8);
  const visible=items.slice(0,limit);
  const address=usePlaceNames([...visible.flatMap(item=>[item.pickup,item.destination]),...(editing?[editing.pickup,editing.destination]:[])]);
  function patchSchedule(values:Partial<Schedule>){if(schedule)update({schedule:{...schedule,...values}});}
  async function apply(item:Commute){
    if(!item.name.trim()){setError("Enter a journey name.");return;}
    setBusy(true);setError("");
    try{await onSave({...item,name:item.name.trim()});close();setCreating(false);setStatus("Journey saved.");}
    catch(err){setError(displayError(err));}
    finally{setBusy(false);}
  }
  return <section className="secondary-page">
    <div className="secondary-heading"><Repeat/><h1>Commutes</h1></div>
    <button type="button" className="primary-button" onClick={()=>{close();setCreating(!creating);setFrom(null);setTo(null);setNewName("");}}>{creating?"Cancel new journey":"New journey"}</button>
    {error&&<p role="alert" className="inline-error">{error}</p>}{status&&<p role="status" className="inline-success">{status}</p>}
    {creating&&<form className="sub-card settings-form" onSubmit={event=>{
      event.preventDefault();
      if(!from||!to){setError("Select both places from the suggestions.");return;}
      if(from.lat===to.lat&&from.lng===to.lng){setError("Choose different locations.");return;}
      setCreating(false);
      setEdit({id:newCommuteId(),name:newName.trim(),pickup:placeRef(from),destination:placeRef(to),
        preference:"balanced",options:{},preferred_modes:[]});
    }}>
      <label>Journey name<input required maxLength={80} value={newName} onChange={e=>setNewName(e.target.value)}/></label>
      <LocationInput kind="pickup" value={from} reset={0} fallback={suggestions} onChange={setFrom} onTyping={()=>setFrom(null)} onError={setError}/>
      <LocationInput kind="destination" value={to} reset={0} fallback={suggestions} onChange={setTo} onTyping={()=>setTo(null)} onError={setError}/>
      <div><button className="primary-button">Continue</button></div>
    </form>}
    {editing&&<form className="sub-card settings-form commute-editor" onSubmit={event=>{event.preventDefault();void apply(editing);}}>
      <h2>{items.some(item=>item.id===editing.id)?"Edit journey":"Save journey"}</h2>
      <label>Journey name<input required maxLength={80} value={editing.name} onChange={e=>update({name:e.target.value})}/></label>
      <p>{address(editing.pickup)} → {address(editing.destination)}</p>
      <LocationInput key={editing.id+"pickup"} kind="pickup" value={"lat" in editing.pickup?editing.pickup:null} reset={0} fallback={suggestions}
        onChange={place=>{if(place)update({pickup:placeRef(place)});}} onTyping={()=>{}} onError={setError}/>
      <LocationInput key={editing.id+"destination"} kind="destination" value={"lat" in editing.destination?editing.destination:null} reset={0} fallback={suggestions}
        onChange={place=>{if(place)update({destination:placeRef(place)});}} onTyping={()=>{}} onError={setError}/>
      <label>Route preference<select value={editing.options.objective??editing.preference} onChange={e=>{
        const value=e.target.value;
        update(value==="walking"||value==="transfers"?{options:{...editing.options,objective:value}}:
          {preference:value as Commute["preference"],options:{...editing.options,objective:null}});
      }}><option value="balanced">Balanced</option><option value="fastest">Fastest</option><option value="cheapest">Cheapest</option>
        <option value="comfort">Most convenient</option><option value="walking">Minimum walking</option><option value="transfers">Minimum transfers</option></select></label>
      <label className="compact-check"><input type="checkbox" checked={editing.options.public_only??false} onChange={e=>update({options:{...editing.options,public_only:e.target.checked}})}/> Public transport only</label>
      <fieldset><legend>Transport modes</legend><div className="commute-modes">{choices.map(mode=>{
        const value=editing.options.avoid_modes?.includes(mode)?"avoid":editing.preferred_modes.includes(mode)?"prefer":"allow";
        return <label key={mode}>{modes[mode].long}<select aria-label={modes[mode].long} value={value} onChange={e=>{
          const preferred=editing.preferred_modes.filter(other=>other!==mode);
          const avoided=(editing.options.avoid_modes??[]).filter(other=>other!==mode);
          update({preferred_modes:e.target.value==="prefer"?[...preferred,mode]:preferred,options:{...editing.options,
            avoid_modes:e.target.value==="avoid"?[...avoided,mode]:avoided,required_modes:(editing.options.required_modes??[]).filter(other=>other!==mode||e.target.value!=="avoid")}});
        }}><option value="allow">Allow</option><option value="prefer">Prefer</option><option value="avoid">Avoid</option></select></label>;
      })}</div></fieldset>
      <label className="compact-check"><input type="checkbox" checked={!!schedule} onChange={e=>update({schedule:e.target.checked?weekdaySchedule:null})}/> Repeat this commute</label>
      {schedule&&<>
        <div className="commute-actions"><button type="button" className="secondary-button" onClick={()=>patchSchedule({days:[0,1,2,3,4,5,6]})}>Daily</button>
          <button type="button" className="secondary-button" onClick={()=>patchSchedule({days:[0,1,2,3,4]})}>Weekdays</button></div>
        <fieldset><legend>Repeat on</legend><div className="commute-days">{weekdays.map((day,index)=><label key={day}>
          <input type="checkbox" checked={schedule.days.includes(index)} onChange={e=>patchSchedule({days:e.target.checked?[...schedule.days,index]:schedule.days.filter(d=>d!==index)})}/>{day}</label>)}</div></fieldset>
        <label>Departure time (IST)<input required type="time" value={schedule.departure.slice(0,5)} onChange={e=>patchSchedule({departure:e.target.value})}/></label>
        <label>Arrival preference (IST)<input type="time" value={schedule.arrival?.slice(0,5)??""} onChange={e=>patchSchedule({arrival:e.target.value||null})}/></label>
        <label>Calendar reminder<select value={schedule.reminder} onChange={e=>patchSchedule({reminder:Number(e.target.value) as Schedule["reminder"]})}>
          <option value={0}>None</option>{[5,10,15,30,60].map(n=><option value={n} key={n}>{n} min before departure</option>)}</select></label>
      </>}
      <div><button className="primary-button" disabled={busy||schedule?.days.length===0}>Save journey</button>
        <button type="button" className="secondary-button" onClick={close}>Cancel</button></div>
    </form>}
    {!items.length&&!creating&&!editing&&<div className="sub-card"><h2>No saved journeys</h2><p>Save a route from the planner or create a regular commute here.</p></div>}
    <div className="commute-grid">{visible.map(item=><article className="sub-card commute-tile" key={item.id}>
      <h2>{item.name}</h2><p>{address(item.pickup)} → {address(item.destination)}</p>
      {(item.seconds||item.fare!=null)&&<p className="muted">Last estimate · {[item.seconds?minutes(item.seconds):null,item.fare!=null?money(item.fare):null].filter(Boolean).join(" · ")}</p>}
      {item.preferred_modes.length>0&&<p className="muted">{item.preferred_modes.map(mode=>modes[mode].title).join(" · ")}</p>}
      {item.schedule&&<p className="commute-inline"><CalendarDays size={16}/>{item.schedule.days.map(day=>weekdays[day]).join(", ")} · {item.schedule.departure.slice(0,5)} IST{item.schedule.arrival&&` · Arrive by ${item.schedule.arrival.slice(0,5)}`}</p>}
      <div className="commute-actions">
        <button type="button" className="primary-button" onClick={()=>onOpen(item)}>Plan journey <ArrowRight size={15}/></button>
        {item.schedule?.arrival&&<button type="button" className="secondary-button" onClick={()=>onOpen(item,true)}>Plan by arrival</button>}
        <button type="button" className="text-button" onClick={()=>{setCreating(false);setEdit(item);}}><Pencil size={15}/> Edit</button>
        {item.schedule&&<button type="button" className="text-button" onClick={()=>downloadReminder(item)}><Clock3 size={15}/> Add to calendar</button>}
        {confirming===item.id?<><button type="button" className="text-button" disabled={busy} onClick={async()=>{
          setBusy(true);
          try{await onRemove(item.id);setConfirming(null);if(editing?.id===item.id)close();setStatus("Journey removed.");}
          catch(err){setError(displayError(err));}finally{setBusy(false);}
        }}>Confirm delete</button><button type="button" className="text-button" onClick={()=>setConfirming(null)}>Keep</button></>:
          <button type="button" className="text-button" aria-label={`Delete ${item.name}`} onClick={()=>setConfirming(item.id)}><Trash2 size={15}/> Delete</button>}
      </div>
    </article>)}</div>
    {limit<items.length&&<button type="button" className="secondary-button" onClick={()=>setLimit(value=>value+8)}>Show more saved journeys</button>}
  </section>;
}
