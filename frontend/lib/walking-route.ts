import {googleMapsKey,loadGoogleMaps} from "./google-maps";
import type {Journey,Place,Point,Result} from "./types";

export const googleWalkingSource="Google Maps walking directions";
type WalkingMetrics={meters:number;seconds:number};
type WalkingInput=WalkingMetrics|"unavailable"|"outside_limit";

async function walkingDirections(origin:Place,destination:Place){
  const maps=await loadGoogleMaps();
  const [{Route},{Place:GooglePlace}]=await Promise.all([
    maps.importLibrary("routes") as Promise<google.maps.RoutesLibrary>,
    maps.importLibrary("places") as Promise<google.maps.PlacesLibrary>,
  ]);
  const waypoint=(place:Place)=>place.source==="google"&&place.id
    ? new GooglePlace({id:place.id}) : {lat:place.lat,lng:place.lng};
  const {routes}=await Route.computeRoutes({
    origin:waypoint(origin),destination:waypoint(destination),travelMode:"WALKING",
    fields:["distanceMeters","durationMillis","path"],
  });
  return routes?.[0];
}

export async function planDirectWalk(origin:Place,destination:Place,maxWalk:number):Promise<{request?:WalkingInput;path:Point[]}>{
  if(!googleMapsKey)return {path:[]};
  const airDistance=Math.hypot((origin.lat-destination.lat)*111200,(origin.lng-destination.lng)*109500);
  if(airDistance>maxWalk+50)return {request:"outside_limit",path:[]};
  let timeout:ReturnType<typeof setTimeout>|undefined;
  try{
    const route=await Promise.race([
      walkingDirections(origin,destination),
      new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(new Error("Walking directions timed out.")),7500);}),
    ]);
    if(!route)return {request:"outside_limit",path:[]};
    const {distanceMeters,durationMillis,path}=route;
    if(typeof distanceMeters!=="number"||!Number.isFinite(distanceMeters)||distanceMeters<0||
       typeof durationMillis!=="number"||!Number.isFinite(durationMillis)||durationMillis<=0||!path||path.length<2){
      return {request:"unavailable",path:[]};
    }
    if(distanceMeters>maxWalk)return {request:"outside_limit",path:[]};
    return {request:{meters:Math.round(distanceMeters),seconds:Math.ceil(durationMillis/1000)},
      path:path.map((point):Point=>[point.lat,point.lng])};
  }catch{
    return {request:"unavailable",path:[]};
  }finally{
    clearTimeout(timeout);
  }
}

export function isGoogleWalk(journey:Journey){
  return journey.segments.length===1&&journey.segments[0].time_source===googleWalkingSource;
}

export function withWalkingPath(result:Result,path:Point[]):Result{
  if(path.length<2)return result;
  return {...result,routes:result.routes.map(journey=>isGoogleWalk(journey)
    ? {...journey,segments:[{...journey.segments[0],path}]}
    : journey)};
}
