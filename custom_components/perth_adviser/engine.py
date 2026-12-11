"""Numeric dry-run policy. All energy flows are AC kWh except stored energy."""
from datetime import datetime, timedelta, timezone
from math import floor, isfinite
from . import feedback, pacing
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

try:
    PERTH = ZoneInfo("Australia/Perth")
except ZoneInfoNotFoundError:  # Windows offline harness, modern Perth dates
    PERTH = timezone(timedelta(hours=8), "Australia/Perth")


def stamp(value):
    t = datetime.fromisoformat(value) if isinstance(value, str) else value
    if t.tzinfo is None:
        raise ValueError("Timestamp requires a UTC offset")
    return t.astimezone(PERTH)


def number(v):
    try:
        v = float(v)
        return v if isfinite(v) else None
    except (TypeError, ValueError):
        return None


def household_controls_changed(old, new, owned):
    """During an owned run, master and room temperature targets remain editable."""
    if old is None or new is None or old == new:
        return False
    if not owned or len(old) != 6 or len(new) != 6:
        return True
    old_mode, _, old_fan, old_reference, old_rooms, old_timer = old
    mode, _, fan, reference, rooms, timer = new
    if (old_mode, old_fan, old_reference, old_timer) != (mode, fan, reference, timer):
        return True
    if old_rooms.keys() != rooms.keys():
        return True
    return any(old_rooms[name][0] != room[0] for name, room in rooms.items())


def room_targets(sample, room, hysteresis):
    """Resolve thermostat targets in native increments, then expose them in Celsius."""
    fahrenheit = sample.get("unit") == "°F"
    saved = number(sample.get("setpoint"))
    minimum, maximum = sample.get("minimum"), sample.get("maximum")
    step = sample.get("step")
    targets = {}
    for mode, fallback in (("heat", room["band"][0]+hysteresis), ("cool", room["band"][1]-hysteresis)):
        value = fallback if saved is None else saved
        native = value*9/5+32 if fahrenheit else value
        if step or saved is None:
            tick = step or 1
            origin = minimum if minimum is not None else 0
            index = floor((native-origin)/tick+0.5+1e-9)
            if maximum is not None:
                index = min(index, floor((maximum-origin)/tick+1e-9))
            native = origin+index*tick
        if maximum is not None:
            native = min(native,maximum)
        if minimum is not None:
            native = max(native,minimum)
        targets[mode] = (native-32)*5/9 if fahrenheit else native
    return targets


def room_call(temp, estimate, band, targets, running):
    lo,hi = band
    if (min(temp,estimate)<lo or (running=="heat" and temp<hi)) and min(temp,estimate)<targets["heat"]:
        return "heat"
    if (max(temp,estimate)>hi or (running=="cool" and temp>lo)) and max(temp,estimate)>targets["cool"]:
        return "cool"
    return "off"


def driven_temperature(drifted, drive, target):
    """Limit only the modelled AC contribution; passive drift can cross the target."""
    if drive<0:
        return min(drifted,max(target,drifted+drive))
    return max(drifted,min(target,drifted+drive))


def thermostat_duty(temps, zones, mode, rooms, drift_rate, outside, dt, recovery):
    # The last zone to reach its target determines compressor demand in this interval.
    fraction = 0.
    for name in zones:
        passive = temps[name]+dt*drift_rate*(outside-temps[name])
        target = rooms[name]["targets"][mode]
        gap = target-passive if mode=="heat" else passive-target
        fraction = max(fraction,min(1.,gap*len(zones)/(dt*recovery)))
    return fraction


def period(t, c):
    h = stamp(t).hour
    if c["plan"] == "A1":
        return "flat"
    if c["cheap_start"] <= h < c["peak_start"]:
        return "cheap"
    return "peak" if c["peak_start"] <= h < c["peak_end"] else "off"


def schedule_windows(room):
    if "windows" in room:
        return room["windows"]
    start, end = room["hours"]
    return [[start * 60, end * 60]] if start != end else [[0, 1440]]


