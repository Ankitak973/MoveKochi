# REST API

The backend exposes interactive OpenAPI documentation at `/docs`, with a schema at `/openapi.json`. The public API prefix is `/api`. JSON input uses named latitude and longitude in the configured Kochi region and INR for fares. Timestamps containing an offset are required for scheduled searches.

| Method and path | Purpose |
| --- | --- |
| `GET /health` | Database connectivity, planner mode and accounts configuration |
| `GET /locations/popular` | Curated Kochi landmarks |
| `GET /transport/map` | Verified transport markers and mapped corridors |
| `GET /locations/autocomplete?q=...&session=...` | Bundled OpenStreetMap and Overture catalogues, with optional Photon suggestions |
| `GET /users/commutes` and `PUT /users/commutes` | List and save account-owned journeys and recurrence settings |
| `DELETE /users/commutes/{commute_id}` | Remove an account-owned saved journey |
| `DELETE /journeys/history/{entry_id}` and `DELETE /journeys/history` | Remove one or all entries for the authenticated owner |
| `POST /journeys/history/{entry_id}/complete` | Explicitly mark a history entry completed |
| `GET /locations/map-points?q=...` | Coordinates for named places in the credential-free map picker |
| `GET /locations/details?id=...&session=...` | Resolve selection to coordinates |
| `POST /routes/search` | Generate and rank journeys. A valid bearer session automatically records a successful search to account history. |
| `POST /routes/compare` | Rerank an existing result set and optionally select up to four journeys |
| `GET /journeys/{journey_id}?search_id=...` | Retrieve a result and its segments from an active search |
| `POST /journeys/{journey_id}/select?search_id=...` | Record an idempotent selection |
| `GET /transport/metro/stations` | Rail stations |
| `GET /transport/metro/tickets` | Redirect to the configured Kochi Metro WhatsApp bot |
| `GET /transport/metro/routes`, `GET /transport/metro/schedules` | Route patterns, calendar and scheduled departures |
| `GET /transport/water-metro` | Water patterns and terminals |
| `GET /fares/estimate?mode=auto&meters=2500&seconds=600` | Estimated fare with source and confidence |
| `GET /providers/status` | Configured adapters and dataset status |
| `GET/PUT /users/preferences` | Authenticated default preference and journey constraints |
| `GET/PUT /users/places`, `DELETE /users/places/{label}` | Authenticated saved locations |
| `POST /journeys/save`, `GET /journeys/saved/list` | Authenticated journey endpoints |
| `GET /admin`, `PUT /admin/configuration` | Protected aggregate metrics, configuration and audit |

## Example

```sh
curl http://127.0.0.1:8000/api/routes/search \
  -H 'Content-Type: application/json' \
  -d '{
    "pickup": {"name":"Ernakulam Junction","lat":9.96755,"lng":76.29170,"id":"ernakulam"},
    "destination": {"name":"LuLu Mall","lat":10.02713,"lng":76.30842,"id":"lulu"},
    "time_mode":"estimate",
    "preference":"balanced",
    "max_walk":2400,
    "max_transfers":2,
    "priority":"any"
  }'
```

The planner uses `estimate` for typical service journeys. Transit duration uses the median running time and half the median gap between services seen on an active day within the next week. A wait is calculated when consecutive departures are available. Clock times in this mode are internal calculation offsets. The API also accepts `now`, `depart` and `arrive` for time-specific queries. The latter two require a timezone-qualified `time`.

The response includes a search ID, data mode, warnings, and route cards with ordered segments. Each segment has fare confidence, availability, path coordinates as `[latitude,longitude]`, duration source and a booking URL when one applies. A null fare represents missing pricing. Empty feasible results use HTTP 200 with a warning. Error codes distinguish expired searches (404), user input errors (422), rate limits (429), upstream location failures (502) and temporary capacity or storage failures (503).

The web planner can supply `direct_walk` as `{"meters":688,"seconds":592}` when Google returns a pedestrian route. The backend uses these metrics for the walking card and ranking. The browser attaches the Google route path for display. The values `"outside_limit"` and `"unavailable"` indicate an unsuitable route or a provider failure, respectively.

Journey search also accepts `budget` in INR, `public_only`, `required_modes`, `avoid_modes`, and the `objective` values `walking` or `transfers`. Routes with unknown fare are excluded when a budget is set. Signed-in results can be retrieved and compared only by the same account.

Compare with `{"search_id":"…","preference":"fastest","journey_ids":[]}` to rerank the same results. Save a route with `{"search_id":"…","journey_id":"…"}`. Authenticated account and admin calls take `Authorization: Bearer …`.
