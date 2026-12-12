import {expect,test,type Page} from "@playwright/test";

const googleMaps=process.env.MOVEKOCHI_TEST_GOOGLE_MAPS==="1";
const mapName=googleMaps?"Google Maps":"OpenStreetMap";

async function sample(page:Page){
  await page.getByRole("button",{name:"Try a sample"}).click();
}
async function results(page:Page){
  await sample(page);
  await page.getByRole("button",{name:"Find Best Routes"}).click();
  await expect(page.getByRole("heading",{name:"Best ways to get there"})).toBeVisible({timeout:15000});
}

async function chooseSuggestion(page:Page,field:"Pickup location"|"Destination",query:string,name:RegExp){
  const input=page.getByRole("combobox",{name:field,exact:true});
  await input.fill(query);
  await page.getByRole("listbox",{name:`${field} suggestions`}).getByRole("option",{name}).first().click();
  await expect(page.locator(".location-field").filter({has:input}).locator(".spin")).toHaveCount(0,{timeout:12000});
  await expect(input).toHaveValue(name);
}

async function expectRoadDirections(page:Page,mode:"driving"|"two-wheeler"){
  const link=page.getByRole("link",{name:"Open road directions"});
  await expect(link).toBeVisible();
  const url=new URL((await link.getAttribute("href"))!);
  if(googleMaps){
    expect(url.origin+url.pathname).toBe("https://www.google.com/maps/dir/");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      api:"1",origin:"9.96755,76.2917",destination:"10.02713,76.30842",travelmode:mode,
    });
  }else{
    expect(url.origin+url.pathname).toBe("https://www.openstreetmap.org/directions");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      engine:"fossgis_osrm_car",route:"9.96755,76.2917;10.02713,76.30842",
    });
  }
  return url.href;
}

test.beforeEach(async ({page})=>{
  if(googleMaps)test.setTimeout(45000);
  await page.goto("/");
  await expect(page.getByText("Demo mode",{exact:true})).toBeVisible();
  if(googleMaps)await expect(page.getByRole("region",{name:"Journey map"}).locator(".gm-style")).toBeVisible({timeout:15000});
});

test("opens the configured map, pans, zooms and switches theme",async ({page})=>{
  const errors:string[]=[];
  page.on("pageerror",error=>errors.push(error.message));
  page.on("console",message=>{
    if(/Maps Demo Key limit reached|OverQuotaMapError/.test(message.text()))errors.push("Google Maps quota exceeded.");
  });
  const map=page.getByRole("region",{name:"Journey map"});
  const surface=map.locator(googleMaps?".google-map-surface":".maplibregl-canvas");
  const station=map.getByRole("button",{name:"Select M.G. Road Metro on map",exact:true});
  await expect(surface).toBeVisible({timeout:15000});
  await expect(station).toBeVisible({timeout:15000});
  if(!googleMaps)await expect(map.getByText("OpenStreetMap",{exact:false}).first()).toBeAttached();
  const position=async()=>{
    const box=await station.boundingBox();
    return box?[Math.round(box.x),Math.round(box.y)]:null;
  };
  const before=await position();
  await map.getByRole("button",{name:"Zoom in"}).click();
  await expect.poll(position).not.toEqual(before);
  const frame=(await surface.boundingBox())!;
  const at={x:frame.x+frame.width*.68,y:frame.y+frame.height*.56};
  const zoomed=await position();
  await page.mouse.move(at.x,at.y);
  await page.mouse.down();
  await page.mouse.move(at.x+42,at.y+34,{steps:6});
  await page.mouse.up();
  await expect.poll(position).not.toEqual(zoomed);
  const rotate=map.getByRole("button",{name:"Rotate map"});
  if(!googleMaps||await rotate.isVisible())await rotate.click();
  await map.getByRole("button",{name:"Reset map to Kochi"}).click();
  await map.getByRole("button",{name:"Use dark map"}).click();
  await expect(map).toHaveClass(/dark/);
  await expect(surface).toBeVisible({timeout:15000});
  await expect(station).toBeVisible({timeout:15000});
  await map.getByRole("button",{name:"Use light map"}).click();
  await expect(map).toHaveClass(/light/);
  await expect(surface).toBeVisible({timeout:15000});
  await expect(station).toBeVisible({timeout:15000});
  expect(errors).toEqual([]);
});

