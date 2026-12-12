import type {MetadataRoute} from "next";

export default function manifest():MetadataRoute.Manifest{
  return {
    id:"/",
    name:"MoveKochi",
    short_name:"MoveKochi",
    start_url:"/",
    scope:"/",
    display:"standalone",
    background_color:"#f5f8f5",
    theme_color:"#176B55",
    icons:[
      {src:"/icons/movekochi-192.png",sizes:"192x192",type:"image/png"},
      {src:"/icons/movekochi-512.png",sizes:"512x512",type:"image/png"},
      {src:"/icons/movekochi-512.png",sizes:"512x512",type:"image/png",purpose:"maskable"},
    ],
  };
}
