# MoveKochi

**One City. Every Way to Move.**

MoveKochi compares door-to-door journeys between locations in the Kochi service area. The planner uses Kochi Metro, Water Metro, Rapido and Uber, with walking directions between trip legs. Results show approximate total time, fares and the steps for each journey. Trips are available to guests, with optional Supabase accounts for syncing saved places, recent journeys and preferences.

Balanced results recommend a practical direct walk for very short trips and show nearby ride alternatives alongside it. Short street trips skip transit detours when a direct walk or ride is practical. Longer trips and airport journeys keep direct Uber cars and the available transit alternatives. Airport car estimates include a 10-minute pickup allowance. Airport alternatives include Metro connections by car or the dedicated KMRL feeder between Aluva Metro and Cochin Airport.

## Screenshots

| Journey planner | Airport to Fort Kochi | Short walk in Edappally |
| --- | --- | --- |
| <img src="docs/screenshots/planner-home.png" width="210" alt="MoveKochi mobile journey planner with the Kochi map and trip inputs"> | <img src="docs/screenshots/airport-fort-kochi-feeder.png" width="210" alt="Mobile itinerary from Cochin International Airport to Fort Kochi via feeder, Metro, and Water Metro"> | <img src="docs/screenshots/edappally-short-walk.png" width="210" alt="Mobile route results recommending a short walk in Edappally"> |

[Explore the mobile screenshot walkthrough](docs/screenshots.md) for route comparisons, journey details, and the planner's main features.

## Project origin

MoveKochi is an independently developed journey planner for Kochi, based on a concept by Ankitak973. The project uses third-party libraries, maps, and datasets under their respective terms.

## Copyright

Copyright © 2026 Ankitak973. All rights reserved for the original MoveKochi code and assets.

## Start locally

Use Node.js 22 and Python 3.13. Install once from the project directory.

```sh
python3.13 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
npm --prefix frontend ci
```

The frontend install copies the MapLibre worker into the app's static assets.

Start the API in one terminal from the project directory.

```sh
cd backend
../.venv/bin/uvicorn app.main:app --reload --port 8000
```

Start the frontend in a second terminal from the project directory.

```sh
cd frontend
npm run dev
```

Open [the journey planner](http://localhost:3000), [FastAPI OpenAPI docs](http://127.0.0.1:8000/docs), or [the administration dashboard](http://localhost:3000/admin). The default starts in **Demo mode** with an automatically created local SQLite database. To see scheduled transit regardless of the current hour, choose **Try a sample**, change departure to **Depart at**, choose **10:00 IST**, and select **Find Best Routes**.

Set `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY` in `frontend/.env.local` to use Google Maps and Google Places. Search for a place by name or try “hostels in Kakkanad” or “coffee shops near Fort Kochi”. Tap a Google place label, a search pin, or use **Pick on map** to select another point. Choose **Use as pickup** or **Use as destination** to update the route.

## Data and integration modes

| Capability | Demo mode | Live configuration |
| --- | --- | --- |
| Location search | Google Places with a configured browser key, with bundled OpenStreetMap and Overture as fallback | Same search with optional self-hosted Photon for fallback results |
| Maps and street routes | Google Maps with a configured browser key and illustrative street routes | Same basemap with street paths from self-hosted Valhalla |
| Metro and Water Metro | Illustrative journey times and fares | Typical durations and waits derived from verified static GTFS, with published or estimated fares where supplied |
| Uber and Rapido | Illustrative estimates and generic provider links | Modelled estimates, optional Uber coordinate handoff and the Rapido official site |
| Tickets | Official KMRL WhatsApp bot | Official KMRL WhatsApp bot and configurable Water Metro ticket channel |
| Accounts | Optional cloud accounts, local storage for guests | Supabase Auth with PostgreSQL-backed profile data |

Backend configuration comes from the project-root `.env` and shell environment. Put `MOVEKOCHI_API_ORIGIN` and optional Supabase settings in `frontend/.env.local`. Enable Maps JavaScript API and Places API (New) for the Google browser key. With the key unset, MoveKochi uses its bundled map and search. Set `VALHALLA_URL` for network-based road and walking directions. Import verified current GTFS for scheduled transit routing.

Set `MOVEKOCHI_MODE=demo` for a forced demo or `MOVEKOCHI_MODE=live` with a Valhalla endpoint for network routing. The default `auto` enables live mode when a Valhalla endpoint is configured. Live mode leaves a transit mode out until a usable schedule feed is imported.

In **Profile**, riders can create an account with email and password. Mobile is a placeholder by default. Successful signed-in searches appear automatically in **Journey history**. [Account deployment settings](docs/deployment.md#accounts-and-journey-history)

**Commutes** saves named journeys with transport preferences and weekday, daily or custom schedules. Opening a commute requests current route alternatives for the picked departure or arrival. **Add to calendar** exports an iCalendar event, including the optional reminder, for import into a calendar app. Use **Save this place** from a map marker to label the location Home, Work, College or another name.


## Verify

With both servers running in demo mode and the Google browser key unset, use the following commands from the project directory.

```sh
(cd backend && MOVEKOCHI_MODE=demo ../.venv/bin/python -m pytest -q)
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix frontend run typecheck
(cd frontend && npx playwright install chromium && npm test)
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use an installed Chromium or Chrome. Set `MOVEKOCHI_TEST_URL` to test a different local origin. Browser tests cover autocomplete and keyboard selection, swaps and coordinate validation, route calculation and reranking, comparison, map changes, details, provider links, loading and errors, GPS, saved places and the mobile layout.

With the Google Maps browser key set on the frontend, run the same suite in Google Maps mode to check the live map and its address and keyboard regressions.

```sh
(cd frontend && MOVEKOCHI_TEST_GOOGLE_MAPS=1 npm test)
```

## Project map

| Location | Responsibility |
| --- | --- |
| `frontend/app`, `frontend/components`, `frontend/lib` | Planner, maps, comparison, journey timeline, account views, and the operations dashboard |
| `backend/app/main.py`, `schemas.py` | REST endpoints, input validation, quota limits, access checks and diagnostics |
| `backend/app/routing.py`, `ranking.py` | Schedule-aware journey generation and the four recommendation modes |
| `backend/app/transit.py`, `providers.py` | Static transit ingestion, street directions, fare models and provider handoffs |
| `backend/app/storage.py`, `backend/migrations` | SQLAlchemy persistence and Alembic migrations |
| `data` | Demo timetable and landmark data, plus basemap build tooling |

Read the [system design](docs/architecture.md), [API reference](docs/api.md), [source and integration notes](docs/integrations.md) and [deployment guide](docs/deployment.md).