test("toggles every transport layer and uses a station popup",async ({page})=>{
  const map=page.getByRole("region",{name:"Journey map"});
  await map.getByRole("button",{name:"Map layers"}).click();
  const layers=map.getByRole("group",{name:"Transport layers"});
  for(const [layer,place] of [
    ["Kochi Metro","M.G. Road Metro"],["Water Metro","High Court Water Metro"],
    ["Airport feeder bus","Cochin Airport feeder stop"],["Railway stations","Ernakulam Town"],
    ["Airport","Cochin International Airport"],["Other ferry terminals","Ernakulam Boat Jetty"],
    ["Transport hubs","Vyttila Mobility Hub"],
  ]){
    const toggle=layers.getByRole("checkbox",{name:layer,exact:true});
    await toggle.uncheck();
    await expect(map.getByRole("button",{name:`Select ${place} on map`,exact:true})).toHaveCount(0);
    await toggle.check();
    await expect(map.getByRole("button",{name:`Select ${place} on map`,exact:true})).toBeAttached();
  }
  await map.getByRole("button",{name:"Map layers"}).click();
  const station=map.getByRole("button",{name:"Select M.G. Road Metro on map",exact:true});
  await station.focus();
  await expect(station).toBeFocused();
  await page.keyboard.press("Enter");
  const popup=map.getByRole("region",{name:"Selected map place"});
  await expect(popup).toContainText("M.G. Road Metro");
  await popup.getByRole("button",{name:"Use as destination"}).click();
  await expect(page.getByRole("combobox",{name:"Destination",exact:true})).toHaveValue("M.G. Road Metro");
});

test("keeps both endpoints, updates the map by mode and clears the route",async ({page})=>{
  await results(page);
  const map=page.getByRole("region",{name:"Journey map"});
  await expect(map.locator(".endpoint-marker")).toHaveCount(2);
  await page.getByRole("button",{name:"Show Walk + Metro + Walk on map",exact:true}).first().click();
  const summary=map.getByLabel("Map route summary");
  await expect(summary).toContainText("Metro");
  await expect(map.locator(".interchange-marker").first()).toBeAttached();
  await page.getByRole("button",{name:"Show Rapido Bike on map",exact:true}).click();
  await expect(summary).toContainText("Rapido Bike");
  await expect(summary).not.toContainText("Metro");
  await summary.getByRole("button",{name:"Clear route"}).click();
  await expect(summary).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Find Best Routes"})).toBeVisible();
});

test("requires selected coordinates, supports keyboard suggestions and swaps and clears locations",async ({page})=>{
  await page.getByRole("button",{name:"Find Best Routes"}).click();
  await expect(page.getByRole("alert").filter({hasText:"Select a pickup and destination"})).toBeVisible();
  const pickup=page.getByRole("combobox",{name:"Pickup location"});
  const dest=page.getByRole("combobox",{name:"Destination",exact:true});
  await pickup.fill("Ernakulam Junction");
  const junction=page.getByRole("listbox",{name:"Pickup location suggestions"}).getByRole("option").first();
  await expect(junction).toContainText(/Ernakulam Junction/i,{timeout:15000});
  await pickup.press("ArrowDown");
  await expect(junction).toHaveAttribute("aria-selected","true");
  await pickup.press("Enter");
  await expect(page.locator(".location-field").filter({has:pickup}).locator(".spin")).toHaveCount(0);
  await expect(pickup).toHaveValue(/Ernakulam Junction/i);
  await chooseSuggestion(page,"Destination","Lisie Hospital",/^Lisie Hospital/i);
  const pickupName=await pickup.inputValue();
  const destinationName=await dest.inputValue();
  await page.getByRole("button",{name:"Swap locations"}).click();
  await expect(pickup).toHaveValue(destinationName);
  await expect(dest).toHaveValue(pickupName);
  await page.getByRole("button",{name:"Clear destination"}).click();
  await expect(dest).toHaveValue("");
});

