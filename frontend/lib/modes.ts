import {Bike, BusFront, CarFront, CarTaxiFront, Footprints, Ship, TrainFront} from "lucide-react";
import type {Mode} from "./types";

export const modes = {
  metro:{title:"Metro",long:"Kochi Metro",color:"#1b7d62",soft:"#e4f3e9",icon:TrainFront},
  water:{title:"Water Metro",long:"Water Metro",color:"#7955ab",soft:"#eee8fa",icon:Ship},
  bus:{title:"Airport feeder",long:"KMRL Airport Feeder",color:"#265b9b",soft:"#e8f0fa",icon:BusFront},
  taxi:{title:"Uber",long:"Uber Taxi",color:"#263a4c",soft:"#e8edf3",icon:CarTaxiFront},
  uber_auto:{title:"Uber Auto",long:"Uber Auto",color:"#a75518",soft:"#fff0df",icon:CarFront},
  bike:{title:"Rapido Bike",long:"Rapido",color:"#157480",soft:"#e1f3f4",icon:Bike},
  rapido_auto:{title:"Rapido Auto",long:"Rapido Auto",color:"#157480",soft:"#e1f3f4",icon:CarFront},
  walk:{title:"Walk",long:"Walking",color:"#606e70",soft:"#edf0ef",icon:Footprints},
} satisfies Record<Mode, { title:string; long:string; color:string; soft:string; icon:typeof TrainFront }>;
export const visibleModes: Mode[] = ["metro","water","bike","taxi"];
