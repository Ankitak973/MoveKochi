import type {FeatureCollection,Geometry,LineString} from "geojson";
import type {Map as MapLibreMap,StyleSpecification} from "maplibre-gl";
import {modes} from "./modes";
import type {Journey,Place,Point} from "./types";

export const cityView={center:[76.292,10.000] as [number,number],zoom:11.6,bearing:0,pitch:0};
export const cityBounds:[[number,number],[number,number]]=[[75.9,9.75],[76.65,10.35]];
export const categories={
  metro:{name:"Kochi Metro",short:"Metro",color:"#08785f",symbol:"M"},
  water:{name:"Water Metro",short:"Water Metro",color:"#7852b1",symbol:"≈"},
  bus:{name:"Airport feeder bus",short:"Feeder",color:"#235eaa",symbol:"B"},
  railway:{name:"Railway stations",short:"Railway",color:"#33465e",symbol:"R"},
  airport:{name:"Airport",short:"Airport",color:"#a55624",symbol:"✈"},
  ferry:{name:"Other ferry terminals",short:"Ferry",color:"#187a97",symbol:"F"},
  hub:{name:"Transport hubs",short:"Hub",color:"#654b3b",symbol:"H"},
} as const;
export type LayerKey=keyof typeof categories;
export const layerKeys=Object.keys(categories) as LayerKey[];
export type NetworkMap=Record<LayerKey,{places:Place[];lines:{name:string;path:Point[]}[]}>;
export type CityGeography={roads:[number,Point[]][];areas:[number,Point[][]][]};
export type MapTheme="light"|"dark";
export const point=([lat,lng]:Point):[number,number]=>[lng,lat];
export const position=(place:Place):[number,number]=>[place.lng,place.lat];
export const emptyFeatures:FeatureCollection={type:"FeatureCollection",features:[]};

function line(path:Point[],properties:Record<string,string|number>){
  const geometry:LineString={type:"LineString",coordinates:path.map(point)};
  return {type:"Feature" as const,geometry,properties};
}

export function cityFeatures(data:CityGeography):FeatureCollection<Geometry>{
  return {type:"FeatureCollection",features:[
    ...data.areas.map(([kind,rings])=>({type:"Feature" as const,properties:{kind},geometry:{
      type:"Polygon" as const,coordinates:rings.map(ring=>ring.map(point)),
    }})),
    ...data.roads.map(([grade,points])=>line(points,{grade})),
  ]};
}

export function transportFeatures(data:NetworkMap):FeatureCollection{
  return {type:"FeatureCollection",features:layerKeys.flatMap(key=>
    data[key].lines.filter(item=>item.path.length>=2).map(item=>line(item.path,{key,name:item.name,color:categories[key].color})))};
}

export function journeyFeatures(journey:Journey|null):FeatureCollection{
  return {type:"FeatureCollection",features:journey?.segments.filter(leg=>leg.path.length>=2)
    .map(leg=>line(leg.path,{mode:leg.mode,color:modes[leg.mode].color}))??[]};
}

const palettes={
  light:{land:"#e7ece3",water:"#a9d5df",park:"#c8dfc1",grass:"#dce7ce",road:"#f7f8f1",main:"#fffdf5",case:"#b9b6a6",halo:"#ffffff"},
  dark:{land:"#1b2e36",water:"#153e56",park:"#213f37",grass:"#293d39",road:"#334953",main:"#4e6268",case:"#263842",halo:"#101d2b"},
};

export function mapStyle():StyleSpecification{
  const p=palettes.light;
  return {
    version:8,sources:{
      city:{type:"geojson",data:emptyFeatures,maxzoom:17,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'},
      transport:{type:"geojson",data:emptyFeatures,attribution:'Contains data provided by <a href="https://kochimetro.org/open-data/" target="_blank" rel="noopener noreferrer">Kochi Metro Rail Limited</a>'},
      journey:{type:"geojson",data:emptyFeatures},
    },
    layers:[
      {id:"land",type:"background",paint:{"background-color":p.land}},
      {id:"green",type:"fill",source:"city",filter:["all",["==",["geometry-type"],"Polygon"],[">",["get","kind"],0]],paint:{"fill-color":["match",["get","kind"],1,p.park,p.grass]}},
      {id:"water-fill",type:"fill",source:"city",filter:["all",["==",["geometry-type"],"Polygon"],["==",["get","kind"],0]],paint:{"fill-color":p.water}},
      {id:"road-local",type:"line",source:"city",filter:["all",["==",["geometry-type"],"LineString"],["<",["get","grade"],2]],minzoom:11,
        layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":p.road,"line-width":["interpolate",["linear"],["zoom"],10,.45,13,1.1,16,3.6,19,8]}},
      {id:"road-outline",type:"line",source:"city",filter:[">=",["get","grade"],2],paint:{"line-color":p.case,"line-width":["interpolate",["linear"],["zoom"],10,1.5,14,4,18,13]}},
      {id:"road-main",type:"line",source:"city",filter:[">=",["get","grade"],2],layout:{"line-cap":"round","line-join":"round"},
        paint:{"line-color":p.main,"line-width":["interpolate",["linear"],["zoom"],10,.8,14,3,18,11]}},
      ...layerKeys.map((key):StyleSpecification["layers"][number]=>({
        id:`transport-${key}`,type:"line",source:"transport",filter:["==",["get","key"],key],
        layout:{"line-cap":"round","line-join":"round"},
        paint:{"line-color":categories[key].color,"line-width":3,"line-opacity":.78,...(key==="water"?{"line-dasharray":[2,1.5]}:{})},
      })),
      {id:"journey-halo",type:"line",source:"journey",layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":p.halo,"line-width":8}},
      {id:"journey-ride",type:"line",source:"journey",filter:["!=",["get","mode"],"walk"],layout:{"line-cap":"round","line-join":"round"},
        paint:{"line-color":["get","color"],"line-width":5}},
      {id:"journey-walk",type:"line",source:"journey",filter:["==",["get","mode"],"walk"],layout:{"line-cap":"round","line-join":"round"},
        paint:{"line-color":["get","color"],"line-width":4,"line-dasharray":[.8,1.4]}},
    ],
  };
}

export function applyTheme(map:MapLibreMap,theme:MapTheme){
  const p=palettes[theme];
  map.setPaintProperty("land","background-color",p.land);
  map.setPaintProperty("green","fill-color",["match",["get","kind"],1,p.park,p.grass]);
  map.setPaintProperty("water-fill","fill-color",p.water);
  map.setPaintProperty("road-local","line-color",p.road);
  map.setPaintProperty("road-outline","line-color",p.case);
  map.setPaintProperty("road-main","line-color",p.main);
  map.setPaintProperty("journey-halo","line-color",p.halo);
}
