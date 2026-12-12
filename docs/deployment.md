# Deployment

## Backend and PostgreSQL

Create a Python web service with the repository root as its working directory. Use Python 3.13. For Render, configure:

| Field | Value |
| --- | --- |
| Build command | `pip install -r backend/requirements.txt` |
| Pre-deploy command | `cd backend && alembic upgrade head` |
| Start command | `cd backend && uvicorn app.main:app --host 0.0.0.0 --port "$PORT"` |
| Health check | `/api/health` |

If your Render service does not offer a pre-deploy step, apply migrations from one authorised release job before starting the new service. Set `DATABASE_URL` to PostgreSQL using an application database role that owns the MoveKochi tables. The PostgreSQL migration enables row-level security on those tables so browser Data API clients have no access through Supabase default grants. For Supabase, choose the direct string where networking allows it or the session pooler for IPv4, with TLS as configured by the host. Supply the approved data snapshots as deployment files or mount them on a volume and set `TRANSIT_DATA_DIR`. Run a single backend worker for consistent search-cache lookups. [Render FastAPI deployment](https://render.com/docs/deploy-fastapi) · [Supabase PostgreSQL connectivity](https://supabase.com/docs/guides/database/connecting-to-postgres)

Set `FRONTEND_ORIGINS` to the authorised frontend origins. For trusted proxy deployments, configure the platform and Uvicorn so request quotas use the intended client address. Set a long random `MOVEKOCHI_ADMIN_TOKEN`, use the Supabase admin allowlist, or leave both unset so admin endpoints stay closed. Environment booking links are defaults. Once saved, the audited dashboard configuration takes precedence. Configure service health and traffic monitoring on the host.

## Frontend

Create a Vercel Next.js project with `frontend` as its root and Node.js 22. Set `MOVEKOCHI_API_ORIGIN` to the FastAPI HTTPS origin, without a trailing slash. Next.js proxies relative client requests to the backend. Set optional public Supabase credentials at build time. Host the basemap assets with the frontend. Browser geolocation requires HTTPS or localhost. [Next.js rewrites](https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites) · [Vercel Next.js setup](https://vercel.com/docs/frameworks/full-stack/nextjs)

## Credentials and settings

| Variable | Where used |
| --- | --- |
| `MOVEKOCHI_MODE` | Backend, use `demo`, `live`, or `auto` |
| `VALHALLA_URL` | Optional backend URL for a self-hosted Valhalla routing service |
| `PHOTON_URL` | Optional backend URL for a self-hosted Photon geocoder |
| `DATABASE_URL` | Backend, PostgreSQL connection |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Backend, Supabase user verification |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Frontend, optional Supabase account forms |
| `NEXT_PUBLIC_ENABLE_MOBILE_AUTH` | Frontend, defaults to false so Mobile is a placeholder |
| `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`, `NEXT_PUBLIC_GOOGLE_MAP_ID` | Frontend, Google Maps and Places browser key and optional map ID |
| `SUPABASE_ADMIN_USER_IDS`, `MOVEKOCHI_ADMIN_TOKEN` | Backend, admin authorisation |
| `KMRL_WHATSAPP_URL`, `WATER_METRO_BOOKING_URL`, `RAPIDO_INTEGRATION_URL`, `UBER_CLIENT_ID` | Backend, optional provider handoff overrides and Uber client ID |
| `ROUTING_MAX_DEPTH`, `ROUTING_MAX_DETOUR`, `ROUTING_TIMEOUT_SECONDS` | Backend, bounded candidate generation |
| `SUPABASE_SERVICE_ROLE_KEY`, `UBER_CLIENT_SECRET` | Reserved placeholders. The current integrations require neither |

## Accounts and journey history

Use the same Supabase project URL and publishable or anonymous key in the frontend and backend variables above. Enable email and password authentication, set the site URL, and allow the confirmation redirect `https://<your-site>/?view=profile`. For local confirmation testing, allow `http://localhost:3000/?view=profile`. Configure email delivery and, for mobile sign-in, enable the Phone provider and connect a supported SMS provider. Keep SMS credentials in Supabase. [Email authentication](https://supabase.com/docs/guides/auth/passwords) · [Phone authentication](https://supabase.com/docs/guides/auth/phone-login) · [Email delivery](https://supabase.com/docs/guides/auth/auth-smtp)

Successful searches while signed in automatically appear in that account’s 30 most recent journeys. Google endpoints are stored as place IDs. Guest history stays in browser storage.

Migration `0003` adds `commutes`, an account-owned table for saved trips and recurrence settings. PostgreSQL row-level security stays enabled on the table. The FastAPI backend uses the authenticated account ID for reads and writes. The browser stores guest commutes and chat transcripts locally. Calendar reminders are delivered by the user’s calendar after importing the recurring event.

With a new database, run `alembic upgrade head` from `backend` before issuing route or account requests. With local default SQLite, the development server initializes its own database. Use a separate fresh database file if testing Alembic with SQLite.

## Smoke checks

Open `/api/health` and `/api/providers/status`, confirm the intended mode, and exercise a journey inside verified service hours. Check map rendering, fare confidence, transit publisher attribution, the external ticket action, and the mobile view. Test a fresh sign-up and sign-out if accounts are configured. Review the search success rate in `/admin`.