test("calculates routes, reranks the same routes, updates the map and compares journeys",async ({page})=>{
  await expect(page.getByLabel("Departure option")).toHaveCount(0);
  await results(page);
  const cards=page.locator(".route-card");
  const count=await cards.count();
  expect(count).toBeGreaterThan(4);
  await expect(cards.first()).toContainText("Best overall");
  const options=page.getByRole("group",{name:"Route options"});
  await options.getByRole("button",{name:"Public transport",exact:true}).click();
  await expect(cards.getByRole("button",{name:"Show Uber on map",exact:true})).toHaveCount(0);
  await expect(cards.filter({hasText:"Estimated journey time"}).first()).toBeVisible();
  await options.getByRole("button",{name:"Direct rides",exact:true}).click();
  await expect(cards.getByRole("button",{name:"Show Uber on map",exact:true})).toBeVisible();
  await expect(cards.getByRole("button",{name:/Show .*Metro.* on map/})).toHaveCount(0);
  await options.getByRole("button",{name:"All routes",exact:true}).click();
  await cards.getByRole("button",{name:"Show Rapido Bike on map",exact:true}).click();
  await expect(page.getByLabel("Map route summary")).toContainText("Rapido Bike");
  await page.getByRole("button",{name:"Cheapest",exact:true}).click();
  await expect(page.getByRole("button",{name:"Cheapest",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(cards).toHaveCount(count);
  await cards.nth(0).getByRole("checkbox").check();
  await cards.nth(1).getByRole("checkbox").check();
  await page.getByRole("button",{name:"Compare (2)",exact:true}).click();
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByRole("table")).toContainText("Fare source");
});

test("suggests hospitals and neighbourhoods outside the sample list in both fields",async ({page})=>{
  const pickup=page.getByRole("combobox",{name:"Pickup location"});
  const destination=page.getByRole("combobox",{name:"Destination",exact:true});
  await pickup.fill("Lisie Hos");
  await expect(page.getByRole("listbox",{name:"Pickup location suggestions"})
    .getByRole("option").filter({hasText:"Lisie Hospital"}).first()).toBeVisible();
  await pickup.press("Enter");
  await expect(pickup).toHaveValue("Lisie Hospital");
  await destination.fill("Panampilly Nag");
  const options=page.getByRole("listbox",{name:"Destination suggestions"});
  await expect(options.getByRole("option").filter({hasText:"Panampilly Nagar"}).first()).toBeVisible();
  await options.getByRole("option").filter({has:page.getByText("Panampilly Nagar",{exact:true})}).first().click();
  await expect(destination).toHaveValue("Panampilly Nagar");
});

test("finds Kochi hostels and apartments and uses them as route endpoints",async ({page})=>{
  const pickup=page.getByRole("combobox",{name:"Pickup location"});
  await pickup.fill("Backpackers Hostel");
  await page.getByRole("listbox",{name:"Pickup location suggestions"}).getByRole("option",{name:/^Backpackers Hostel/}).click();
  await expect(pickup).toHaveValue("Backpackers Hostel");
  const map=page.getByRole("region",{name:"Journey map"});
  const search=map.getByRole("searchbox",{name:"Search places on the map"});
  await search.fill("flats in Kakkanad");
  await search.press("Enter");
  await map.getByRole("list",{name:"Map search results"}).getByRole("button",{name:/Apartment/i}).first().click();
  await map.getByRole("button",{name:"Use as destination"}).click();
  await expect(page.getByRole("heading",{name:"Best ways to get there"})).toBeVisible();
  await expect(map.locator(".endpoint-marker")).toHaveCount(2);
});

test("shows a complete timeline and safely hands off to official external destinations",async ({page})=>{
  await results(page);
  await page.locator(".route-card").filter({hasText:"Rapido Bike"}).first().getByRole("button",{name:"Journey details"}).click();
  await expect(page.getByRole("heading",{name:"Journey details"})).toBeVisible();
  await expect(page.locator(".timeline")).toContainText("Time source");
  await expect(page.getByRole("link",{name:"Visit Rapido"})).toHaveAttribute("href","https://www.rapido.bike/Kochi/main-page");
  const rapido=await expectRoadDirections(page,"two-wheeler");
  await expect(page.locator(".detail-actions").getByRole("link",{name:`View on ${mapName}`})).toHaveAttribute("href",rapido);
  await page.getByRole("button",{name:"Save journey"}).click();
  await expect(page.getByRole("status")).toContainText("Journey saved");
  await page.getByRole("button",{name:"Back to routes"}).click();
  await expect(page.getByRole("heading",{name:"Best ways to get there"})).toBeVisible();
});

test("Metro has a single WhatsApp ticket action and Uber opens driving navigation",async ({page})=>{
  await results(page);
  const cards=page.locator(".route-card");
  await cards.filter({has:page.getByRole("button",{name:"Show Walk + Metro + Walk on map",exact:true})})
    .first().getByRole("button",{name:"Journey details"}).click();
  const metro=page.locator(".timeline-leg").filter({has:page.getByRole("heading",{name:/Kochi Metro/})});
  await expect(metro.getByRole("link")).toHaveCount(1);
  const booking=metro.getByRole("link",{name:"Book Metro Ticket on WhatsApp"});
  const redirect=await page.request.get((await booking.getAttribute("href"))!,{maxRedirects:0});
  expect(redirect.status()).toBe(307);
  expect(redirect.headers().location).toBe("https://wa.me/919188957488?text=Hi");
  await page.getByRole("button",{name:"Back to routes"}).click();
  await cards.filter({has:page.getByRole("button",{name:"Show Uber on map",exact:true})})
    .getByRole("button",{name:"Journey details"}).click();
  await expectRoadDirections(page,"driving");
});

test("loads, surfaces API errors and can retry",async ({page})=>{
  await sample(page);
  await page.route("**/api/routes/search",async route=>{
    await new Promise(resolve=>setTimeout(resolve,500));
    await route.fulfill({status:503,json:{detail:"Journey planning is temporarily unavailable."}});
  },{times:1});
  await page.getByRole("button",{name:"Find Best Routes"}).click();
  await expect(page.getByRole("button",{name:"Finding routes…"})).toBeDisabled();
  await expect(page.getByRole("alert").filter({hasText:"temporarily unavailable"})).toBeVisible();
  await page.getByRole("button",{name:"Find Best Routes"}).click();
  await expect(page.getByRole("heading",{name:"Best ways to get there"})).toBeVisible();
});

test("GPS and a map pin can start a route without typing the destination",async ({page,context})=>{
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({latitude:9.968,longitude:76.29});
  await page.getByRole("button",{name:"Use current location"}).click();
  await expect(page.getByRole("combobox",{name:"Pickup location"})).toHaveValue("Current location");
  const map=page.getByRole("region",{name:"Journey map"});
  await map.getByRole("button",{name:"Pick a place on map"}).click();
  const surface=map.locator(googleMaps?".google-map-surface":".maplibregl-canvas");
  const frame=(await surface.boundingBox())!;
  await surface.click({position:{x:frame.width*.72,y:frame.height*.42}});
  const pin=map.getByRole("region",{name:"Selected map place"});
  await expect(pin).toBeVisible();
  const picked=await pin.locator("strong").first().innerText();
  await pin.getByRole("button",{name:"Use as destination",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Best ways to get there"})).toBeVisible({timeout:15000});
  await expect(page.locator(".journey-endpoints")).toContainText("Current location");
  await expect(page.locator(".journey-endpoints")).toContainText(picked==="Map pin"?"Map destination":picked);
});

test("a place picked through map search recalculates endpoints",async ({page})=>{
  await page.getByRole("button",{name:"LuLu Mall Edappally"}).click();
  const map=page.getByRole("region",{name:"Journey map"});
  const search=map.getByRole("searchbox",{name:"Search places on the map"});
  if(!googleMaps){
    const place={id:"ernakulam",name:"Ernakulam Junction",lat:9.96755,lng:76.2917};
    await page.route("**/api/locations/map-points?**",route=>route.fulfill({json:[place]}),{times:1});
  }
  await search.fill("Ernakulam Junction");
  await search.press("Enter");
  await map.getByRole("list",{name:"Map search results"}).getByRole("button",{name:/^Ernakulam Junction/i}).first().click();
  await map.getByRole("button",{name:"Use as pickup"}).click();
  await expect(page.getByRole("heading",{name:"Best ways to get there"})).toBeVisible();
  await expect(page.locator(".journey-endpoints")).toContainText("Ernakulam Junction");
  await expect(map.locator(".endpoint-marker")).toHaveCount(2);
  await search.fill("Marine Drive");
  await search.press("Enter");
  await map.getByRole("list",{name:"Map search results"}).getByRole("button",{name:/^Marine Drive/i}).first().click();
  await map.getByRole("button",{name:"Use as destination"}).click();
  await expect(page.locator(".journey-endpoints")).toContainText("Marine Drive");
});

test("saves Home and retains guest preferences",async ({page})=>{
  await sample(page);
  await page.getByRole("button",{name:"Saved Places",exact:true}).click();
  await page.getByLabel("Label", {exact:true}).fill("Home");
  await page.getByRole("button",{name:"Save place"}).click();
  await expect(page.getByText("Place saved.",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Profile",exact:true}).click();
  await page.getByLabel("Default recommendation").selectOption("comfort");
  await page.getByRole("button",{name:"Save preferences"}).click();
  await page.reload();
  await page.getByRole("button",{name:"Profile",exact:true}).click();
  await expect(page.getByLabel("Default recommendation")).toHaveValue("comfort");
});

test("saves a commute when the mobile browser has no randomUUID method",async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>Object.defineProperty(window.crypto,"randomUUID",{value:undefined}));
  await page.reload();
  await results(page);
  await page.getByRole("button",{name:"Save as commute",exact:true}).click();
  await page.getByLabel("Journey name").fill("Phone commute");
  await page.getByRole("button",{name:"Save journey",exact:true}).click();
  await expect(page.getByRole("status").filter({hasText:"Journey saved."})).toBeVisible();

  await page.reload();
  const mobile=page.getByRole("navigation",{name:"Mobile navigation"});
  await mobile.getByRole("button",{name:"Commutes",exact:true}).click();
  const saved=page.getByRole("article").filter({has:page.getByRole("heading",{name:"Phone commute",exact:true})});
  await expect(saved).toContainText(/Ernakulam Junction.*LuLu Mall/is);
  await saved.getByRole("button",{name:"Plan journey",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Best ways to get there"})).toBeVisible({timeout:15000});
});

test("390px layout fits the screen and exposes the mobile navigation",async ({page})=>{
  await page.setViewportSize({width:390,height:844});
  const nav=page.getByRole("navigation",{name:"Mobile navigation"});
  await expect(nav).toBeVisible();
  await expect(nav.getByRole("button")).toHaveCount(5);
  await expect(nav.getByRole("button",{name:"Commutes"})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await results(page);
  const map=page.getByRole("region",{name:"Journey map"});
  await expect(map).toBeVisible();
  const expandedMap=await map.boundingBox();
  const selected=page.locator(".route-card.selected");
  const route=await selected.getByRole("button",{name:/Show .* on map/}).getAttribute("aria-label");
  await page.getByRole("button",{name:/^Hide routes/}).click();
  await expect(selected).toBeHidden();
  await expect(map).toBeVisible();
  expect((await map.boundingBox())!.height).toBeGreaterThan(expandedMap!.height);
  await page.getByRole("button",{name:/^Compare routes/}).click();
  await expect(selected.getByRole("button",{name:route??""})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await nav.getByRole("button",{name:"Explore"}).click();
  await expect(page.getByRole("heading",{name:"Explore Kochi"})).toBeVisible();
});

test("compares the recommended car and ferry alternative and can show just Water Metro",async ({page})=>{
  await chooseSuggestion(page,"Pickup location","High Court Junction",/^High Court (?:Signal )?Junction/i);
  await page.getByRole("button",{name:"Fort Kochi Heritage district"}).click();
  await page.getByRole("button",{name:"Find Best Routes"}).click();

  const comparison=page.getByRole("region",{name:"Automatic recommendation"});
  await expect(comparison).toContainText("Walk + Water Metro + Walk");
  await expect(comparison).toContainText("Public transport alternative");
  await expect(comparison).toContainText("Comparison uses demo estimates");
  await expect(page.locator(".route-card.selected")).toContainText("Estimated journey time");
  await expect(page.locator(".route-card.selected")).not.toContainText(/\b(?:am|pm)\b/i);
  const filters=page.getByRole("group",{name:"Route options"});
  await filters.getByRole("button",{name:"Water Metro",exact:true}).click();
  await expect(page.getByRole("button",{name:"Show Rapido Bike on map",exact:true})).toHaveCount(0);
  await expect(page.locator(".route-card.selected")).toContainText("Water Metro");
  await expect(page.getByLabel("Map route summary")).toContainText("Water Metro");
  await filters.getByRole("button",{name:"All routes"}).click();
  await page.getByRole("button",{name:"Show Rapido Bike on map",exact:true}).click();
  await expect(page.getByLabel("Map route summary")).toContainText("Rapido Bike");
  await comparison.getByRole("button",{name:"Show recommended route"}).click();
  await expect(page.locator(".route-card.selected").getByRole("button",{name:"Show Uber on map",exact:true})).toBeVisible();
});

test("can explore ferry corridors without a timetable",async ({page})=>{
  await page.getByRole("navigation",{name:"Main navigation"}).getByRole("button",{name:"Explore"}).click();
  await page.getByRole("button",{name:"Water Metro",exact:true}).click();
  await page.getByText("Ferry routes",{exact:true}).click();
  await expect(page.getByText("High Court Water Metro → Fort Kochi Water Metro",{exact:true})).toBeVisible();
  await expect(page.getByText(/timetable|published ferry departures/i)).toHaveCount(0);
});

test("selects a Water Metro terminal in Explore and plans a combined trip via Vyttila",async ({page})=>{
  const navigation=page.getByRole("navigation",{name:"Main navigation"});
  await navigation.getByRole("button",{name:"Explore"}).click();
  const stations=page.getByLabel("Metro station",{exact:true});
  await expect(stations.locator("option")).toHaveCount(26);
  await stations.selectOption({label:"Ernakulam South Metro"});
  const stationLink=page.getByRole("link",{name:`View on ${mapName}`});
  await expect(stationLink).toHaveAttribute("href",googleMaps? /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/ : /^https:\/\/www\.openstreetmap\.org\/\?mlat=/);
  await page.getByRole("button",{name:"Use as pickup"}).click();
  await expect(page.getByRole("combobox",{name:"Pickup location"})).toHaveValue("Ernakulam South Metro");
  await navigation.getByRole("button",{name:"Explore"}).click();
  await page.getByRole("button",{name:"Water Metro",exact:true}).click();
  await page.getByText("Ferry routes",{exact:true}).click();
  await expect(page.getByText("High Court Water Metro → Mattancherry Water Metro",{exact:true})).toBeVisible();
  await page.getByLabel("Water Metro terminal",{exact:true}).selectOption({label:"Kakkanad Water Metro"});
  await page.getByRole("button",{name:"Use as destination"}).click();
  const filters=page.getByRole("group",{name:"Route options"});
  await filters.getByRole("button",{name:"Metro + Water Metro",exact:true}).click();
  const selected=page.locator(".route-card.selected");
  await expect(selected.getByRole("button",{name:"Show Walk + Metro + Walk + Water Metro + Walk on map",exact:true})).toBeVisible();
  await selected.getByRole("button",{name:"Journey details"}).click();
  const timeline=page.locator(".timeline");
  await expect(timeline).toContainText("Get off at Vyttila Metro");
  await expect(timeline).toContainText("Vyttila Metro → Vyttila Water Metro");
  await expect(timeline).toContainText("Board at Vyttila Water Metro");
  await expect(timeline).toContainText("Get off at Kakkanad Water Metro");
});

test("shows supported ride and rail-to-ferry choices and can expand every result",async ({page})=>{
  await page.getByRole("button",{name:"LuLu Mall Edappally"}).click();
  await page.getByRole("button",{name:"Swap locations"}).click();
  await page.getByRole("button",{name:"Fort Kochi Heritage district"}).click();
  const pending=page.waitForResponse(response=>response.url().endsWith("/api/routes/search")&&response.request().method()==="POST");
  await page.getByRole("button",{name:"Find Best Routes"}).click();
  const response=await pending;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({time_mode:"estimate"});
  const {routes}=await response.json();
  for(const route of routes){
    expect(route.segments.every((leg:{mode:string})=>leg.mode!=="bus"&&leg.mode!=="auto")).toBe(true);
  }
  const cards=page.locator(".route-card");
  for(const mode of ["Uber","Uber Auto","Rapido Bike","Rapido Auto"]){
    const direct=cards.filter({has:page.getByRole("button",{name:`Show ${mode} on map`,exact:true})});
    await expect(direct).toContainText(/\d+ min/);
    await expect(direct).toContainText(/₹\d+/);
  }
  const mixed=cards.filter({has:page.getByRole("button",{name:"Show Walk + Metro + Walk + Water Metro + Walk on map",exact:true})})
    .filter({hasText:/Edappally Metro.*Fort Kochi Water Metro/}).first();
  await expect(mixed).toContainText(/₹\d+/);
  await expect(mixed).toContainText(/\d+ min/);
  while(await cards.count()<routes.length){
    const previous=await cards.count();
    await page.getByRole("button",{name:"Show more routes"}).click();
    await expect.poll(()=>cards.count()).toBeGreaterThan(previous);
  }
  await expect(cards).toHaveCount(routes.length);
  await mixed.getByRole("button",{name:"Journey details"}).click();
  const timeline=page.locator(".timeline");
  await expect(timeline).toContainText("Board at Edappally Metro");
  await expect(timeline).toContainText("Get off at Fort Kochi Water Metro");
  await expect(timeline).not.toContainText(/\b(?:am|pm)\b|timetable/i);
});

test("airport results show the direct car first, then Metro with airport feeder or car",async ({page})=>{
  await page.getByRole("button",{name:"LuLu Mall Edappally"}).click();
  await page.getByRole("button",{name:"Swap locations"}).click();
  await chooseSuggestion(page,"Destination","Cochin International Airport",/^Cochin International Airport/i);
  await page.getByRole("button",{name:"Find Best Routes"}).click();
  await expect(page.getByText(/Airport car estimates/)).toContainText("10-minute pickup allowance");
  const cards=page.locator(".route-card");
  await expect(cards.first().getByRole("button",{name:"Show Uber on map",exact:true})).toBeVisible();
  const summary=page.getByRole("region",{name:"Automatic recommendation"});
  await expect(summary).toContainText("Airport feeder connection");
  await expect(summary).toContainText("Metro with a car connection");
  const feeder=cards.filter({has:page.getByRole("button",{name:/^Show Walk \+ Metro \+ Airport feeder \+ Walk on map$/})}).first();
  await expect(feeder).toContainText("Aluva Metro");
  await expect(feeder).toContainText("Cochin Airport feeder stop");
  await cards.first().getByRole("button",{name:"Journey details"}).click();
  await expect(page.locator(".timeline")).toContainText("Estimated wait · 10 min");
});
