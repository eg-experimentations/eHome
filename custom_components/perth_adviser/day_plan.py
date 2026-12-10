"""Allocate the remaining daily HVAC minutes across occupied Perth hours."""
from datetime import timedelta

from .feedback import group_recovery
from .engine import cycle_fits_schedule, number, occupied, period


def allocate(now, snapshot, config, ledger, demands, zones):
    hour = now.replace(minute=0, second=0, microsecond=0)
    used = ledger["hour_seconds"] / 60
    remaining = max(0, config.get("daily_aircon_hours", 7) * 60 - ledger["seconds"] / 60)
    rooms = config["rooms"]
    forecast = snapshot.get("forecast", {})
    age = snapshot.get("runtime_forecast_age")
    hourly = forecast.get("hours", {}) if age is not None and 0 <= age <= config["forecast_minutes"] else {}
    recovery = max(.1, config["thermal"]["assumed_recovery_c_per_hour"])
    leak = config.get("pacing", {}).get("thermal_leak_per_hour", .09)
    # Need is expressed in whole-system minutes. Multiple zones share the plant.
    needs = []
    weights = []
    for offset in range(24 - now.hour):
        at = hour + timedelta(hours=offset)
        present = [room for name, room in rooms.items() if occupied(
            room, now if offset == 0 else at, snapshot["rooms"].get(name, {}).get("occupied") if offset == 0 else None)]
        weather = hourly.get(at.isoformat(), {})
        outside = number(weather.get("out"))
        load = 0.
        for room in present:
            low, high = room["band"]
            if outside is None:
                load += .35
            else:
                load += leak * max(0, low - outside, outside - high) / recovery
        need = min(60., max(10., 60 * load)) if present else 0.
        # Surplus PV lowers the effective price of the next HVAC kWh.
        pv = max(0, number(weather.get("pv")) or 0)
        surplus = max(0, pv - config["base_kw"][at.hour])
        grid_share = max(0, 1 - surplus / max(.01, config["hvac_kw"]))
        price = config["rates"][period(at, config)] * grid_share
        peak = max(.01, max(config["rates"].values()))
        needs.append(need)
        weights.append(need / (1 + price / peak))
    future = sum(needs[1:])
    # Include minutes already spent this hour so repeated polls cannot replenish the allowance.
    pool = remaining + used
    share = pool * weights[0] / sum(weights) if sum(weights) else 0
    normal = max(share, pool - future)
    urgent = any(max(demands[n]["band"][0] - demands[n]["temp"],
                     demands[n]["temp"] - demands[n]["band"][1]) >=
                 config.get("pacing", {}).get("comfort_priority_c", .9) for n in zones if n in demands)
    if urgent and needs[0]:
        normal += config["min_on"]
    # Keep a startable cycle for later occupancy when today's budget is tight.
    reserve = config["min_on"] if future else 0.
    minutes = max(0., min(remaining - reserve, normal - used)) if needs[0] else 0.
    return dict(protected_minutes=reserve, hourly_allowance_minutes=round(minutes, 3),
                hour_used_minutes=round(used, 3), urgent=urgent,
                forecast_hours=sum(1 for i in range(len(needs)) if
                                   number(hourly.get((hour+timedelta(hours=i)).isoformat(), {}).get("out")) is not None))

