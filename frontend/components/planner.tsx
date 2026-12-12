"use client";

import dynamic from "next/dynamic";
import {useEffect,useRef,useState} from "react";
import {
  ArrowDownUp, ArrowRight, ArrowUpRight, Bookmark, Building2, Clock3, Compass,
  Crosshair, FlaskConical, Footprints, House, Info, Landmark, LocateFixed, MapPin, Menu,
  Navigation, Route, ShoppingBag, Sparkles, UserRound, Waves, X,
} from "lucide-react";
import type {Session} from "@supabase/supabase-js";
import {api, displayError, placeRef, resolvePlace, supabase, validPoint} from "@/lib/client";
import {modes,visibleModes} from "@/lib/modes";
import type {Journey,Mode,Place,Point,Prediction,Preference,Preferences,Recent,Result,Saved} from "@/lib/types";
import {isGoogleWalk,planDirectWalk,withWalkingPath} from "@/lib/walking-route";
import {newCommuteId,nextOccurrence} from "@/lib/commute";
import {CommutePanel} from "./commute";
import type {Commute,PlanRequest,PlanResult} from "@/lib/types";
import {AccountPanel,RecentPanel,SavedPanel} from "./account";
import {Brand} from "./brand";
import {LocationInput} from "./location-input";
import {JourneyDetails,ModeIcon,RouteResults} from "./routes";
import {TransitNetwork,type NetworkInfo} from "./transit-network";

const JourneyMap=dynamic(()=>import("./map-provider").then(mod=>mod.JourneyMap),{ssr:false,loading:()=> <div className="map-panel map-placeholder" aria-label="Loading map"/>});
const defaults:Preferences={preference:"balanced",max_walk:2400,max_transfers:2,priority:"any"};
const popularStyle = {
  fort:{icon:Landmark,tone:"peach",description:"Heritage district"},
  lulu:{icon:ShoppingBag,tone:"lavender",description:"Edappally"},
  marine:{icon:Waves,tone:"blue",description:"Waterfront"},
  infopark:{icon:Building2,tone:"mint",description:"Kakkanad"},
};
const navigation = [
  {id:"home",label:"Home",mobile:"Home",icon:House},
  {id:"commutes",label:"Commutes",mobile:"Commutes",icon:Bookmark},
  {id:"explore",label:"Explore",mobile:"Explore",icon:Compass},
  {id:"saved",label:"Saved Places",mobile:"Saved",icon:Bookmark},
  {id:"recent",label:"Recent Journeys",mobile:"Recent",icon:Clock3},
  {id:"about",label:"About",mobile:"About",icon:Info},
  {id:"profile",label:"Profile",mobile:"Profile",icon:UserRound},
] as const;
type Page = typeof navigation[number]["id"];
const networkPaths={metro:"/transport/metro/routes",water:"/transport/water-metro"};
const keyPrefix="movekochi.";

function local<T>(key:string, fallback:T):T {
  try{return JSON.parse(localStorage.getItem(keyPrefix+key)??"null")??fallback;}catch{return fallback;}
}
function store(key:string,value:unknown){try{localStorage.setItem(keyPrefix+key,JSON.stringify(value));}catch{/* Storage may be disabled. */}}
function matches(a:Recent,b:Recent){return JSON.stringify(a.pickup)===JSON.stringify(b.pickup)&&JSON.stringify(a.destination)===JSON.stringify(b.destination);}
function recentAccountJourneys(journeys:Recent[]){
  return journeys.filter((journey,index)=>journeys.findIndex(other=>other.id===journey.id)===index)
    .sort((a,b)=>(b.created_at??"").localeCompare(a.created_at??"")).slice(0,30);
}
const round=(n:number)=>+n.toFixed(6);

