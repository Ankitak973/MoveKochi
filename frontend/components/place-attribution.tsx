import type {Place} from "@/lib/types";

export function PlaceAttribution({sources}:{sources:(Place["source"])[]}){
  const osm=sources.includes("osm");
  const overture=sources.includes("overture");
  const google=sources.includes("google");
  if(!osm&&!overture&&!google)return null;
  return <div className="places-attribution" translate="no">
    {osm&&<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>}
    {overture&&<a href="https://docs.overturemaps.org/attribution/#places" target="_blank" rel="noreferrer">Overture Maps Foundation</a>}
    {google&&<span translate="no" aria-label="Google Maps">Google Maps</span>}
  </div>;
}