def compare_choices(now, snapshot, config, ledger, mode, zones, age, recovery, verified_soc, elapsed, shadow):
    """Compare a run and a pause under the same daily budget through Perth midnight."""
    if age is None or not 0 <= age <= config["forecast_minutes"]:
        return None
    from .engine import driven_temperature, flow, room_call, schedule_boundary, thermostat_duty
    hours = snapshot.get("forecast", {}).get("hours", {})
    temperatures = {n: number(snapshot["rooms"].get(n, {}).get("temp")) for n in config["rooms"]}
    temperatures = {n: v for n, v in temperatures.items() if v is not None}
    rows = []
    provisional=False
    at = now
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
    # Compare a start against waiting one review. Subsequent transitions obey dwell.
    first_end = min(midnight, now + timedelta(minutes=5))
    while at < midnight:
        hour = at.replace(minute=0,second=0,microsecond=0)
        w = hours.get(hour.isoformat(), {})
        out, pv = number(w.get("out")), number(w.get("pv"))
        if out is None:
            return None
        if pv is None or pv<0:
            provisional=True
            pv=0.
        end = min(midnight, hour+timedelta(hours=1), at+timedelta(minutes=15))
        end = schedule_boundary(at,end,config["rooms"])
        if at < first_end < end:
            end = first_end
        present = [n for n in temperatures if occupied(config["rooms"][n],at,
                   snapshot["rooms"][n].get("occupied") if at < first_end else None)]
        rows.append((at,(end-at).total_seconds()/3600,out,pv,present,
                     config["rates"][period(at,config)]))
        at=end
    leak=config.get("pacing",{}).get("thermal_leak_per_hour",.09)
    def project(run, threshold):
        windows=[]
        load=[]
        temps=temperatures.copy()
        left=max(0,config.get("daily_aircon_hours",7)-ledger["seconds"]/3600)
        energy=(verified_soc*config["capacity"]/100 if verified_soc is not None else config["reserve"])
        comfort = cost = 0.
        starts = 0
        risk = {}
        previous=shadow["mode"]
        previous_zones=list(shadow["zones"])
        switched=now-timedelta(minutes=elapsed)
        for at,dt,out,pv,present,rate in rows:
            active=[]
            operating="off"
            if at < first_end:
                if run:
                    active=[n for n in zones if n in present]
                    operating=mode
            else:
                calls=[]
                for n in present:
                    room=config["rooms"][n]
                    drifted=temps[n]+dt*leak*(out-temps[n])
                    call=room_call(temps[n],drifted,room["band"],room["targets"],
                                   previous if n in previous_zones else "off")
                    lo, hi = room["band"]
                    severity = max(lo-drifted, drifted-hi, 0.)
                    if call!="off" and (severity >= threshold or n in previous_zones):
                        calls.append((severity,room["priority"],n,call))
                if calls:
                    operating=max(calls)[3]
                    active=[n for _,_,n,m in calls if m==operating]
            if operating != previous:
                minimum=config["min_off"] if previous=="off" else config["min_on"]
                if at < switched+timedelta(minutes=minimum):
                    operating=previous
                    active=[n for n in previous_zones if n in present]
                elif previous!="off" and operating!="off":
                    active=[]
            if active and previous=="off" and not cycle_fits_schedule(at,active,config):
                active=[]
            required=max(dt,config["min_on"]/60) if previous=="off" else dt
            denied=set(active) if left+1e-8 < required else set()
            if denied:
                active=[]
            if not active:
                operating="off"
            if active:
                end=(at+timedelta(hours=dt)).isoformat()
                if windows and windows[-1]["end"]==at.isoformat() and windows[-1]["zones"]==active and windows[-1]["mode"]==operating:
                    windows[-1]["end"]=end
                else:
                    windows.append(dict(start=at.isoformat(),end=end,zones=list(active),mode=operating,
                                        targets_c={n:config["rooms"][n]["targets"][operating] for n in active}))
                left-=dt
                if previous=="off":
                    starts+=1
            if operating != previous:
                switched=at
            previous_zones=list(active)
            previous=operating
            rate_c = group_recovery(config.get("_feedback", {}), active, operating, recovery)
            duty=thermostat_duty(temps,active,operating,config["rooms"],leak,out,dt,rate_c)
            kw=config["hvac_kw"]*duty
            if active:
                windows[-1]["expected_kwh"]=windows[-1].get("expected_kwh",0.)+kw*dt
            if kw>0:
                load.append(dict(start=at.isoformat(),end=(at+timedelta(hours=dt)).isoformat(),kw=kw))
            energy,imp,exp,_=flow(energy,pv,config["base_kw"][at.hour]+kw,dt,0,config)
            if not provisional:
                cost+=imp*rate-exp*config["feed"]
            for n,temp in temps.items():
                drive=(rate_c if operating=="heat" else -rate_c)/len(active) if n in active else 0.
                next_temp=temp+dt*leak*(out-temp)
                if n in active:
                    next_temp=driven_temperature(next_temp,dt*drive,config["rooms"][n]["targets"][operating])
                temps[n]=next_temp
                if n in present:
                    lo,hi=config["rooms"][n]["band"]
                    gap=max(0,lo-next_temp,next_temp-hi)
                    comfort+=dt*((1. if gap>0 else 0.)+gap+gap**2)
                    if gap and n in denied:
                        entry = risk.setdefault(n, dict(minutes=0., worst_c=0.))
                        entry["minutes"] += dt*60
                        entry["worst_c"] = max(entry["worst_c"], gap)
        if not provisional:
            cost-=energy*config["eta_d"]*config["rates"][period(midnight,config)]
        return dict(spare_minutes=left*60, comfort=comfort, cost=cost, starts=starts, windows=windows,
                    load=load, provisional=provisional, budget_risk=risk)

    def best(run):
        candidates = [project(run, threshold) for threshold in (0., .75, 1.5)]
        return preferred(candidates)
    paused = best(False)
    return (best(True) if zones else paused), paused


