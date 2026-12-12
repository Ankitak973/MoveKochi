import {copyFile,mkdir} from "node:fs/promises";

const source = new URL("../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url);
const target = new URL("../public/map-assets/", import.meta.url);
await mkdir(target,{recursive:true});
await copyFile(source,new URL("maplibre-gl-worker.mjs",target));
