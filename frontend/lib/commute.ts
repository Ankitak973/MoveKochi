import type {Commute,Schedule} from "./types";

export const weekdays=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
export const weekdaySchedule:Schedule={days:[0,1,2,3,4],departure:"08:30",arrival:null,reminder:0};

export function newCommuteId(){
  // getRandomValues also works when the planner is opened over local Wi-Fi HTTP.
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&0x0f)|0x40;
  bytes[8]=(bytes[8]&0x3f)|0x80;
  const hex=Array.from(bytes,byte=>byte.toString(16).padStart(2,"0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export function nextOccurrence(schedule:Schedule,clock=schedule.departure,now=new Date()){
  const ist=new Date(now.getTime()+330*60000);
  ist.setUTCHours(0,0,0,0);
  for(let offset=0;offset<=7;offset++){
    const day=new Date(ist.getTime()+offset*86400000);
    if(!schedule.days.includes((day.getUTCDay()+6)%7))continue;
    const occurrence=new Date(`${day.toISOString().slice(0,10)}T${clock.slice(0,5)}:00+05:30`);
    if(occurrence>now)return occurrence;
  }
  return null;
}

export function downloadReminder(item:Commute){
  if(!item.schedule)return;
  const start=nextOccurrence(item.schedule);
  if(!start)return;
  const stamp=(date:Date)=>date.toISOString().replace(/[-:]|\.\d{3}/g,"");
  const escape=(value:string)=>value.replace(/\\/g,"\\\\").replace(/[\r\n]+/g,"\\n").replace(/([,;])/g,"\\$1");
  const utcDayOffset=item.schedule.departure.slice(0,5)<"05:30"?6:0;
  const days=item.schedule.days.map(day=>["MO","TU","WE","TH","FR","SA","SU"][(day+utcDayOffset)%7]).join(",");
  const text=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//MoveKochi//Commute//EN","BEGIN:VEVENT",
    `UID:${item.id}@movekochi`,`DTSTAMP:${stamp(new Date())}`,`DTSTART:${stamp(start)}`,
    `RRULE:FREQ=WEEKLY;BYDAY=${days}`,`SUMMARY:${escape(item.name)}`,
    ...(item.schedule.reminder?["BEGIN:VALARM",`TRIGGER:-PT${item.schedule.reminder}M`,"ACTION:DISPLAY","DESCRIPTION:MoveKochi commute","END:VALARM"]:[]),
    "END:VEVENT","END:VCALENDAR",""].join("\r\n");
  const url=URL.createObjectURL(new Blob([text],{type:"text/calendar;charset=utf-8"}));
  const link=document.createElement("a");
  link.href=url;link.download="movekochi-commute.ics";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