def valid_windows(windows):
    return isinstance(windows, list) and all(
        isinstance(pair, list) and len(pair) == 2 and all(type(v) is int for v in pair)
        and 0 <= pair[0] < 1440 and 0 <= pair[1] <= 1440 and pair[0] != pair[1]
        for pair in windows)


def occupied(room, t, presence=None):
    minute = t.hour*60+t.minute
    return presence is not False and any(
        start <= minute < end if start < end else minute >= start or minute < end
        for start,end in schedule_windows(room))


def schedule_boundary(at, end, rooms):
    midnight = at.replace(hour=0,minute=0,second=0,microsecond=0)
    for room in rooms.values():
        for window in schedule_windows(room):
            for minute in window:
                boundary = midnight+timedelta(minutes=minute)
                if at < boundary < end:
                    end = boundary
    return end


def cycle_fits_schedule(at, names, config):
    """At least one requested zone must be scheduled throughout a new run."""
    end = at + timedelta(minutes=config["min_on"])
    rooms = {name:config["rooms"][name] for name in names}
    while at < end:
        if not any(occupied(room, at) for room in rooms.values()):
            return False
        midnight = at.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1)
        at = schedule_boundary(at, min(end, midnight), rooms)
    return True


def flow(e, pv, load, hours, ask, c):
    surplus = max(0, pv-load) * hours
    deficit = max(0, load-pv) * hours
    room = min(c["charge_kw"]*hours, max(0, c["capacity"]-e)/c["eta_c"])
    sun = min(room, surplus)
    grid_charge = min(room-sun, max(0, ask))
    discharge = 0 if grid_charge else min(deficit, c["discharge_kw"]*hours,
                                         max(0, e-c["reserve"])*c["eta_d"])
    return (e+(sun+grid_charge)*c["eta_c"]-discharge/c["eta_d"],
            deficit-discharge+grid_charge, surplus-sun, grid_charge)


def budget(target, projected):
    return max(0, target-projected)


def deadlines(t, c):
    cutoff = stamp(t).replace(hour=c["peak_start"], minute=0, second=0, microsecond=0)
    return cutoff - timedelta(minutes=5), cutoff