export default function Planner(){
  const [page,setPage]=useState<Page>("home"),[menu,setMenu]=useState(false);
  const [popular,setPopular]=useState<Place[]>([]);
  const [demo,setDemo]=useState(true);
  const [ready,setReady]=useState(false);
  const [pickup,setPickup]=useState<Place|null>(null),[destination,setDestination]=useState<Place|null>(null);
  const [pickupVersion,setPickupVersion]=useState(0),[destinationVersion,setDestinationVersion]=useState(0);
  const [prefs,setPrefs]=useState<Preferences>(defaults),[preference,setPreference]=useState<Preference>("balanced");
  const [busy,setBusy]=useState(false),[ranking,setRanking]=useState(false),[gps,setGps]=useState(false);
  const [gpsKnown,setGpsKnown]=useState(false);
  const [picking,setPicking]=useState(false);
  const [error,setError]=useState(""),[notice,setNotice]=useState("");
  const [result,setResult]=useState<Result|null>(null),[active,setActive]=useState<Journey|null>(null);
  const [routeSelection,setRouteSelection]=useState(0);
  const [detail,setDetail]=useState<Journey|null>(null),[compared,setCompared]=useState<Journey[]|null>(null);
  const [searched,setSearched]=useState<{pickup:Place;destination:Place}|null>(null);
  const [saved,setSaved]=useState<Saved[]>([]),[recent,setRecent]=useState<Recent[]>([]);
  const [session,setSession]=useState<Session|null>(null);
  const [accountError,setAccountError]=useState("");
  const [commutes,setCommutes]=useState<Commute[]>([]);
  const [commuteDraft,setCommuteDraft]=useState<Commute|null>(null);
  const currentPlan=useRef<PlanResult|null>(null);
  const pickupSelection=useRef<Promise<Place|null>|null>(null);
  const destinationSelection=useRef<Promise<Place|null>|null>(null);
  const pendingSubmit=useRef<Promise<[Place|null,Place|null]>|null>(null);
  const [explore,setExplore]=useState<keyof typeof networkPaths>("metro"),[network,setNetwork]=useState<NetworkInfo|null>(null);
  const apiSequence=useRef(0);
  const accountOwner=useRef<string|null>(null);
  const walkingPath=useRef<Point[]>([]);
  const mapArea=useRef<HTMLDivElement>(null);

  useEffect(()=>{
    let mounted=true;
    const initialize=async()=>{
      if(new URLSearchParams(window.location.search).get("view")==="profile")setPage("profile");
      const [health,catalogue]=await Promise.allSettled([api<{mode:"demo"|"live"}>("/health"),api<Place[]>("/locations/popular")]);
      if (!mounted) return;
      if(health.status==="fulfilled"){setReady(true);setDemo(health.value.mode==="demo");}
      else setError(displayError(health.reason));
      if(catalogue.status==="fulfilled")setPopular(catalogue.value);
    };
    void initialize();
    const sub=supabase?.auth.onAuthStateChange((_event,next)=>{
      const user=next?.user.id??null;
      if(accountOwner.current!==user){
        accountOwner.current=user;
        setSaved([]);setRecent([]);setCommutes([]);setCommuteDraft(null);setAccountError("");
      }
      setSession(next);
    });
    return ()=>{mounted=false;sub?.data.subscription.unsubscribe();};
  },[]);

  useEffect(()=>{
    let mounted=true;
    const timer=setTimeout(()=>{
      if(!mounted)return;
      if(!session){
        const options=local("preferences",defaults);
        setPrefs(options);setPreference(options.preference);setSaved(local("saved",[]));setRecent(local("recent",[]));
        setCommutes(local("commutes",[]));
        return;
      }
      const token=session.access_token;
      api<Commute[]>("/users/commutes",{},token).then(items=>{
        if(mounted&&accountOwner.current===session.user.id)setCommutes(items);
      }).catch(err=>{if(mounted)setAccountError(displayError(err));});
      Promise.all([api<Preferences>("/users/preferences",{},token),api<Saved[]>("/users/places",{},token),
        api<Recent[]>("/journeys/saved/list",{},token)])
        .then(([options,places,journeys])=>{
          if(mounted&&accountOwner.current===session.user.id){
            setPrefs(options);setPreference(options.preference);setSaved(places);
            setRecent(recent=>recentAccountJourneys([...journeys,...recent]));setAccountError("");
          }
        }).catch(err=>{if(mounted)setAccountError(displayError(err));});
    },0);
    return ()=>{mounted=false;clearTimeout(timer);};
  },[session]);

  useEffect(()=>{
    if(page!=="explore")return;
    const controller=new AbortController();
    api<NetworkInfo>(networkPaths[explore],{signal:controller.signal}).then(setNetwork).catch(err=>{
      if(!controller.signal.aborted)setError(displayError(err));
    });
    return ()=>controller.abort();
  },[page,explore]);

  const go=(next:Page)=>{
    if(next!=="home"&&pendingSubmit.current){pendingSubmit.current=null;setBusy(false);}
    setPage(next);setMenu(false);setPicking(false);setError("");setNotice("");
    window.scrollTo({top:0,behavior:"instant"});
  };

  const choosePickup=(place:Place|null)=>{
    setPickup(place);setPickupVersion(v=>v+1);setError("");
  };
  const chooseDestination=(place:Place|null)=>{
    setDestination(place);setDestinationVersion(v=>v+1);setError("");
  };
  function setJourneyEndpoint(place:Place,endpoint:"pickup"|"destination"){
    if(busy)return;
    if(!validPoint(place.lat,place.lng)){setError("Choose a point within the Kochi service area.");return;}
    const name=place.name==="Map pin"?(endpoint==="pickup"?"Map pickup":"Map destination"):place.name;
    const point={...place,name:name.slice(0,160),area:place.area?.slice(0,160),lat:round(place.lat),lng:round(place.lng)};
    const nextPickup=endpoint==="pickup"?point:pickup;
    const nextDestination=endpoint==="destination"?point:destination;
    reset();
    if(endpoint==="pickup")choosePickup(point);else chooseDestination(point);
    setPicking(false);
    if(nextPickup&&nextDestination)void searchFor(nextPickup,nextDestination);
  }

  function startMapPicking(){
    setPicking(true);setError("");
    if(window.innerWidth<850)mapArea.current?.scrollIntoView({block:"start",behavior:"instant"});
  }

  function gpsClick(){
    if(!navigator.geolocation){setError("Unable to detect your location. Please enter it manually.");return;}
    setGps(true);setError("");
    navigator.geolocation.getCurrentPosition(({coords})=>{
      setGps(false);
      if(!validPoint(coords.latitude,coords.longitude)){setError("Your current location is outside the Kochi service area.");return;}
      choosePickup({name:"Current location",lat:round(coords.latitude),lng:round(coords.longitude),area:"Device location"});
      setGpsKnown(true);
    },()=>{setGps(false);setError("Unable to detect your location. Please enter it manually.");},{timeout:10000,maximumAge:30000});
  }

  function addRecent(journey:Recent){
    const owner=session?.user.id??null;
    if(owner!==accountOwner.current)return;
    setRecent(old=>{
      if(owner)return recentAccountJourneys([journey,...old]);
      const next=[journey,...old.filter(item=>!matches(item,journey))].slice(0,20);
      store("recent",next);
      return next;
    });
  }

  async function search(event:React.FormEvent){
    event.preventDefault();
    if(busy||pendingSubmit.current)return;
    const origin=pickupSelection.current??pickup;
    const target=destinationSelection.current??destination;
    if(!origin||!target){setError("Select a pickup and destination from the suggestions or map.");return;}
    const submission=Promise.all([origin,target]);
    pendingSubmit.current=submission;
    setBusy(true);setError("");
    const [from,to]=await submission;
    if(pendingSubmit.current!==submission)return;
    pendingSubmit.current=null;
    setBusy(false);
    if(from&&to)await searchFor(from,to);
    else setError(message=>message||"A selected location could not be loaded. Choose it again to find routes.");
  }

  async function planTrip(request:PlanRequest,maxWalk=prefs.max_walk,stillCurrent=()=>true):Promise<PlanResult>{
    const {pickup,destination,options,timing}=request;
    if(pickup.lat===destination.lat&&pickup.lng===destination.lng)throw new Error("Choose different pickup and destination locations.");
    const walk=options?.public_only||options?.avoid_modes?.includes("walk")?{path:[],request:undefined}:
      await planDirectWalk(pickup,destination,maxWalk);
    if(!stillCurrent()||(session?.user.id??null)!==accountOwner.current)throw new Error("Journey search cancelled.");
    const response=await api<Result>("/routes/search",{method:"POST",body:JSON.stringify({
      ...prefs,...options,preference:request.preference??preference,max_walk:maxWalk,pickup,destination,
      time_mode:timing?.mode??"estimate",time:timing?.time,direct_walk:walk.request,
    })},session?.access_token);
    const result=withWalkingPath(response,walk.path);
    if(request.preference==="fastest"&&!options?.objective){
      result.routes=[...result.routes].sort((a,b)=>a.seconds-b.seconds);
    }
    if(request.preference==="cheapest"&&!options?.objective){
      result.routes=[...result.routes].sort((a,b)=>(a.fare??Infinity)-(b.fare??Infinity)||a.seconds-b.seconds);
    }
    if(request.preferredModes?.length&&(request.preference??preference)==="balanced"&&!options?.objective&&!result.airport_transfer){
      const count=(route:Journey)=>new Set(route.segments.filter(leg=>request.preferredModes!.includes(leg.mode)).map(leg=>leg.mode)).size;
      result.routes=[...result.routes].sort((a,b)=>count(b)-count(a));
    }
    if(result.routes.length&&stillCurrent())addRecent({id:result.id,created_at:new Date().toISOString(),
      pickup:placeRef(pickup),destination:placeRef(destination)});
    return {request,result,walkingPath:walk.path,checkedAt:new Date().toISOString()};
  }

  function showPlan(plan:PlanResult,route=plan.result.routes[0]){
    currentPlan.current=plan;
    walkingPath.current=plan.walkingPath;
    const {pickup,destination}=plan.request;
    setReady(true);setDemo(plan.result.mode==="demo");setResult(plan.result);
    setSearched({pickup,destination});setActive(route??null);setDetail(null);setCompared(null);
    setRouteSelection(value=>value+1);
  }

  async function searchFor(pickup:Place,destination:Place,options?:Omit<PlanRequest,"pickup"|"destination">){
    if(pickup.lat===destination.lat&&pickup.lng===destination.lng){setError("Choose different pickup and destination locations.");return;}
    const seq=++apiSequence.current;
    setPicking(false);setBusy(true);setError("");setNotice("");
    try{
      const plan=await planTrip({pickup,destination,...options},prefs.max_walk,()=>seq===apiSequence.current);
      if(seq!==apiSequence.current)return;
      showPlan(plan);
      if(window.innerWidth<=660)window.scrollTo({top:0,behavior:"instant"});
    }catch(error){if(seq===apiSequence.current)setError(displayError(error));}
    finally{if(seq===apiSequence.current)setBusy(false);}
  }

  async function rerank(newPreference:Preference,ids:string[]=[]){
    if(!result||ranking)return;
    const seq=++apiSequence.current;
    setRanking(true);setError("");
    try{
      const response=await api<Result>("/routes/compare",{method:"POST",body:JSON.stringify({
        search_id:result.id,preference:newPreference,journey_ids:ids,priority:prefs.priority,
      })},session?.access_token);
      if(seq!==apiSequence.current)return;
      const planned=withWalkingPath(response,walkingPath.current);
      if(ids.length){setCompared(planned.routes);return;}
      setPreference(newPreference);setResult(planned);setActive(planned.routes[0]??null);setCompared(null);
    }catch(error){if(seq===apiSequence.current)setError(displayError(error));}
    finally{if(seq===apiSequence.current)setRanking(false);}
  }
  function reset(){
    ++apiSequence.current;
    pendingSubmit.current=null;
    currentPlan.current=null;
    walkingPath.current=[];
    setResult(null);setSearched(null);setDetail(null);setActive(null);setCompared(null);setError("");setBusy(false);setRanking(false);
  }

  function select(j:Journey){
    setActive(j);
    setRouteSelection(value=>value+1);
    if(result)void api<void>(`/journeys/${j.id}/select?search_id=${result.id}`,{method:"POST"},session?.access_token).catch(()=>{});
  }
  function inspect(j:Journey){
    select(j);setDetail(j);
    if(window.innerWidth<850)window.scrollTo({top:0,behavior:"instant"});
  }
  async function saveJourney(){
    if(!detail||!result||!searched)return;
    try{
      if(session)await api<void>("/journeys/save",{method:"POST",body:JSON.stringify({search_id:result.id,journey_id:detail.id})},session.access_token);
      addRecent({id:result.id,created_at:new Date().toISOString(),pickup:placeRef(searched.pickup),destination:placeRef(searched.destination)});
      setNotice("Journey saved to Recent Journeys.");
    }catch(error){setError(displayError(error));}
  }

  async function openSaved(item:Saved){
    try{const place=await resolvePlace(item.place);reset();go("home");chooseDestination(place);}
    catch(error){setError(displayError(error));}
  }

  async function openRecent(item:Recent){
    try{
      const [a,b]=await Promise.all([resolvePlace(item.pickup),resolvePlace(item.destination)]);
      reset();go("home");choosePickup(a);chooseDestination(b);
    }catch(error){setError(displayError(error));}
  }
  function draftJourney(pickup:Place,destination:Place,route?:Journey,options?:PlanRequest){
    const googleWalk=route&&isGoogleWalk(route);
    setCommuteDraft({id:newCommuteId(),name:"",pickup:placeRef(pickup),destination:placeRef(destination),
      preference:options?.preference??preference,options:options?.options??{},
      preferred_modes:[...new Set(route?.segments.map(leg=>leg.mode).filter(mode=>mode!=="walk")??[])],
      seconds:googleWalk?null:route?.seconds,fare:googleWalk?null:route?.fare,schedule:null});
    go("commutes");
  }

  async function openCommute(item:Commute,arrive=false){
    try{
      const [a,b]=await Promise.all([resolvePlace(item.pickup),resolvePlace(item.destination)]);
      const clock=arrive?item.schedule?.arrival:item.schedule?.departure;
      const date=item.schedule&&clock?nextOccurrence(item.schedule,clock):null;
      reset();go("home");choosePickup(a);chooseDestination(b);setPreference(item.preference);
      await searchFor(a,b,{preference:item.preference,options:item.options,preferredModes:item.preferred_modes,
        timing:date?{mode:arrive?"arrive":"depart",time:date.toISOString()}:undefined});
    }catch(err){setError(displayError(err));}
  }

  async function persistCommute(item:Commute){
    if(JSON.stringify(item.pickup)===JSON.stringify(item.destination))throw new Error("Choose different pickup and destination locations.");
    const next=session?await api<Commute>("/users/commutes",{method:"PUT",body:JSON.stringify(item)},session.access_token):item;
    setCommutes(old=>{
      const items=[next,...old.filter(entry=>entry.id!==item.id)];
      if(!session)store("commutes",items);
      return items;
    });
  }

  async function deleteCommute(id:string){
    if(session)await api<void>(`/users/commutes/${id}`,{method:"DELETE"},session.access_token);
    setCommutes(old=>{const items=old.filter(entry=>entry.id!==id);if(!session)store("commutes",items);return items;});
  }

  async function changeHistory(action:"delete"|"clear"|"complete",item?:Recent){
    try{
      if(session)await api<void>(`/journeys/history${item?.id?`/${item.id}`:""}${action==="complete"?"/complete":""}`,
        {method:action==="complete"?"POST":"DELETE"},session.access_token);
      setRecent(old=>{
        const items=action==="clear"?[]:action==="delete"?old.filter(row=>row!==item):
          old.map(row=>row===item?{...row,completed_at:new Date().toISOString()}:row);
        if(!session)store("recent",items);
        return items;
      });
    }catch(err){setError(displayError(err));}
  }

  async function favoriteRecent(item:Recent){
    try{const [a,b]=await Promise.all([resolvePlace(item.pickup),resolvePlace(item.destination)]);draftJourney(a,b);}
    catch(err){setError(displayError(err));}
  }
  function useExample(){
    const a=popular.find(p=>p.id==="ernakulam"),b=popular.find(p=>p.id==="lulu");
    if(a&&b){reset();go("home");choosePickup(a);chooseDestination(b);}
  }

  async function savePlace(label:string,place:Place,previous_label?:string){
    const reference=placeRef(place);
    if(session)await api<void>("/users/places",{method:"PUT",body:JSON.stringify({label,place:reference,previous_label})},session.access_token);
    const next=[...saved.filter(item=>item.label!==label&&item.label!==previous_label),{label,place:reference}];
    setSaved(next);if(!session)store("saved",next);
  }
  async function removePlace(label:string){
    try{
      if(session)await api<void>(`/users/places/${encodeURIComponent(label)}`,{method:"DELETE"},session.access_token);
      const next=saved.filter(item=>item.label!==label);setSaved(next);if(!session)store("saved",next);
    }catch(err){setError(displayError(err));}
  }
  async function updatePrefs(options:Preferences){
    if(session)await api<Preferences>("/users/preferences",{method:"PUT",body:JSON.stringify(options)},session.access_token);
    else store("preferences",options);
    setPrefs(options);setPreference(options.preference);reset();
  }
  const popularCards=Object.entries(popularStyle).flatMap(([id,info])=>{
    const place=popular.find(p=>p.id===id);
    return place?[{place,...info}]:[];
  });
  const guesses=(kind:"pickup"|"destination"):Prediction[]=>{
    const localPlaces=[...saved.flatMap(item=>"lat" in item.place?[{...item.place,name:item.place.name,area:item.label}]:[]),
      ...recent.flatMap(item=>{const p=kind==="pickup"?item.pickup:item.destination;return "lat" in p?[p]:[];}),...popular];
    const seen=new Set<string>();
    return localPlaces.filter(p=>{const key=`${p.lat}:${p.lng}`;if(seen.has(key))return false;seen.add(key);return true;})
      .slice(0,7).map(p=>({id:p.id??`${p.lat},${p.lng}`,name:p.name,area:p.area??"",place:p}));
  };
  const desktop=navigation.filter(item=>item.id!=="profile");
  const mobile=navigation.filter(item=>!["recent","about"].includes(item.id));
  const status=ready ? (demo?"Demo mode":"Live data mode") : "Connecting";
  const resultView=page==="home"&&result&&searched;
  const displayedJourney=resultView?detail??active:null;
  const exploreMode=(mode:Mode)=>{
    setExplore(mode in networkPaths?mode as keyof typeof networkPaths:"metro");
    setNetwork(null);go("explore");
  };

  return <>
    <a href="#main" className="skip-link">Skip to journey planner</a>
    <header className="site-header"><div className="header-inner">
      <Brand onClick={()=>go("home")}/>
      <nav className="desktop-nav" aria-label="Main navigation">{desktop.map(item=>
        <button key={item.id} aria-current={page===item.id?"page":undefined} onClick={()=>go(item.id)}>{item.label}</button>)}</nav>
      <div className="top-actions">
        <button className="city-button" onClick={()=>go("home")} title={gpsKnown?"Current location selected":"Kochi service area"}>
          <MapPin size={16}/><span>{gpsKnown?"Location detected":"Kochi, Kerala"}</span></button>
        <button className="profile-button" aria-label="Profile" aria-current={page==="profile"?"page":undefined} onClick={()=>go("profile")}><UserRound size={18}/></button>
        <button className="mobile-menu icon-button" aria-label="More navigation" aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?<X size={20}/>:<Menu size={20}/>}</button>
      </div>
      {menu&&<div className="mobile-dropdown"><button onClick={()=>go("recent")}><Clock3 size={17}/> Recent journeys</button><button onClick={()=>go("about")}><Info size={17}/> About</button></div>}
    </div></header>
    <main id="main" className="main-shell">
      <div className="workspace-title">
        <span><Route size={16}/> Journey planner</span>
        <div className={`status-pill ${demo?"demo":""}`}><span className="status-dot"/>{status}</div>
      </div>
      {page==="home"?<>
        <div className={`workspace-grid ${resultView?"has-results":""} ${resultView&&!detail?"has-route-sheet":""}`}>
          <div className="planner-column">
            {!resultView ? <>
              <section className="planner-card">
                <div className="section-intro"><h1>Where are you<br className="desktop-break"/> heading?</h1><p>Find the smartest way to get there.</p></div>
                <form onSubmit={search}>
                  <div className="location-group">
                    <LocationInput key={`pickup-${pickupVersion}`} kind="pickup" value={pickup} reset={pickupVersion} selectionRef={pickupSelection}
                      disabled={busy} fallback={guesses("pickup")} onChange={place=>{setPickup(place);setError("");}} onTyping={()=>{setPickup(null);setError("");}} onError={setError}/>
                    <LocationInput key={`destination-${destinationVersion}`} kind="destination" value={destination} reset={destinationVersion} selectionRef={destinationSelection}
                      disabled={busy} fallback={guesses("destination")} onChange={place=>{setDestination(place);setError("");}} onTyping={()=>{setDestination(null);setError("");}} onError={setError}/>
                    <button type="button" className="swap-button" title="Swap locations" aria-label="Swap locations" disabled={busy} onClick={()=>{
                      choosePickup(destination);chooseDestination(pickup);
                    }}><ArrowDownUp size={17}/></button>
                  </div>
                  <div className="location-actions">
                    <button type="button" className="text-button" disabled={gps||busy} onClick={gpsClick}><LocateFixed size={16}/>{gps?"Locating…":"Use current location"}</button>
                    <button type="button" className="text-button" aria-pressed={Boolean(picking)} disabled={busy} onClick={()=>picking?setPicking(false):startMapPicking()}><Crosshair size={16}/>Pick on map</button>
                  </div>
                  {error&&<p className="inline-error" role="alert">{error}</p>}
                  <button type="submit" className="primary-button find-button" disabled={busy}>{busy?<span className="loading-ring"/>:<Navigation size={18}/>}
                    {busy?"Finding routes…":"Find Best Routes"}<ArrowRight className="find-arrow" size={18}/></button>
                </form>
                {demo&&<div className="example-line"><FlaskConical size={14}/><span>Sample fares and times</span>
                  <button className="text-button" disabled={!popular.length||busy} onClick={useExample}>Try a sample <ArrowUpRight size={13}/></button></div>}
              </section>
              <section className="popular-section">
                <div className="section-title"><h2>Popular destinations</h2><button className="text-button" onClick={()=>go("explore")}>Explore <ArrowRight size={15}/></button></div>
                <div className="popular-grid">
                  {popularCards.map(({place,tone,icon:Icon,description})=><button key={place.id} disabled={busy} onClick={()=>chooseDestination(place)} className="destination-card">
                    <span className={`destination-icon ${tone}`}><Icon size={18}/></span><span><strong>{place.name}</strong><small>{description}</small></span>
                  </button>)}
                  {!popularCards.length&&<p className="muted">{ready?"Catalogue unavailable":"Loading destinations…"}</p>}
                </div>
              </section>
            </> : result&&searched&&<>
              {error&&<p className="inline-error" role="alert">{error}</p>}
              {notice&&<p className="inline-success" role="status">{notice}</p>}
              <div className="commute-actions planner-commute-actions"><button type="button" className="secondary-button"
                onClick={()=>draftJourney(searched.pickup,searched.destination,detail??active??undefined,currentPlan.current?.request)}>
                <Bookmark size={15}/> Save as commute</button></div>
              {detail?<JourneyDetails journey={detail} onBack={()=>{setDetail(null);setNotice("");}} onSave={()=>void saveJourney()} demo={demo}/>:
                <RouteResults key={result.id} result={result} pickup={searched.pickup} destination={searched.destination} preference={preference}
                  onPreference={p=>void rerank(p)} onEdit={reset} onSelect={select} onInspect={inspect} active={active}
                  onCompare={ids=>void rerank(preference,ids)} compared={compared} reranking={ranking} onCloseCompare={()=>setCompared(null)}/>}
            </>}
          </div>
          <div className="map-column" ref={mapArea}>
            <JourneyMap pickup={resultView?searched.pickup:pickup} destination={resultView?searched.destination:destination}
              journey={displayedJourney} routeSelection={routeSelection} demo={demo} picking={picking} busy={busy}
              onStartPicking={startMapPicking} onUsePlace={setJourneyEndpoint} onCancel={()=>setPicking(false)} onClear={reset}
              onSavePlace={place=>{reset();chooseDestination(place);go("saved");}}/>
            <div className="map-caption"><MapPin size={14}/>{displayedJourney&&isGoogleWalk(displayedJourney)?"Walking route by Google Maps":
              demo?"Demo routes are illustrative":"Kochi transit overview"}
              <button className="text-button" onClick={()=>go("about")}>About the data <ArrowUpRight size={13}/></button></div>
          </div>
        </div>
        <section className="transport-section">
          <div className="section-title"><h2>Ways to move</h2></div>
          <div className="transport-row">{visibleModes.map(mode=><button key={mode}
            onClick={()=> mode in networkPaths ? exploreMode(mode) : go("about")}><ModeIcon mode={mode} size={19}/><span>{modes[mode].long}</span></button>)}</div>
        </section>
        {(saved.length>0||recent.length>0)&&<section className="home-shortcuts">
          {saved.length>0&&<div><div className="section-title"><h2>Saved places</h2><button className="text-button" onClick={()=>go("saved")}>View saved <ArrowRight size={15}/></button></div>
            <div>{saved.slice(0,3).map(item=><button className="secondary-button" key={item.label} onClick={()=>void openSaved(item)}><Bookmark size={15}/>{item.label}</button>)}</div></div>}
          {recent.length>0&&<div><div className="section-title"><h2>Recent journeys</h2><button className="text-button" onClick={()=>go("recent")}>View recent <ArrowRight size={15}/></button></div>
            <div>{recent.slice(0,2).map((item,i)=><button className="secondary-button" key={i} onClick={()=>void openRecent(item)}><Clock3 size={15}/>{"name" in item.destination?item.destination.name:"Saved destination"}</button>)}</div></div>}
        </section>}
      </>:<>
        {error&&<p className="inline-error" role="alert">{error}</p>}
        {page==="saved"&&<SavedPanel items={saved} pickup={pickup} destination={destination} onUse={item=>void openSaved(item)}
          onSave={savePlace} onRemove={label=>void removePlace(label)} onPick={()=>{go("home");startMapPicking();}}/>}
        {page==="commutes"&&<CommutePanel items={commutes} draft={commuteDraft} suggestions={guesses("destination")} onSave={persistCommute}
          onRemove={deleteCommute} onOpen={(item,arrival)=>void openCommute(item,arrival)}
          onCloseDraft={()=>setCommuteDraft(null)}/>}
        {(page==="recent"||page==="profile")&&(error||accountError)&&<p className="inline-error" role="alert">{error||accountError}</p>}
        {page==="recent"&&<RecentPanel items={recent} onUse={item=>void openRecent(item)} onFavorite={item=>void favoriteRecent(item)}
          onChange={(action,item)=>void changeHistory(action,item)}/>}
        {page==="profile"&&<AccountPanel account={session?(session.user.email||session.user.phone||"Signed in"):undefined}
          prefs={prefs} onPrefs={updatePrefs} history={{items:recent,onUse:item=>void openRecent(item)}} onOpenHistory={()=>go("recent")}/>}
        {page==="explore"&&<section className="secondary-page">
          <div className="secondary-heading"><Compass/><h1>Explore Kochi</h1></div>
          <div className="section-title"><h2>Transit networks</h2></div>
          <div className="explore-tabs">{(["metro","water"] as const).map(mode=><button key={mode} className="secondary-button" aria-pressed={explore===mode}
            onClick={()=>{if(explore!==mode){setNetwork(null);setExplore(mode);}}}><ModeIcon mode={mode}/>{modes[mode].long}</button>)}</div>
          <div className="sub-card">
            <h2>{modes[explore].long}</h2>
            <p className="muted">{network ? (network.source ? demo?"Demo network":network.source.publisher??network.source.source:"Current route data is unavailable.") : "Loading transit network…"}</p>
            {network?.source?.publisher?.includes("Kochi Metro Rail Limited")&&<p className="muted">Contains data provided by Kochi Metro Rail Limited</p>}
            {network&&network.stops.length>0&&<TransitNetwork key={explore} network={network} mode={explore}
              onUse={(place,endpoint)=>{go("home");setJourneyEndpoint(place,endpoint);}}/>}
            {(explore==="water"||explore==="metro")&&<p className="muted">Change between rail and ferry at Vyttila Mobility Hub.</p>}
          </div>
          <div className="section-title"><h2>Popular destinations</h2></div>
          <div className="popular-grid">{popularCards.map(({place,tone,icon:Icon,description})=><button key={place.id} className="destination-card" onClick={()=>{reset();go("home");chooseDestination(place);}}>
            <span className={`destination-icon ${tone}`}><Icon size={18}/></span><span><strong>{place.name}</strong><small>{description}</small></span></button>)}</div>
        </section>}
        {page==="about"&&<section className="secondary-page">
          <div className="secondary-heading"><Info/><h1>About MoveKochi</h1></div><p className="tagline">One City. Every Way to Move.</p>
          <div className="sub-card"><h2><Sparkles size={20}/> Smart Choice</h2><p>Balanced ranks comparable journeys using cost and time (35% each), convenience (20%) and walking (10%) by default. Change the preference to give another factor more weight.</p></div>
          <div className="sub-card"><h2><FlaskConical size={19}/> Data and estimates</h2><p>Journey estimates include time spent walking, waiting, riding and changing vehicles. Transit estimates assume typical service. Demo fares and travel times are illustrative.</p><p>Provider availability and final fares are confirmed in each provider’s app. Ticketing and booking take place on the external provider’s service.</p></div>
          <div className="sub-card"><h2><Footprints size={19}/> Kochi transport sources</h2>
            <div className="source-links"><a href="https://corporate.kochimetro.org/" target="_blank" rel="noreferrer">Kochi Metro <ArrowUpRight size={14}/></a>
              <a href="https://corporate.kochimetro.org/open-data" target="_blank" rel="noreferrer">Kochi Metro open data <ArrowUpRight size={14}/></a>
              <a href="https://watermetro.co.in/" target="_blank" rel="noreferrer">Kochi Water Metro <ArrowUpRight size={14}/></a>
              <a href="https://www.rapido.bike/Kochi/main-page" target="_blank" rel="noreferrer">Rapido Kochi <ArrowUpRight size={14}/></a></div>
          </div>
        </section>}
      </>}
      <footer><span>MoveKochi <span aria-hidden="true">·</span> One City. Every Way to Move.</span><button onClick={()=>go("about")}>Data &amp; estimates</button></footer>
    </main>
    <nav className="mobile-nav" aria-label="Mobile navigation">{mobile.map(item=><button key={item.id}
      aria-current={page===item.id?"page":undefined} onClick={()=>go(item.id)}><item.icon size={21}/>{item.mobile}</button>)}</nav>
  </>;
}