def preferred(candidates):
    # Permit five weighted discomfort-minutes of difference across all occupied rooms.
    minimum = min(p["comfort"] for p in candidates)
    close = [p for p in candidates if p["comfort"] <= minimum + 5/60]
    return min(close, key=lambda p: (p["cost"], p["starts"], p["comfort"]))


def choose(t, s, c, demands, desired, age, recovery, soc, elapsed, shadow):
    mode, zones = desired["mode"], desired["zones"]
    actual = s["mode"]
    daily=allocate(t,dict(s,runtime_forecast_age=age),c,s["runtime_ledger"],demands,zones)
    daily["method"]="hourly allocation"
    required=c["min_on"] if actual=="off" else min(5,c["min_on"])
    daily["deferred"]=mode in ("heat","cool") and daily["hourly_allowance_minutes"]<required
    choices=compare_choices(t,s,c,s["runtime_ledger"],mode,zones,age,recovery,soc,elapsed,shadow)
    if choices and mode in ("heat","cool"):
        daily["method"]="forecast comparison"
        run, pause = choices
        daily.update(projected_run_score=round(run["comfort"],3),
                     projected_pause_score=round(pause["comfort"],3))
        daily["deferred"] = preferred([pause, run]) is pause
        # Replanning every five minutes can keep postponing the same occupied demand.
        # Serve an actual excursion when this hour has allowance or the day has a spare cycle.
        if (run["spare_minutes"] >= c["min_on"] or daily["hourly_allowance_minutes"] >= required) and any(
                not demands[n]["band"][0] <= demands[n]["temp"] <= demands[n]["band"][1]
                for n in zones if n in demands):
            daily["deferred"] = False
    elif actual==mode and actual in ("heat","cool") and elapsed<c["session_minutes"]:
        daily["deferred"]=False
    remaining=c.get("daily_aircon_hours",7)*60-s["runtime_ledger"]["seconds"]/60
    if mode in ("heat","cool") and remaining-daily["protected_minutes"]<required:
        daily["deferred"]=True
    if choices:
        chosen=choices[1 if daily["deferred"] else 0]
        daily.update(projected_windows=chosen["windows"],projected_hvac_load=chosen["load"],
                     provisional=chosen["provisional"], budget_risk=chosen["budget_risk"])
        if chosen["provisional"]:
            daily["method"]="provisional comfort forecast"
    return daily