def plan(t, e, rows, c, *, late_grid_kwh=0., grid_enabled=True):
    """Rows tile now through peak end. Each holds (start, hours, PV, base, HVAC)."""
    finish, cutoff = deadlines(t, c)
    # Split the physical dispatch as well as the windows at both deadlines.
    split = []
    for start, hours, *power in rows:
        end = start + timedelta(hours=hours)
        for boundary in (finish, cutoff, end):
            if start < boundary <= end:
                split.append((start, (boundary-start).total_seconds()/3600, *power))
                start = boundary
    rows = split
    pre = [r for r in rows if r[0] < cutoff]
    peak = rows[len(pre):]
    target = feedback.peak_need([(dt,base+hvac-pv) for _,dt,pv,base,hvac in peak],c)
    peak_kwh = 0
    unavoidable = 0
    for _, dt, pv, base, hvac in reversed(peak):
        net = base+hvac-pv
        peak_kwh += (base+hvac)*dt
        if net > 0:
            unavoidable += max(0, net-c["discharge_kw"])*dt

    def project(requests):
        stored = e
        charges = []
        for i, (_, dt, pv, base, hvac) in enumerate(pre):
            stored, _, _, grid = flow(stored,pv,base+hvac,dt,requests.get(i,0),c)
            charges.append(grid)
        return stored, charges

    projected, _ = project({})
    requests = {}
    # Latest feasible intervals leave space for PV and avoid cycling early energy.
    economic = c["rates"]["cheap"] < c["rates"]["peak"]*c["eta_c"]*c["eta_d"]
    for i in reversed(range(len(pre))):
        late = pre[i][0] >= finish
        if (not grid_enabled or not economic or period(pre[i][0],c) != "cheap"
                or (late and (t < finish or late_grid_kwh <= 0))):
            continue
        before, _ = project(requests)
        if before >= min(target,c["capacity"])-1e-7:
            break
        lo, hi = 0., c["charge_kw"]*pre[i][1]
        if late:
            hi = min(hi, late_grid_kwh)
        requests[i] = hi
        full, _ = project(requests)
        if full < min(target,c["capacity"])-1e-7:
            if full <= before+1e-7:
                del requests[i]
            elif late:
                late_grid_kwh -= hi
            continue
        for _ in range(18):
            mid = (lo+hi)/2
            requests[i] = mid
            after, _ = project(requests)
            if after < min(target,c["capacity"]):
                lo = mid
            else:
                hi = mid
        requests[i] = hi
        if project(requests)[0] <= before+1e-7:
            del requests[i]
        elif late:
            late_grid_kwh -= requests[i]
    achievable, charges = project(requests)
    windows = [dict(start=r[0].isoformat(), end=(r[0]+timedelta(hours=r[1])).isoformat(),
                    grid_kwh=q) for r,q in zip(pre,charges) if q>1e-7]
    # Compare complete AC cash flows, including foregone export and round-trip losses.
    def bill(schedule):
        stored, total = e, 0.
        for i,(at,dt,pv,base,hvac) in enumerate(rows):
            stored, imp, exp, _ = flow(stored,pv,base+hvac,dt,schedule.get(i,0),c)
            total += imp*c["rates"][period(at,c)]-exp*c["feed"]
        return total
    savings = bill({})-bill(requests)
    if savings <= 1e-7:
        achievable, charges, windows, savings = projected, [], [], 0.
    expected_end=projected
    for _,dt,pv,base,hvac in peak:
        expected_end=flow(expected_end,pv,base+hvac,dt,0,c)[0]
    return dict(expected_peak_end_kwh=expected_end,target_kwh=target, reserve_kwh=c["reserve"], operating_kwh=target-c["reserve"],
                projected_kwh=projected, shortfall_kwh=budget(target,projected),
                achievable_kwh=achievable,residual_kwh=budget(target,achievable),
                peak_load_kwh=peak_kwh, power_limited_peak_import_kwh=unavoidable,
                grid_kwh=sum(charges),stored_from_grid_kwh=sum(charges)*c["eta_c"],
                forecast_saving=savings,windows=windows,planned_finish=finish.isoformat(),
                hard_cutoff=cutoff.isoformat())


def forecast_inputs(t, forecast, limit):
    """Keep provider ages for diagnostics; only usable readings enter a decision."""
    issues=forecast.get("issues",{})
    ages={}
    for field in ("out","pv"):
        issued=issues.get(field,forecast.get("issued"))
        ages[field]=(t-stamp(issued)).total_seconds()/60 if issued else None
    fresh={k:v is not None and 0<=v<=limit for k,v in ages.items()}
    hours={}
    for at,row in forecast.get("hours",{}).items():
        pv=number(row.get("pv")) if fresh["pv"] else None
        hours[at]={"out":number(row.get("out")) if fresh["out"] else None,
                   "pv":0. if row.get("dark") else pv if pv is not None and pv>=0 else None}
    return dict(forecast,hours=hours),ages


