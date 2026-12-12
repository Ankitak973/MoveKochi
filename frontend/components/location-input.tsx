"use client";

import {useEffect,useId,useRef,useState,type RefObject} from "react";
import {MapPin, X, LoaderCircle} from "lucide-react";
import {api, displayError} from "@/lib/client";
import type {Place, Prediction} from "@/lib/types";
import {PlaceAttribution} from "./place-attribution";
import {googleMapsKey,resolveGooglePlace,suggestGooglePlaces,type GoogleSession} from "@/lib/google-maps";

type Props = {kind:"pickup"|"destination"; value:Place|null; fallback:Prediction[];
              onChange:(place:Place|null)=>void; onError:(text:string)=>void;
              onTyping:()=>void; reset:number; disabled?:boolean; selectionRef?:RefObject<Promise<Place|null>|null>};

export function LocationInput({kind,value,fallback,onChange,onError,onTyping,reset,disabled,selectionRef}:Props) {
  const [query,setQuery] = useState<string | null>(null);
  const [open,setOpen] = useState(false);
  const [results,setResults] = useState<Prediction[]>([]);
  const [active,setActive] = useState(-1);
  const [loading,setLoading] = useState(false);
  const [queryError,setQueryError] = useState("");
  const [selecting,setSelecting] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const request = useRef<AbortController | null>(null);
  const googleSession=useRef<GoogleSession>({predictions:new Map()});
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const text = query ?? value?.name ?? "";
  const field = kind === "pickup" ? "Pickup location" : "Destination";
  const show = open && !disabled;
  const searching = query !== null && text.trim().length >= 2;
  const items = searching ? results : fallback;

  useEffect(() => {
    if (show && active >= 0) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({block:"nearest"});
  },[show,active,id]);

  useEffect(() => {
    function close(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown",close);
    return () => { document.removeEventListener("pointerdown",close); pending.current?.abort(); };
  },[]);
  useEffect(() => {
    if (!open || query === null || query.trim().length < 2) return;
    const controller = new AbortController();
    request.current = controller;
    const search=async()=>{
      if(googleMapsKey){
        try{
          const suggestions=await suggestGooglePlaces(query.trim(),googleSession.current,controller.signal);
          if(suggestions.length||controller.signal.aborted)return suggestions;
        }catch{
          if(controller.signal.aborted)return [];
        }
      }
      return api<Prediction[]>(`/locations/autocomplete?q=${encodeURIComponent(query.trim())}`,{signal:controller.signal});
    };
    const timer = setTimeout(() => {
      setLoading(true);
      setQueryError("");
      search()
        .then(data => { if (!controller.signal.aborted) setResults(data); })
        .catch(error => { if (!controller.signal.aborted) {setResults([]);setQueryError(displayError(error));} })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    },180);
    return () => { clearTimeout(timer); controller.abort(); };
  },[open,query]);

  function choose(item:Prediction) {
    request.current?.abort();
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setSelecting(true);
    setOpen(false);
    const selection=resolveSelection(item,controller.signal);
    if(selectionRef){
      selectionRef.current=selection;
      const clear=()=>{if(selectionRef.current===selection)selectionRef.current=null;};
      controller.signal.addEventListener("abort",clear,{once:true});
      void selection.then(clear);
    }
  }

  async function resolveSelection(item:Prediction,signal:AbortSignal):Promise<Place|null>{
    try {
      const session=googleSession.current;
      googleSession.current={predictions:new Map()};
      const point = item.place ?? (item.source==="google"
        ? await resolveGooglePlace(item.id,session,item.name)
        : await api<Place>(`/locations/details?id=${encodeURIComponent(item.id)}`,{signal}));
      if (signal.aborted) return null;
      onChange(point);
      setQuery(null);
      setActive(-1);
      return point;
    } catch(error) {
      if (!signal.aborted) onError(displayError(error));
      return null;
    } finally { if (!signal.aborted) setSelecting(false); }
  }

  return <div className="location-wrap" ref={root} data-reset={reset}
    onBlur={event=>{if (!event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);}}>
    <div className={`location-field ${open ? "active" : ""}`}>
      <span className={`field-marker ${kind}`}>{kind === "pickup" ? <span/> : <MapPin size={19}/>}</span>
      <label htmlFor={id}><span>{field}</span>
        <input id={id} ref={input} role="combobox" aria-expanded={show} aria-controls={`${id}-list`}
          aria-autocomplete="list" aria-activedescendant={show && active >= 0 && items[active] ? `${id}-option-${active}` : undefined}
          value={text} autoComplete="off" placeholder="Search an address or place" maxLength={160}
          disabled={disabled}
          onFocus={()=>{setOpen(true);setActive(-1);}}
          onChange={event=>{
            pending.current?.abort();
            setSelecting(false);
            setResults([]);
            setQueryError("");
            setLoading(event.target.value.trim().length >= 2);
            setQuery(event.target.value);
            setOpen(true);
            setActive(-1);
            onTyping();
          }}
          onKeyDown={event=>{
            if (event.key === "Escape") { setOpen(false); return; }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              const change = event.key === "ArrowDown" ? 1 : -1;
              if (items.length) setActive((active < 0 && change < 0 ? items.length-1 : active+change+items.length)%items.length);
            }
            if (event.key === "Enter" && show && (searching || items[active])) {
              event.preventDefault();
              const suggestion = items[active] ?? items[0];
              if (!loading && suggestion) choose(suggestion);
            }
          }}/>
      </label>
      {selecting ? <LoaderCircle className="spin field-tool" size={16}/> : text &&
        <button type="button" aria-label={`Clear ${field.toLowerCase()}`} className="field-tool"
          onClick={()=>{pending.current?.abort();setQuery(null);onChange(null);setOpen(true);input.current?.focus();}}><X size={16}/></button>}
    </div>
    {show && <div className="suggestions">
      <div role="listbox" id={`${id}-list`} aria-label={`${field} suggestions`} aria-busy={searching&&loading}>
        {searching && loading ? <p role="status">Finding places in Kochi…</p> :
          items.length ? items.map((item,index)=><button key={item.id} role="option" type="button"
            aria-selected={active === index} id={`${id}-option-${index}`} onMouseDown={event=>event.preventDefault()}
            onClick={()=>choose(item)}><MapPin size={16}/><span><strong>{item.name}</strong>{item.area&&<small>{item.area}</small>}</span></button>) :
            <p role="status">{queryError || (searching ? "No matches. Try the name with a neighbourhood, or pick a point on the map." : "Type at least two letters to search.")}</p>}
      </div>
      <PlaceAttribution sources={items.map(item=>item.source??item.place?.source)}/>
    </div>}
  </div>;
}
