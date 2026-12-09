"""Read-only shadow observer. This module has no equipment or service interface."""
import logging
from copy import deepcopy

from .engine import evaluate, period, stamp

_LOG = logging.getLogger(__name__)
SENSOR = "sensor.perth_adviser_shadow_trial"
KEY = "perth_adviser_shadow_trial"
LEARNING = ("feedback", "temps", "soc_sample", "late_forecast")


def request(decision):
    a = decision.get("action")
    if not a:
        return None
    return {"mode": a["mode"], "rooms": sorted(a["zones"]), "reference": a.get("reference")}


def compare(s, c, session, incumbent, state):
    """Score one paired poll, with measured outcomes attributed to the household only."""
    at = stamp(s["time"])
    if state.get("last_at") and at <= stamp(state["last_at"]):
        return None
    memory = dict(state.get("learning", {}), **session)
    candidate = evaluate(s, c, memory)
    day = at.date().isoformat()
    days = state.setdefault("days", {})
    summary = days.setdefault(day, dict(polls=0, differing_requests=0, grid_minutes=0.,
                                        net_grid_cost=0., rooms={}))
    previous = state.get("observation")
    dt = (at-stamp(state["last_at"])).total_seconds()/60 if previous else 0
    rooms = {n: max(0, v["band"][0]-v["temp"], v["temp"]-v["band"][1])
             for n,v in candidate["demand"].items()}
    # Count only consecutive same-day readings. A room needs both scheduled endpoints.
    if previous and previous["day"]==day and 0<dt<=7:
        grid = previous["grid"]
        if grid is not None and s.get("grid") is not None:
            price = previous["rate"] if grid>=0 else previous["feed"]
            summary["net_grid_cost"] += grid*price*dt/60
            summary["grid_minutes"] += dt
        for n in rooms.keys() & previous["rooms"].keys():
            r = summary["rooms"].setdefault(n, dict(observed_minutes=0., outside_minutes=0., worst_c=0.))
            gap = previous["rooms"][n]
            r["observed_minutes"] += dt
            r["outside_minutes"] += dt if gap>0 else 0.
            r["worst_c"] = max(r["worst_c"], gap, rooms[n])
    state["observation"] = dict(day=day, grid=s.get("grid"), rooms=rooms, feed=c["feed"],
                                rate=c["rates"][period(at,c)])
    state["learning"] = {k:memory[k] for k in LEARNING if k in memory}
    state["last_at"] = s["time"]
    for old in sorted(days)[:-7]:
        del days[old]
    live, trial = request(incumbent), request(candidate)
    budget = incumbent.get("aircon_budget") or {}
    remaining = budget.get("remaining_minutes")
    if remaining is not None:
        if remaining<=0 and s.get("sim_owned") and not s.get("manual") and not s.get("timer") and (
                memory.get("override_until",0)<=at.timestamp()):
            trial = {"mode":"off","rooms":[],"reference":None}
        elif trial and trial["mode"]!="off" and (remaining<=0 or
                (s["mode"]=="off" and remaining<c["min_on"])):
            trial = None
    summary["polls"] += 1
    summary["differing_requests"] += int(live != trial)
    return dict(evaluated=s["time"], installed_request=live, candidate_request=trial,
                installed_reason=incumbent["reason"], candidate_reason=candidate["reason"],
                installed_status=incumbent.get("aircon_status"), observed_mode=s["mode"],
                reserve_kwh=c["reserve"], budget=incumbent.get("aircon_budget"),
                candidate_charge_kwh=(candidate.get("battery") or {}).get("grid_kwh"),
                installed_charge_kwh=(incumbent.get("battery") or {}).get("grid_kwh"),
                projected_windows=(candidate.get("daily_runtime_plan") or {}).get("projected_windows"),
                budget_risk=(candidate.get("daily_runtime_plan") or {}).get("budget_risk"),
                daily_observations=days)


def submit(hass, snapshot, config, session, incumbent):
    from homeassistant.helpers.storage import Store
    runtime = hass.data.setdefault(KEY, {})
    if runtime.get("busy"):
        return
    runtime["busy"] = True

    async def record():
        try:
            store = runtime.setdefault("store", Store(hass, 1, KEY))
            if "state" not in runtime:
                runtime["state"] = await store.async_load() or {}
            working = deepcopy(runtime["state"])
            report = await hass.async_add_executor_job(compare, snapshot, config, session, incumbent, working)
            if report is not None:
                await store.async_save(working)
                runtime["state"] = working
                hass.states.async_set(SENSOR, "observing", report)
        except Exception:
            _LOG.exception("Shadow comparison failed")
            hass.states.async_set(SENSOR, "comparison error", {"evaluated":snapshot["time"]})
        finally:
            runtime["busy"] = False

    hass.async_create_task(record())