def forecast_rows(t, s, c, session_kw, session_end):
    data = s.get("forecast", {})
    issued = data.get("issues",{}).get("out",data.get("issued"))
    age = (t-stamp(issued)).total_seconds()/60 if issued else None
    if age is None or not 0 <= age <= c["forecast_minutes"]:
        return age, []
    end = t.replace(hour=c["peak_end"],minute=0,second=0,microsecond=0)
    if end <= t:
        return age, []
    profile=s.get("projected_hvac_load")
    spans=[(stamp(w["start"]),stamp(w["end"]),w["kw"]) for w in profile] if profile is not None else []
    observed_base=number(s.get("load"))
    if observed_base is not None:
        activity=s.get("running_mode")
        if activity is None:
            activity=s.get("mode")
        observed_base=max(0.,observed_base-(c["hvac_kw"] if activity in ("cool","heat") else 0.))
    observed_until=t+timedelta(minutes=5)
    rows = []
    at = t
    while at < end:
        hour = at.replace(minute=0,second=0,microsecond=0)
        f = data.get("hours",{}).get(hour.isoformat())
        if not f or any(number(f.get(k)) is None for k in ("out","pv")) or f["pv"] < 0:
            return age, []
        nxt = min(end,hour+timedelta(hours=1),at+timedelta(minutes=15))
        if at < session_end < nxt:
            nxt = session_end
        nxt = schedule_boundary(at,nxt,c["rooms"])
        occupied_rooms = [r for r in c["rooms"].values() if occupied(r,at)]
        stress = max((max(r["band"][0]-f["out"], f["out"]-r["band"][1],0)
                      for r in occupied_rooms),default=0)
        hvac = session_kw if at < session_end else c["hvac_kw"]*min(1,stress/14)
        if profile is not None:
            hvac=0.
            for start,stop,kw in spans:
                if stop<=at:
                    continue
                if start>=nxt:
                    break
                if start>at:
                    nxt=start
                else:
                    nxt=min(nxt,stop)
                    hvac=kw
                break
        pv = f["pv"]
        if at == t and s.get("pv") is not None:
            pv = (pv+s["pv"])/2
        correction = c.get("_peak_kw",0.) if at.hour>=c["peak_start"] else 0.
        base=max(0.,c["base_kw"][at.hour]+correction)
        if observed_base is not None and at<observed_until:
            nxt=min(nxt,observed_until)
            base=observed_base
        rows.append((at,(nxt-at).total_seconds()/3600,pv,base,hvac))
        at = nxt
    return age,rows


def check_soc(t, s, c, memory):
    soc = number(s.get("soc"))
    if soc is None or not 0 <= soc <= 100:
        return None, "SOC unavailable or invalid"
    raw_time = s.get("telemetry_times", {}).get("soc", t)
    at = stamp(raw_time)
    last = memory.get("soc_sample")
    if at > t or (last and at < stamp(last["time"])):
        return None, "SOC timestamp out of order"
    if last:
        elapsed = (at-stamp(last["time"])).total_seconds()/3600
        delta = (soc-last["soc"])*c["capacity"]/100
        if elapsed == 0:
            if soc != last["soc"]:
                return None, "SOC changed at the same sample timestamp"
            return soc, last["status"]
        rate = c["discharge_kw"]/c["eta_d"] if delta < 0 else c["charge_kw"]*c["eta_c"]
        tolerance = c.get("soc_tolerance_pp", 0.2)*c["capacity"]/100
        if abs(delta) > elapsed*rate + tolerance + 1e-9:
            return None, "SOC change exceeds physical power limit"
    status = "verified" if last else "awaiting second SOC sample"
    memory["soc_sample"] = dict(time=at.isoformat(), soc=soc, status=status)
    return soc, status


