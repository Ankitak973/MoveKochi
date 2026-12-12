"use client";

import {useState} from "react";
import {ArrowRight, Bookmark, BriefcaseBusiness, Clock3, Home, MapPin, Pencil, Settings2, Trash2, UserRound} from "lucide-react";
import {displayError,resolvePlace} from "@/lib/client";
import type {Place,Preferences,Recent,Saved} from "@/lib/types";
import {preferences} from "./routes";
import {usePlaceNames} from "./use-place-names";
import {ProfileAuth} from "./profile-auth";

type HistoryProps={items:Recent[];onUse:(item:Recent)=>void};
type AccountProps={account?:string; prefs:Preferences; onPrefs:(p:Preferences)=>Promise<void>;
  history:HistoryProps; onOpenHistory:()=>void};

export function AccountPanel({account,prefs,onPrefs,history,onOpenHistory}:AccountProps){
  const [draft,setDraft]=useState<Preferences|null>(null);
  const current=draft??prefs;
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  return <div className="secondary-page"><div className="secondary-heading"><UserRound/><h1>Profile</h1></div>
    <ProfileAuth account={account}/>
    {account&&<section className="sub-card">
      <h2><Clock3 size={18}/> Journey history</h2>
      <JourneyHistory items={history.items.slice(0,3)} onUse={history.onUse}/>
      <button type="button" className="text-button" onClick={onOpenHistory}>View all recent journeys <ArrowRight size={15}/></button>
    </section>}
    <section className="sub-card"><h2><Settings2 size={18}/> Travel preferences</h2><form className="settings-form" onSubmit={async e=>{
      e.preventDefault();setBusy(true);setMessage("");
      try{await onPrefs(current);setDraft(null);setMessage("Preferences saved.");}catch(error){setMessage(displayError(error));}finally{setBusy(false);}
    }}>
      <label>Default recommendation<select value={current.preference} onChange={e=>setDraft({...current,preference:e.target.value as Preferences["preference"]})}>
        {preferences.map(p=><option value={p.id} key={p.id}>{p.label}</option>)}</select></label>
      <label>Maximum walking distance<select value={current.max_walk} onChange={e=>setDraft({...current,max_walk:+e.target.value})}>
        <option value={300}>300 m</option><option value={700}>700 m</option><option value={1500}>1.5 km</option><option value={2400}>2.4 km</option><option value={4000}>4 km</option><option value={6000}>6 km</option>
      </select></label>
      <label>Maximum vehicle transfers<select value={current.max_transfers} onChange={e=>setDraft({...current,max_transfers:+e.target.value})}>
        {[0,1,2,3].map(n=><option key={n}>{n}</option>)}</select></label>
      <label>Journey preference<select value={current.priority} onChange={e=>setDraft({...current,priority:e.target.value as Preferences["priority"]})}>
        <option value="any">Any route</option><option value="transit">Prefer public transport</option><option value="direct">Prefer direct journeys</option>
      </select></label>
      <div><button className="primary-button" disabled={busy}>Save preferences</button></div>
      {message&&<p role="status">{message}</p>}
    </form></section></div>;
}

