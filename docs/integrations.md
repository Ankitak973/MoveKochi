# Integrations and data sources

## Google Maps and Places

Set `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` in `frontend/.env.local` and restart Next.js. Enable Maps JavaScript API and Places API (New) on the key’s project. Restrict the browser key to the application’s permitted website referrers. Set `NEXT_PUBLIC_GOOGLE_MAP_ID` to use a project map style. The app uses Google Places autocomplete for pickup and destination, Google Places Text Search for the map, and Google place details for clicks on native map labels. Saved Google selections use place IDs to retrieve fresh details. MoveKochi draws its existing multimodal journey legs on the Google basemap. [Google Maps JavaScript API](https://developers.google.com/maps/documentation/javascript/overview) · [Places autocomplete](https://developers.google.com/maps/documentation/javascript/place-autocomplete-data)

Enable Routes API for direct walking directions. When the endpoints are within the rider’s walking range, the browser requests a Google pedestrian route and uses its distance and duration in trip ranking. The route shape stays in the current browser search and is drawn on Google Maps. If Google walking directions fail, the app can offer the Google Maps walking link or use configured Valhalla routing. [Google Maps Routes for JavaScript](https://developers.google.com/maps/documentation/javascript/routes/get-a-route)

## Offline map and search

When Google Maps is unconfigured or fails to load, the browser renders the bundled `frontend/public/kochi-map.json` with MapLibre GL JS and WebGL 2. The file contains OpenStreetMap roads and areas extracted for Kochi, including Aluva and the airport. For coverage outside the bundled area, expand and regenerate the snapshot. [OpenStreetMap attribution](https://www.openstreetmap.org/copyright)

The reference rail corridor and station locations are from KMRL’s historical GTFS geometry. The ferry routes use overlapping OpenStreetMap ways reviewed against the operator’s published network. The Willingdon Island to Mattancherry section is shown where a shape exists. Journeys with gaps in verified geometry show their stops and identify the missing line. The airport feeder layer shows verified service endpoints. It does not assume a street alignment. See `data/build_transit_geometry.py` for source way identifiers.

## Search and road routing

Search uses independently bundled OpenStreetMap and Overture Places catalogues. The OpenStreetMap snapshot includes named buildings and addresses in greater Kochi. The Overture extract uses the 2026-11-18.0 release, clipped to `76.16,9.81,76.51,10.21`. It contains named points and omits low-confidence records and listings marked permanently closed. Update it with `overturemaps download --release=2026-11-18.0 --bbox=76.16,9.81,76.51,10.21 -f geojson --type=place -o kochi.geojson` and `python data/build_overture_catalogue.py kochi.geojson --out data/overture_place_catalogue.json`. Coverage and business details depend on the source data. [Overture Places](https://docs.overturemaps.org/guides/places/) · [Attribution and licensing](https://docs.overturemaps.org/attribution/#places)

Set `PHOTON_URL` to a self-hosted Photon server to supplement results. Leave it empty for local search only. Saved coordinates remain usable. Older records containing only a legacy provider ID need to be selected again. [Photon](https://github.com/komoot/photon)

The Overture extract includes data from Meta, Microsoft, DAC, Uberall and PinMeTo under the [CDLA Permissive 2.0](../data/licenses/CDLA-Permissive-2.0.txt), AllThePlaces under CC0, and Foursquare under the [Apache License 2.0](../data/licenses/Apache-2.0.txt). The bundled data was clipped, filtered and converted to a lightweight search catalogue. [Foursquare notices](../data/licenses/FOURSQUARE-NOTICE.txt)

Set `VALHALLA_URL` to the base URL of an operator-managed Valhalla service with Kochi OSM coverage. Walk and car route geometry is requested on demand. Motorcycle and branded auto times use the driving proxy. Provider waits and fares are estimates. No vehicle-tracking feed is connected. [Valhalla route API](https://valhalla.github.io/valhalla/api/route/api-reference/)

## Kochi Metro rail

The corporate KMRL open-data page advertised a ZIP on 5 December 2026, but the link returned an annual-report PDF. The legacy KMRL link produced a valid ZIP with 25 stops, 450 trips, INR fare rules and track shapes. Its calendar and feed metadata ended on **31 December 2025**. The importer was verified against that archive. Use a newer operator-verified source for present-day planning. For loaded KMRL data, the publisher name is exposed on transit entries and the Explore page. Explore also shows the current published general service window and links to the operator timetable. [KMRL timetable](https://corporate.kochimetro.org/train-time-table) · [KMRL corporate open-data page](https://corporate.kochimetro.org/open-data) · [Legacy data and terms](https://kochimetro.org/open-data/)

The official WhatsApp ticketing handoff is configured through `KMRL_WHATSAPP_URL` with a default of `https://wa.me/919188957488?text=Hi`. The official KMRL ticketing announcement publishes the local number, and its annual report confirms the QR channel. Both data modes open the WhatsApp bot directly. Send “Hi” and select QR Ticket to complete the purchase in WhatsApp. [KMRL ticketing announcement](https://www.youtube.com/watch?v=OC0LAJbkFrc) · [KMRL annual report](https://s3-ap-south-1.amazonaws.com/kmrldata/wp-content/uploads/2025/12/04091148/14th-Annual-Report-English-Version.pdf#page=14)

## Water Metro

The project includes a static GTFS importer for licensed ferry datasets. No current machine-readable Water Metro feed was loaded. An operator-verified booking URL can be set through `WATER_METRO_BOOKING_URL` on an approved operator domain. [Water Metro timetable](https://watermetro.co.in/boat-schedule) · [Kochi1 ticketing](https://kochimetro.org/contactless-ticketing-digital-payment-guidelines/ticketing-digital-payment-method-for-kochi1-app/)

Explore shows station and terminal locations and the corridors they serve. The planner estimates typical transit travel times and waits behind the scenes. Demo transit estimates use the illustrative network. The operator's public ferry timetable form has no service calendar. [Water Metro timetable](https://watermetro.co.in/boat-schedule)

The demo network includes the 25-station Aluva–Tripunithura rail line and six Water Metro corridors. Rail station names and positions use the operator's network list and legacy GTFS stop coordinates. Ferry corridors use the operator's annual report and Mattancherry inauguration announcement. Terminal coordinates come from Kochi Water Metro's terminal list and OpenStreetMap. All associated demo fares, running times, road geometry and headways are illustrative. [KMRL network](https://corporate.kochimetro.org/) · [KMRL open data](https://kochimetro.org/open-data/) · [Water Metro annual report](https://cdn-dev.watermetro.co.in/KMWL_Bilingual_Annual_Report_2023_24_bb6fbf9dce.pdf#page=77) · [Mattancherry opening](https://www.youtube.com/watch?v=j46a_NWU8qY) · [Water Metro terminal coordinates](https://cdn-dev.watermetro.co.in/RFQ_GSM_Based_4_G_Service_for_KWML_dbf03b09c9.pdf#page=11) · [OpenStreetMap copyright](https://www.openstreetmap.org/copyright)

Route results include every distinct journey found within the configured search limits. The default list surfaces different travel combinations first, and riders can expand the list to compare additional boarding points and transfers. Station selection checks current service eligibility in the configured network, then measures walk and road links to nearby candidates. A pickup or destination beyond the short access radius can still reach a nearby station by Uber or Rapido. Journey totals include boarding waits and transfer buffers, and respect the user's walking and transfer limits.

The dedicated airport feeder is available for trips involving Cochin Airport. It uses KMRL's published ₹80 fare and departure intervals, with an estimated 30-minute ride. Rail connections use the matching Aluva Metro stop in the loaded network. [KMRL airport feeder notice](https://s3-ap-south-1.amazonaws.com/kmrldata/wp-content/uploads/2025/09/16115841/unnamed-10-788x1024.jpg)

## Importing verified transit data

From `backend`, after activating the project environment, run the importer with a source archive and publish the resulting snapshot. Housekeeping includes checking freshness on `/api/providers/status` and restarting the backend after an approved update.

```sh
../.venv/bin/python -m app.transit metro /path/to/verified-metro.zip \
  --publisher 'Kochi Metro Rail Limited' \
  --source 'https://operator.example/metro-gtfs.zip'
```

The same command accepts `water` for GTFS ferry route type 4. `TRANSIT_DATA_DIR` overrides the directory containing `metro.json` and `water.json`. Optional `--fares` accepts a validated JSON array of INR fares that override the feed for matching route and stop IDs.

```json
[{"route_id":"R1","from_stop":"A","to_stop":"B","inr":30}]
```

The importer supports service calendars and exceptions, feed validity, exact scheduled frequency expansions, directional board/alight restrictions, stop-pair minimum and prohibited transfers, route shapes, and unambiguous GTFS v1 origin/destination INR fare rules. Unsupported timing information is left out of scheduled results. Missing fare amounts stay unknown unless a configurable model supplies an estimate. Fares v2, real-time feeds, frequency-only service windows, broad extended route types, and trip-specific transfer logic are outside this import profile. Unsupported scoped transfers are conservatively blocked for the affected stop pair. [GTFS Schedule reference](https://gtfs.org/documentation/schedule/reference/)

## Ride providers and auto estimates

Each Uber and Rapido leg offers a Google Maps road-directions handoff when the browser key is configured. The offline configuration uses OpenStreetMap directions.

- Uber uses the official Uber web handoff by default. Supplying `UBER_CLIENT_ID` enables the documented universal link with pickup and dropoff coordinates. A separate Uber web link is available on those journeys. Uber Auto can be enabled by the operator after confirming coverage. The integration uses no private endpoints or live fare APIs. [Uber developer handoff documentation](https://developer.uber.com/docs/riders/ride-requests/tutorials/deep-links/introduction)
- Rapido Bike and Rapido Auto use Rapido's official Kochi web page and the user enters the route in Rapido. An operator can set an approved Rapido URL. This build uses indicative fares, with pickup availability unconfirmed. [Rapido Kochi](https://www.rapido.bike/Kochi/main-page)

## Bundled map and reference geometry

The bundled basemap covers central Kochi, Edappally, Fort Kochi, Kakkanad, Thrikkakara, Kalamassery, Tripunithura, Edakochi, Vypin, the Aluva corridor and the airport area. Build it with `data/render_osm.py` using OpenStreetMap XML extracts and complete water multipolygons. The derived `frontend/public/kochi-map.json` is available under the Open Database License. [OpenStreetMap copyright and ODbL](https://www.openstreetmap.org/copyright)

The transport overlay uses the KMRL reference rail shape and checked OpenStreetMap ferry geometry. The airport feeder shows the confirmed stops at Aluva Metro and Cochin Airport. Incomplete ferry segments and the feeder alignment are omitted. Demo journey times and fares remain illustrative. [KMRL open data](https://kochimetro.org/open-data/)