def revised_grid_budget(t, s, c, memory, energy, current, session_kw, session_end):
    finish, cutoff = deadlines(t, c)
    if period(t,c) != "cheap" or not s["forecast"].get("issued"):
        return 0.
    forecast = s["forecast"]
    baseline = memory.get("late_forecast")
    same_day = baseline and baseline["day"] == t.date().isoformat()
    if t < finish:
        if t <= finish-timedelta(minutes=5) or not same_day:
            memory["late_forecast"] = dict(day=t.date().isoformat(), data=forecast)
        return 0.
    if t >= cutoff or not same_day:
        return 0.
    # Isolate only newly issued provider fields. Keep live PV, SOC, elapsed
    # time and proposed HVAC session identical in the counterfactual.
    old = baseline["data"]
    if not old.get("issued") or (t-stamp(old["issued"])).total_seconds() > 60*c["forecast_minutes"]:
        return 0.
    revised = set()
    for field in ("pv", "out"):
        issued = stamp(forecast.get("issues", {}).get(field, forecast["issued"]))
        previous = stamp(old.get("issues", {}).get(field, old["issued"]))
        if previous < issued <= t and issued >= finish-timedelta(minutes=5):
            revised.add(field)
    if not revised:
        return 0.
    hours = {}
    for hour, values in forecast["hours"].items():
        if hour in old["hours"]:
            hours[hour] = {k:old["hours"][hour][k] if k in revised else v for k,v in values.items()}
    prior = dict(s, forecast=dict(issued=forecast["issued"], hours=hours))
    _, rows = forecast_rows(t, prior, c, session_kw, session_end)
    if not rows:
        return 0.
    before = plan(t, energy, rows, c, grid_enabled=False)
    def recoverable(b):
        return budget(min(c["capacity"], b["target_kwh"]), b["projected_kwh"])
    increase = recoverable(current)-recoverable(before)
    if increase < c.get("late_revision_min_kwh", .05):
        return 0.
    return increase/c["eta_c"]


