import {ArrowUpRight, MapPin} from "lucide-react";

export function Brand({onClick}: {onClick:()=>void}) {
  return <button type="button" className="brand" onClick={onClick} aria-label="MoveKochi home">
    <span className="brand-mark"><MapPin size={26} strokeWidth={1.8}/><ArrowUpRight size={11} strokeWidth={2.4}/></span>
    <span>Move<span>Kochi</span></span>
  </button>;
}