export function SavedPanel({items,pickup,destination,onUse,onSave,onRemove,onPick}:{items:Saved[];pickup:Place|null;destination:Place|null;
  onUse:(item:Saved)=>void;onSave:(label:string,place:Place,previous?:string)=>Promise<void>;onRemove:(label:string)=>void;onPick:()=>void}){
  const [name,setName]=useState("");
  const [source,setSource]=useState<"pickup"|"destination"|"existing">("destination");
  const [editing,setEditing]=useState<Saved|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  return <div className="secondary-page">
    <div className="secondary-heading"><Bookmark/><h1>Saved places</h1></div>
    <button type="button" className="secondary-button" onClick={onPick}><MapPin size={15}/> Choose on map</button>
    {items.length?<div className="sub-list">{items.map(item=>{
      const Icon=item.label.toLowerCase()==="home"?Home:item.label.toLowerCase()==="work"?BriefcaseBusiness:MapPin;
      return <div key={item.label}><button onClick={()=>onUse(item)}><span className="mode-icon"><Icon size={18}/></span>
        <span><strong>{item.label}</strong><small>{"name" in item.place?item.place.name:"Saved place"}</small></span><ArrowRight size={17}/>
      </button><button className="icon-button" aria-label={`Edit ${item.label}`} onClick={()=>{setName(item.label);setEditing(item);setSource("existing");}}><Pencil size={16}/></button>
      <button className="icon-button" aria-label={`Remove ${item.label}`} onClick={()=>onRemove(item.label)}><Trash2 size={16}/></button></div>;
    })}</div>:<p className="muted">Save frequently used locations for quicker journey planning.</p>}
    <section className="sub-card"><h2>{editing?"Edit saved place":"Add a place"}</h2>
      {!(pickup||destination||editing)?<p className="muted">Choose a pickup or destination on the planner first.</p>:
        <form className="settings-form" onSubmit={async event=>{
          event.preventDefault();
          if(!name.trim())return;
          setBusy(true);setMessage("");
          try{const place=source==="existing"&&editing?await resolvePlace(editing.place):
            source==="pickup"?pickup??destination:destination??pickup;
            if(place){await onSave(name.trim(),place,editing?.label);setMessage("Place saved.");setName("");setEditing(null);setSource("destination");}
          }catch(error){setMessage(displayError(error));}finally{setBusy(false);}
        }}>
          <label>Choose a location<select value={source==="existing"&&editing?source:pickup&&destination?source:destination?"destination":"pickup"} onChange={e=>setSource(e.target.value as typeof source)}>
            {editing&&<option value="existing">Keep saved location</option>}
            {pickup&&<option value="pickup">{pickup.name} (pickup)</option>}{destination&&<option value="destination">{destination.name} (destination)</option>}
          </select></label>
          <label>Label<input placeholder="e.g. Home or Work" value={name} required maxLength={50} onChange={e=>setName(e.target.value)}/></label>
          <div>{["Home","Work","College"].map(label=><button key={label} type="button" className="secondary-button" onClick={()=>setName(label)}>{label}</button>)}</div>
          <div><button className="primary-button compact" disabled={busy}>Save place</button></div>
          {message&&<p role="status">{message}</p>}
        </form>}
    </section>
  </div>;
}

const dateFormat=new Intl.DateTimeFormat("en-IN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Kolkata"});

function JourneyHistory({items,onUse,onFavorite,onChange}:HistoryProps & {
  onFavorite?:(item:Recent)=>void;onChange?:(action:"delete"|"complete",item:Recent)=>void;
}){
  const name=usePlaceNames(items.flatMap(item=>[item.pickup,item.destination]));
  return items.length ? <div className="sub-list">{items.map((item,index)=><div key={item.id??index}><button onClick={()=>onUse(item)}>
    <span className="mode-icon"><Clock3 size={17}/></span>
    <span><strong>{name(item.pickup)} → {name(item.destination)}</strong>
      <small>{item.created_at?<time dateTime={item.created_at}>{dateFormat.format(new Date(item.created_at))}</time>:"Use these locations"}{item.completed_at?" · Completed":""}</small></span>
    <ArrowRight size={16}/>
  </button>{onFavorite&&<div className="history-actions">
    <button type="button" className="text-button" onClick={()=>onFavorite(item)}>Save as favourite</button>
    {!item.completed_at&&<button type="button" className="text-button" onClick={()=>onChange?.("complete",item)}>Mark completed</button>}
    <button type="button" className="icon-button" aria-label="Delete history entry" onClick={()=>onChange?.("delete",item)}><Trash2 size={15}/></button>
  </div>}</div>)}</div>:<p className="muted">Your journey searches will appear here.</p>;
}

export function RecentPanel({items,onUse,onFavorite,onChange}:HistoryProps & {
  onFavorite:(item:Recent)=>void;onChange:(action:"delete"|"complete"|"clear",item?:Recent)=>void;
}){
  const [limit,setLimit]=useState(6);
  const [confirmClear,setConfirmClear]=useState(false);
  return <div className="secondary-page">
    <div className="secondary-heading"><Clock3/><h1>Recent journeys</h1></div>
    <JourneyHistory items={items.slice(0,limit)} onUse={onUse} onFavorite={onFavorite} onChange={onChange}/>
    {limit<items.length&&<button type="button" className="secondary-button" onClick={()=>setLimit(value=>value+6)}>Show more journeys</button>}
    {items.length>0&&(confirmClear?<div className="commute-actions"><button type="button" className="secondary-button"
      onClick={()=>{onChange("clear");setConfirmClear(false);}}>Confirm clear history</button>
      <button type="button" className="text-button" onClick={()=>setConfirmClear(false)}>Cancel</button></div>:
      <button type="button" className="text-button" onClick={()=>setConfirmClear(true)}>Clear journey history</button>)}
  </div>;
}