def evaluate(s, c, memory):
    t = stamp(s["time"])
    sec = t.timestamp()
    usable,forecast_ages=forecast_inputs(t,s.get("forecast",{}),c["forecast_minutes"])
    s=dict(s,forecast=usable)
    learning = memory.setdefault("feedback",{}) if c.get("feedback_enabled",True) else {}
    soc, soc_status = check_soc(t,s,c,memory)
    base, factors = feedback.calibrate_profiles(t,s,c,learning)
    c = dict(c, base_kw=base, _feedback=learning)
    feedback.observe_group(t,s,c,learning)
    feedback.observe_cycle(t,s,c,learning)
    feedback.observe_peak(t,s,c,learning,soc if soc_status=="verified" else None)
    group = feedback.peak_group(t,s.get("forecast",{}),c,learning)
    bias = feedback.bounded(feedback.estimate(learning,group) or 0.,
                            -c.get("feedback_max_kwh",1.5),c.get("feedback_max_kwh",1.5))
    c = dict(c,_peak_kw=bias*c["eta_d"]/(c["peak_end"]-c["peak_start"]))
    controls = s.get("controls")
    observed = s.get("mode")
    old = memory.get("controls")
    changed = household_controls_changed(old, controls, s.get("sim_owned"))
    if controls is not None:
        memory["controls"] = controls
    # A newly asserted helper or timer can cancel this decision once.
    signals = [bool(s.get("manual")), bool(s.get("timer"))]
    previous = memory.get("manual_signals", [False, False])
    manual_command = any(active and not prior for active, prior in zip(signals, previous))
    memory["manual_signals"] = signals
    actual = observed if observed in ("off","heat","cool") else None
    shadow = memory.get("shadow",{"mode":"off","zones":[],"reference":None})
    if changed:
        shadow = {"mode":actual or "off","zones":[],"reference":None}
        memory["shadow"] = shadow
        memory["switch"] = sec
    elapsed = (sec-memory.get("switch",sec-3600))/60
    if "switch" not in memory and s.get("observed_since"):
        elapsed = (sec-stamp(s["observed_since"]).timestamp())/60
    thermal = c["thermal"]
    recovery = thermal["assumed_recovery_c_per_hour"]
    if thermal["session_kwh"] and thermal["recovery_c"]:
        recovery = thermal["recovery_c"]*c["hvac_kw"]/thermal["session_kwh"]
    retention = thermal["retention_hours"] or thermal["assumed_retention_hours"]
    demands = {}
    ranked = []
    age, outlook = forecast_rows(t,s,c,0,t)
    c["rooms"] = {name:dict(r, targets=room_targets(s["rooms"].get(name,{}),r,c["hysteresis"]))
                  for name,r in c["rooms"].items()}
    scheduled = [n for n,r in c["rooms"].items() if occupied(r,t)]
    present = [n for n in scheduled if s["rooms"].get(n,{}).get("occupied") is not False]
    for name,r in c["rooms"].items():
        v = s.get("rooms",{}).get(name,{})
        temp = number(v.get("temp"))
        if temp is None or not occupied(r,t,v.get("occupied")):
            continue
        prev = memory.setdefault("temps",{}).get(name)
        trend = 0
        if prev:
            minutes = (sec-prev[0])/60
            if 0 < minutes <= 60:
                trend = max(-3,min(3,(temp-prev[1])*60/minutes))
            elif minutes == 0:
                trend = prev[2]
        memory["temps"][name] = [sec,temp,trend]
        lo,hi = r["band"]
        targets = r["targets"]
        estimate = temp+trend*c["trend_minutes"]/60
        running = shadow["mode"] if name in shadow["zones"] else "off"
        mode = room_call(temp,estimate,r["band"],targets,running)
        if mode=="off" and outlook and period(t,c)=="cheap" and 0 < c["peak_start"]-t.hour-t.minute/60 <= retention:
            peak_at = t.replace(hour=c["peak_start"],minute=0,second=0,microsecond=0)
            hot = s["forecast"]["hours"][peak_at.isoformat()]["out"]
            if hot > hi+3 and temp > max(hi-c["hysteresis"],targets["cool"]):
                mode="cool"
            elif hot < lo-3 and temp < min(lo+c["hysteresis"],targets["heat"]):
                mode="heat"
        demands[name] = dict(temp=temp,trend_c_h=trend,mode=mode,band=[lo,hi],cool_target=targets["cool"],
                             heat_target=targets["heat"],user_cooling_target=number(v.get("setpoint")))
        if mode != "off":
            ranked.append((r["priority"],name,mode))
    ranked.sort(reverse=True)
    mode = ranked[0][2] if ranked else "off"
    zones = [n for _,n,m in ranked if m==mode]
    ref = None
    if zones and s.get("myzone_capable"):
        main = c.get("main_zone")
        ref = main if main in zones else zones[0]
    short_schedule = shadow["mode"] == "off" and bool(zones) and not cycle_fits_schedule(t,zones,c)
    if short_schedule:
        mode, zones, ref = "off", [], None
    desired = dict(mode=mode,zones=zones,reference=ref)
    conflict = len({m for _,_,m in ranked})>1
    review_due = sec >= memory.get("review_at", float("inf"))
    action = None
    if not c["rooms"]:
        idle_reason = "no eligible rooms"
    elif not scheduled:
        idle_reason = "outside scheduled hours"
    elif not present:
        idle_reason = "no occupied rooms"
    elif len(demands)<len(present):
        idle_reason = "temperature unavailable"
    elif any(not v["band"][0]<=v["temp"]<=v["band"][1] for v in demands.values()):
        idle_reason = "room setpoint limits further conditioning"
    else:
        idle_reason = "within comfort band"
    reason = "scheduled time below minimum cycle" if short_schedule else idle_reason
    locked = (manual_command or changed
              or actual is None or (actual!="off" and not s.get("sim_owned")))
    thermostat_request = desired
    pace=None
    if period(t,c)=="peak" and c.get("pacing",{}).get("enabled",True) and not locked:
        slot=t.replace(minute=t.minute//15*15,second=0,microsecond=0)
        clock=memory.setdefault("peak_pacing",{})
        valid=soc_status=="verified" and bool(outlook)
        if valid and clock.get("date")!=str(t.date()):
            end=t.replace(hour=c["peak_end"],minute=0,second=0,microsecond=0)
            clock.update(date=str(t.date()),energy=soc*c["capacity"]/100,hours=(end-t).total_seconds()/3600)
        cached_call_valid = all(n in demands and demands[n]["mode"]==shadow["mode"] for n in shadow["zones"])
        if valid and clock.get("slot")==slot.isoformat() and cached_call_valid and (not ranked or
                clock.get("decision",{}).get("reason")!="no occupied demand"):
            desired=shadow
            pace=clock["decision"]
        elif valid:
            # Evaluate the actual first partial quarter when recovering from a missed tick.
            _,horizon=forecast_rows(t,s,c,0,slot+timedelta(minutes=15))
            learned=feedback.estimate(learning,f"cycle/{zones[0]}/{mode}") if len(zones)==1 else None
            rate=feedback.bounded(learned,.5*recovery,1.5*recovery) if learned else feedback.group_recovery(learning,zones,mode,recovery)
            pace=(pacing.choose(t,s,c,demands,desired,soc,rate,clock,horizon,flow,occupied)
                  if desired["mode"]!="off" else dict(run=False,reason="no occupied demand"))
            if not pace["run"]:
                desired=dict(mode="off",zones=[],reference=None)
            clock.update(slot=slot.isoformat(),decision=pace)
        else:
            clock.pop("slot",None)
            pace=dict(run=None,reason="comfort fallback: SOC or forecast unavailable")
        mode,zones=desired["mode"],desired["zones"]
    elif locked:
        memory.pop("peak_pacing",None)
    daily=None
    if "runtime_ledger" in s and not locked:
        from .day_plan import choose
        daily=choose(t,s,c,demands,thermostat_request,age,recovery,soc if soc_status=="verified" else None,elapsed,shadow)
        if "projected_windows" in daily:
            pace = None  # The full-day comparison includes peak prices and battery flows.
            desired = thermostat_request
            mode,zones = desired["mode"], desired["zones"]
        if daily["deferred"]:
            desired=dict(mode="off",zones=[],reference=None)
            mode,zones="off",[]
    if locked:
        if actual in ("cool", "heat") and not s.get("sim_owned"):
            reason = "monitoring AC session outside controller ownership"
        else:
            reason = "system unavailable" if actual is None else "manual command registered"
    elif mode != shadow["mode"] and elapsed < (c["min_off"] if shadow["mode"]=="off" else c["min_on"]):
        reason = "minimum equipment interval"
    else:
        if mode != "off" and shadow["mode"] not in ("off",mode):
            desired = dict(mode="off",zones=[],reference=None)
        if desired != shadow:
            action = desired
            reason = (idle_reason if not ranked
                      else "occupied room priority" if conflict else "temperature, trend and occupied band")
            if desired["mode"] != shadow["mode"]:
                memory["switch"] = sec
            memory["shadow"] = desired
        elif mode!="off":
            reason = "existing proposal covers demand"
    run = memory.get("shadow",shadow)["mode"] != "off" and not locked
    duration = c["session_minutes"]
    if run and zones:
        learned_rate = (feedback.estimate(learning,f"cycle/{zones[0]}/{mode}") if len(zones)==1
                        else feedback.group_recovery(learning,zones,mode,recovery))
        if learned_rate is not None:
            recovery = feedback.bounded(learned_rate,.5*recovery,1.5*recovery)
        v = demands[zones[0]]
        lo, hi = v["band"]
        gap = max(v["heat_target"]-v["temp"],0) if mode=="heat" else max(v["temp"]-v["cool_target"],0)
        duration = max(c["min_on"], min(duration,60*gap/recovery))
        if period(t,c)=="off" and t.hour<c["cheap_start"] and (s.get("pv") or 0)<c["hvac_kw"]:
            duration = min(duration,max(c["min_on"],20))
        if review_due or "review_at" not in memory:
            memory["review_at"] = sec+60*duration
        duration = max(0,(memory["review_at"]-sec)/60)
    if not run:
        memory.pop("review_at",None)
    if run and pace and pace["run"] is not None:
        duration=(slot+timedelta(minutes=15)-t).total_seconds()/60
    if ranked and pace and pace["run"] is not None and reason!="minimum equipment interval":
        reason=pace["reason"]
    if daily and daily["deferred"] and reason!="minimum equipment interval":
        reason="daily comfort and electricity plan prefers a pause"
    if action:
        learning.pop("pending_session",None)
        if action["mode"] in ("heat","cool"):
            learning["pending_session"]=dict(epoch=sec,mode=action["mode"],rooms=action["zones"],
                                              reassess_minutes=duration)
    if daily and "projected_hvac_load" in daily:
        # Keep detailed power intervals internal; the published windows carry energy totals.
        s=dict(s,projected_hvac_load=daily.pop("projected_hvac_load"))
    manual_session=locked and actual in ("heat","cool")
    session_end=t+timedelta(minutes=c["session_minutes"] if manual_session else duration if run else 0)
    age,rows = forecast_rows(t,s,c,c["hvac_kw"],session_end)
    battery = None
    if rows and soc is not None:
        energy = soc*c["capacity"]/100
        verified = soc_status == "verified"
        battery = plan(t,energy,rows,c,grid_enabled=verified)
        extra = revised_grid_budget(t,s,c,memory,energy,battery,c["hvac_kw"],
                                    session_end)
        if verified and extra > 0:
            battery = plan(t,energy,rows,c,late_grid_kwh=extra)
        battery["estimated_peak_ac_kwh"]=sum(dt*hvac for at,dt,_,_,hvac in rows if at.hour>=c["peak_start"])
        battery["ac_load_source"]=("projected AC windows" if "projected_hvac_load" in s else
                                   "manual session estimate" if manual_session else "thermal estimate")
        battery["late_forecast_exception"] = bool(extra and battery["windows"])
        if period(t,c)=="cheap" and verified:
            raw_rows = forecast_rows(t,s,dict(c,_peak_kw=0.),c["hvac_kw"],
                                     session_end)[1]
            raw = feedback.peak_need([(dt,base+hvac-pv) for at,dt,pv,base,hvac in raw_rows
                                      if at.hour>=c["peak_start"]],c)
            learning["peak"] = dict(date=t.date().isoformat(),decision_time=t.isoformat(),group=group,intervals=[],
                                    raw=min(raw,c["capacity"]),target=min(battery["target_kwh"],c["capacity"]))
    if battery is not None:
        battery_reason = "remaining peak budget" if t.hour>=c["peak_start"] else "projection to peak start"
    elif soc is None:
        battery_reason = soc_status
    elif t.hour>=c["peak_end"]:
        battery_reason = "evening window complete"
    else:
        at=t.replace(minute=0,second=0,microsecond=0)
        end=at.replace(hour=c["peak_end"])
        coverage=[]
        while at<end:
            coverage.append(usable["hours"].get(at.isoformat(),{}))
            at+=timedelta(hours=1)
        battery_reason=("hourly weather stale, incomplete or unavailable"
                        if any(row.get("out") is None for row in coverage)
                        else "daylight solar forecast stale, incomplete or unavailable")
    combined_age=max(forecast_ages.values()) if None not in forecast_ages.values() else None
    return dict(time=t.isoformat(),demand=demands,period=period(t,c),forecast_age_min=combined_age,
                weather_forecast_age_min=forecast_ages["out"],solar_forecast_age_min=forecast_ages["pv"],
                conflict=conflict,action=action,reason=reason,battery=battery,battery_reason=battery_reason,
                feedback=dict(enabled=c.get("feedback_enabled",True),peak_group=group,
                              profile_factors=factors,peak_adjustment_kwh=bias,recovery_c_h=recovery if run else None,
                              counts={k:len(v) for k,v in learning.get("history",{}).items()},
                              last_peak=learning.get("last_peak"),last_cycle=learning.get("last_cycle")),
                daily_runtime_plan=daily,peak_pacing=pace,soc_status=soc_status, reassess_minutes=duration if run else None,
                pv_error_kw=(s["pv"]-s["forecast"]["hours"][t.replace(minute=0,second=0,microsecond=0).isoformat()]["pv"]
                             if rows and s.get("pv") is not None else None))
