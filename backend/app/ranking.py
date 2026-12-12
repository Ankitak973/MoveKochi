from .schemas import Configuration, Journey

SHORT_WALK_METERS = 1200
SHORT_WALK_SECONDS = 18 * 60
SHORT_RIDE_METERS = 1500


def direct_car(journey: Journey) -> bool:
    return len(journey.segments) == 1 and journey.segments[0].mode == "taxi"


def short_walk(journey: Journey) -> bool:
    return (len(journey.segments) == 1 and journey.segments[0].mode == "walk"
            and journey.meters <= SHORT_WALK_METERS and journey.seconds <= SHORT_WALK_SECONDS)


def short_direct(journey: Journey) -> bool:
    if len(journey.segments) != 1 or journey.involves_transit:
        return False
    if journey.segments[0].mode == "walk":
        return short_walk(journey)
    return journey.meters <= SHORT_RIDE_METERS


def rank(routes: list[Journey], preference: str, priority: str, config: Configuration, *, airport=False, objective=None):
    if not routes:
        return []
    comparable = [j.fare for j in routes if j.fare is not None and j.seconds > 0]
    min_fare = min(comparable, default=0)
    fastest = min((j.seconds for j in routes if j.seconds > 0), default=1)
    direct = min((j.fare for j in routes if len(j.segments) == 1 and j.segments[0].mode not in {"walk", "metro", "bus", "water"}
                  and j.fare is not None), default=None)
    slowest = max(j.seconds for j in routes)
    local = not airport and any(short_direct(route) for route in routes)
    walk_first = local and preference == "balanced"
    car_first = not local and preference == "balanced" and priority != "transit"
    ranked = []
    for route in routes:
        if route.seconds <= 0:
            continue
        score = None
        if route.fare is not None:
            cost = 100 if route.fare == 0 else 100 * min_fare / route.fare
            time = 100 * fastest / route.seconds
            wait = min(15, max(0, (route.wait_seconds - 180) / 60))
            uncertain = min(20, sum(8 for leg in route.segments if leg.availability in {"illustrative", "unconfirmed"}))
            convenience = max(0, 100 - 10 * route.transfers - wait - uncertain)
            distance = route.walk_meters
            walk = next((points for limit, points in ((300, 100), (700, 85), (1000, 65), (1500, 40)) if distance <= limit), 15)
            score = round(sum(w * s / 100 for w, s in zip(config.weights[preference], (cost, time, convenience, walk))), 1)
        savings = round(direct - route.fare) if direct is not None and route.fare is not None and direct > route.fare else None
        time_saved = (slowest - route.seconds) // 60 or None
        duration = (route.seconds + 59) // 60
        if walk_first and short_walk(route):
            explanation = f"Walk directly in about {duration} min with no fare or pickup wait."
        elif car_first and direct_car(route):
            explanation = f"Door-to-door car trip with no transfers. About {duration} min including pickup."
        elif score is None:
            explanation = "A comparable fare is needed for Smart Choice ranking."
        elif route.fare == min_fare and route.seconds == fastest:
            explanation = f"Lowest comparable fare and shortest travel time at {duration} min."
        elif preference == "fastest" and route.seconds == fastest:
            explanation = f"The shortest travel time at {duration} min, including waits and connections."
        elif preference == "comfort":
            explanation = f"About {route.walk_meters} m of walking with {route.transfers} vehicle transfers."
        elif savings is not None:
            explanation = f"Costs about ₹{savings} less than the lowest-priced direct ride and takes about {duration} min."
        else:
            explanation = f"About {duration} min, ₹{route.fare:g} and {route.walk_meters} m of walking."
        ranked.append(route.model_copy(update={"score":score, "savings":savings, "time_saved":time_saved, "explanation":explanation}))

    def key(route):
        preferred = priority == "any" or (priority == "transit" and route.involves_transit) or (
            priority == "direct" and len(route.segments) == 1)
        bike = preference in {"balanced", "comfort"} and any(leg.mode == "bike" for leg in route.segments)
        target = route.walk_meters if objective=="walking" else route.transfers if objective=="transfers" else 0
        fare_order = (route.fare if route.fare is not None else float("inf")) if preference == "cheapest" else 0
        return (target, walk_first and not short_walk(route), car_first and not direct_car(route), route.score is None,
                fare_order, not preferred, bike, -(route.score or 0),
                route.seconds, route.fare or 0, tuple((s.mode,s.provider,s.origin.name,s.destination.name) for s in route.segments))
    return sorted(ranked, key=key)
