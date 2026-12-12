import {expect,test,type Page} from "@playwright/test";

test.use({viewport:{width:1366,height:900}});
test.skip(process.env.MOVEKOCHI_TEST_GOOGLE_MAPS!=="1","Requires a browser key on the test app and access to Google Maps.");

async function openSample(page:Page){
  await page.goto("/");
  await page.getByRole("button",{name:"Try a sample",exact:true}).click();
  const map=page.getByRole("region",{name:"Journey map"});
  await expect(map.locator(".gm-style")).toBeVisible({timeout:20000});
  return map;
}

test("runs a submitted route search once the selected Google address resolves",async ({page})=>{
  await openSample(page);
  const destination=page.getByRole("combobox",{name:"Destination",exact:true});
  await destination.fill("Lisie Hospital Kochi");
  const suggestion=page.getByRole("listbox",{name:"Destination suggestions"}).getByRole("option",{name:/Lisie Hospital/i}).first();
  await expect(suggestion).toBeVisible({timeout:15000});

  await page.evaluate(async()=>{
    const {Place}=await google.maps.importLibrary("places") as google.maps.PlacesLibrary;
    const fetchFields=Place.prototype.fetchFields;
    const released=new Promise<void>(resolve=>{
      document.addEventListener("movekochi-release-place",()=>resolve(),{once:true});
    });
    Place.prototype.fetchFields=async function(...args){
      await released;
      return fetchFields.apply(this,args);
    };
  });

  let searches=0;
  page.on("request",request=>{if(request.url().endsWith("/api/routes/search")&&request.method()==="POST")searches++;});
  await suggestion.click();
  await page.getByRole("button",{name:"Find Best Routes",exact:true}).click();
  await expect(page.getByRole("button",{name:"Finding routes…",exact:true})).toBeDisabled();
  await expect(page.getByRole("alert").filter({hasText:"Select a pickup and destination"})).toHaveCount(0);
  expect(searches).toBe(0);

  const routed=page.waitForResponse(response=>response.url().endsWith("/api/routes/search")&&response.request().method()==="POST");
  await page.evaluate(()=>document.dispatchEvent(new Event("movekochi-release-place")));
  expect((await routed).ok()).toBe(true);
  await expect(page.locator(".journey-endpoints")).toContainText(/Ernakulam Junction.*Lisie Hospital/is);
  expect(searches).toBe(1);
});

test("keyboard activation opens the focused Google station after switching layers",async ({page})=>{
  const map=await openSample(page);
  const layerMenu=map.getByRole("button",{name:"Map layers",exact:true});
  await layerMenu.click();
  const layers=map.getByRole("group",{name:"Transport layers"});
  const station=map.getByRole("button",{name:"Select M.G. Road Metro on map",exact:true});
  const metro=layers.getByRole("checkbox",{name:"Kochi Metro",exact:true});
  await metro.uncheck();
  await expect(station).toHaveCount(0);
  await metro.check();
  await expect(station).toBeAttached();

  await layers.getByRole("checkbox",{name:"Transport hubs",exact:true}).check();
  await expect(map.getByRole("button",{name:"Select Vyttila Mobility Hub on map",exact:true})).toBeAttached();
  await layerMenu.click();

  await station.focus();
  await expect(station).toBeFocused();
  await page.keyboard.press("Enter");
  const pin=map.getByRole("region",{name:"Selected map place"});
  await expect(pin).toContainText("M.G. Road Metro");
  await pin.getByRole("button",{name:"Use as destination",exact:true}).click();
  await expect(page.locator(".journey-endpoints")).toContainText(/Ernakulam Junction.*M\.G\. Road Metro/is);
  await expect(map.locator(".endpoint-marker")).toHaveCount(2);
});
