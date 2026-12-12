# System design

The Next.js web client uses same-origin `/api` requests. A rewrite forwards those calls to FastAPI. The backend validates coordinates and user preferences with Pydantic. It resolves walking and driving distance through the selected street adapter, consults the loaded transit network, generates candidate paths, and scores a bounded set of alternatives. SQLAlchemy stores aggregate search and selection events, authorised profile data, operator configuration, and the configuration audit log. PostgreSQL is the hosted database. SQLite is the local demo default.

## Routing

- The planner indexes stations and terminals by active services and valid boarding and alighting directions. It checks the walk or road distance to nearby candidates before keeping access and exit links. Transfers can use walking, Uber or Rapido.
- The time-dependent search keeps labels for different mode sequences, arrival times, fares, and walking distances. It traverses forward for **Leave now** and **Depart at**, and backward for **Arrive by**. All service times are interpreted in Asia/Kolkata.
- Transit edges carry departure and arrival times, service calendars and exceptions, pickup and drop-off rules, distances, fares, and source information. Transfer checks apply stop-pair restrictions, minimum transfer times, station closures, configured operating windows, and walking and vehicle-transfer limits.
- The search includes direct rides when practical and deduplicates station sequences. The result cap of 12 preserves the best tested option in each preference mode, plus lowest fare, shortest duration, and least walking. A bounded search explores promising candidates under proximity, depth, detour, walking and latency limits.
- Segment duration excludes waiting and connection buffers. Those intervals contribute separately to total duration. Mixed-mode fares add each leg's cost. A missing fare makes the total unknown and the journey ineligible for Smart Choice.

The live street adapter uses OpenStreetMap routes from Valhalla. In-vehicle times for direct auto, bike and taxi share a driving-time proxy. Provider pickup times are modelled. No vehicle-tracking or traffic-aware on-demand pricing feed is connected.

## Smart Choice

Balanced uses 35% cost, 35% time, 20% convenience and 10% walking. Cheapest uses 65%, 15%, 10%, 10%. Fastest uses 15%, 65%, 10%, 10%. Comfort uses 15%, 15%, 40%, 30%.

The minimum comparable fare and minimum feasible journey time anchor the cost and time scores. A free walk has a cost score of 100. When it sets the minimum fare to zero, paid options receive zero cost points under the ratio formula. Convenience deducts points for vehicle changes, long waits and uncertainty. Walking uses the five distance bands from 300 m through more than 1.5 km. Users can also set walking and transfer caps and prefer public transport or direct journeys.

## Persistence and scope

Account ownership is based on the Supabase-verified user ID. Users remain guests without an account. Guest settings, saved places and recent searches stay in browser storage. The app persists selected coordinates. Legacy provider-only identifiers require reselection. Exact guest pickup and destination coordinates remain on the guest device and in the short-lived route cache. Scheduled data and its source metadata live in deployable, versioned snapshots. Imported source files are explicitly managed by the operator.

Search IDs are random, short-lived lookup keys for route comparison and journey details. The route cache has a 30-minute TTL and a 300-search limit. It is process-local, as are API request counters and rate limits. Run one backend worker for consistent lookup. Scaling to multiple workers requires a shared short-lived store and edge rate limiting that respect the provider's data terms. Public search metrics include catalogue names only when those IDs are supplied. Account data and externally sourced journey results are kept distinct.

Administrators authenticate with a dedicated bearer token or an allowlisted Supabase user ID. The server validates booking hosts and requires weights to total 100. Configuration and audit entries are written in the same database transaction.
