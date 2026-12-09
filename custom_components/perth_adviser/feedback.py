"""Learn only from completed observations. State consists of JSON-compatible values."""
from datetime import timedelta
from statistics import median


def bounded(value, low, high):
    return min(high, max(low, value))


def add_sample(state, key, value):
    values = state.setdefault("history", {}).setdefault(key, [])
    values.append(value)
    del values[:-9]


def estimate(state, key):
    values = state.get("history", {}).get(key, [])
    return median(values) if len(values) >= 3 else None


def peak_need(intervals, c):
    required = c["reserve"]
    for hours, net_kw in reversed(intervals):
        if net_kw > 0:
            required += min(net_kw, c["discharge_kw"])*hours/c["eta_d"]
        else:
            required = max(c["reserve"], required-min(-net_kw,c["charge_kw"])*hours*c["eta_c"])
    return required


def observe_peak(t, s, c, state, soc):
    day = state.get("peak")
    if not day or day["date"] != t.date().isoformat():
        return
    start = t.replace(hour=c["peak_start"], minute=0, second=0, microsecond=0)
    end = start.replace(hour=c["peak_end"])
    if t < start or day.get("done"):
        return
    now = min(t,end).timestamp()
    previous = day.get("last")
    if previous and now <= previous[0]:
        return
    if previous:
        hours = (now-previous[0])/3600
        if hours*60 > c.get("feedback_gap_min",16) or previous[1] is None:
            day["exclude"] = "missing peak coverage"
        else:
            day["intervals"].append([hours,s.get("previous_net_kw",previous[1])])
    else:
        if (t-start).total_seconds()>60:
            day["exclude"] = "missing peak start"
        day["start_kwh"] = soc*c["capacity"]/100 if soc is not None else None
        # Allow up to one minute of HA polling jitter at the boundary.
        now = start.timestamp() if t < end else now
    if s.get("contact_bad") or s.get("contact_changed",0)>=start.timestamp() or s.get("manual") or s.get("timer"):
        day["exclude"] = "contact open/unavailable or override"
    pv, load = s.get("pv"), s.get("load")
    net = load-pv if load is not None and pv is not None and min(load,pv)>=0 else None
    day["last"] = [now,net]
    if t < end:
        return
    day["done"] = True
    result = {"date":day["date"],"excluded":day.get("exclude")}
    if not day.get("exclude"):
        need = min(c["capacity"],peak_need(day["intervals"],c))
        error = need-day["raw"]
        add_sample(state,day["group"],error)
        result.update(required_kwh=need,planned_kwh=day["target"],decision_time=day["decision_time"],raw_error_kwh=error,
                      start_kwh=day["start_kwh"],plan_error_kwh=need-day["target"],
                      start_surplus_kwh=None if day["start_kwh"] is None else day["start_kwh"]-need)
    state["last_peak"] = result
    day.pop("intervals",None)


def peak_group(t, forecast, c, state):
    day=state.get("peak",{})
    if t.hour>=c["peak_start"] and day.get("date")==t.date().isoformat():
        return day["group"]
    hours=forecast.get("hours",{})
    peak=t.replace(hour=c["peak_start"],minute=0,second=0,microsecond=0)
    values=[hours.get((peak+timedelta(hours=h)).isoformat(),{}).get("out")
            for h in range(c["peak_end"]-c["peak_start"])]
    if None in values or not values:
        return "peak/unknown"
    mean=sum(values)/len(values)
    return "peak/cold" if mean<18 else "peak/hot" if mean>26 else "peak/mild"


def observe_cycle(t, s, c, state):
    sec=t.timestamp()
    if sec <= state.get("cycle_time",0):
        return
    previous=state.get("activity")
    gap=sec-state.get("cycle_time",sec)
    state["cycle_time"]=sec
    mode=state["activity"]=s.get("running_mode")
    zones=s.get("active_rooms",[])
    cycle=state.get("cycle")
    bad=s.get("contact_bad") or s.get("manual") or s.get("timer")
    if cycle:
        room=cycle["room"]
        temp=s.get("rooms",{}).get(room,{}).get("temp")
        if bad or s.get("contact_changed",0)>=cycle["start"] or gap>60*c.get("feedback_gap_min",16) or temp is None:
            cycle["exclude"]="contact, override or incomplete telemetry"
        if mode==cycle["mode"] and zones!=[room]:
            cycle["exclude"]="active zones changed"
        if mode!=cycle["mode"]:
            minutes=(sec-cycle["start"])/60
            if mode!="off" or not 10<=minutes<=180:
                cycle["exclude"]="incomplete cycle or duration outside training range"
            rate=None
            if not cycle.get("exclude"):
                rate=(temp-cycle["temp"])*60/minutes*(1 if cycle["mode"]=="heat" else -1)
                if not .1<=rate<=8:
                    cycle["exclude"]="atypical or reversed temperature response"
                else:
                    add_sample(state,cycle["key"],rate)
            state["last_cycle"]=dict(room=room,mode=cycle["mode"],minutes=minutes,
                                     preceding_advice=cycle.get("preceding_advice"),
                                     temperature_change_c=None if temp is None else temp-cycle["temp"],
                                     recovery_c_h=rate,excluded=cycle.get("exclude"))
            state.pop("cycle")
    if mode in ("heat","cool") and previous=="off" and len(zones)==1:
        room=zones[0]
        temp=s.get("rooms",{}).get(room,{}).get("temp")
        if temp is not None:
            state["cycle"]=dict(start=sec,temp=temp,room=room,mode=mode,key=f"cycle/{room}/{mode}",
                                exclude="contact or override" if bad else None)
            proposal=state.pop("pending_session",None)
            if (proposal and proposal["mode"]==mode and proposal["rooms"]==zones
                    and 0<=sec-proposal["epoch"]<=60*c.get("feedback_gap_min",16)):
                state["cycle"]["preceding_advice"]=proposal


def validated(values, default):
    """Fit prior observations and require improvement on the latest held-out value."""
    if len(values) < 4:
        return default
    fitted = bounded(median(values[:-1]), default*.5, default*1.5)
    if abs(values[-1]-fitted) >= abs(values[-1]-default):
        return default
    return default + (fitted-default)*min(1., (len(values)-3)/6)


def group_key(zones, mode):
    return mode + "/" + "|".join(sorted(zones))


def group_recovery(state, zones, mode, default):
    values = state.get("group_rates", {}).get(group_key(zones, mode), [])
    return validated(values, default)


def observe_group(t, s, c, state):
    zones = sorted(s.get("active_rooms", []))
    mode = s.get("running_mode")
    sec = t.timestamp()
    if sec <= state.get("group_epoch", 0):
        return
    prev = state.get("group_epoch", sec)
    previous_mode = state.get("group_mode")
    state.update(group_mode=mode, group_epoch=sec)
    trial = state.get("group_trial")
    bad = s.get("contact_bad") or s.get("manual") or s.get("timer")
    if trial:
        temps = [s["rooms"].get(n, {}).get("temp") for n in trial["zones"]]
        duration = (sec-trial["start"])/3600
        if (bad or s.get("contact_changed", 0)>=trial["start"] or None in temps
                or sec-prev>60*c.get("feedback_gap_min",16)
                or (mode != "off" and (zones!=trial["zones"] or mode!=trial["mode"]))):
            state.pop("group_trial")
        elif mode=="off":
            if 1/6<=duration<=3:
                sign = 1 if trial["mode"]=="heat" else -1
                rates = [sign*(end-start)/duration for end,start in zip(temps,trial["temps"])]
                if all(.1<=v<=8 for v in rates):
                    key = group_key(trial["zones"],trial["mode"])
                    values = state.setdefault("group_rates", {}).setdefault(key, [])
                    values.append(sum(rates))
                    del values[:-9]
            state.pop("group_trial")
    elif previous_mode=="off" and mode in ("heat","cool") and len(zones)>1 and not bad:
        temps = [s["rooms"].get(n, {}).get("temp") for n in zones]
        if None not in temps:
            state["group_trial"]=dict(start=sec, mode=mode, zones=zones, temps=temps)


def calibrate_profiles(t, s, c, state):
    """Compare hourly means with the unadjusted prediction captured before that hour."""
    from .engine import number, stamp
    hour = t.replace(minute=0, second=0, microsecond=0)
    hours = s["forecast"]["hours"]
    bucket = state.get("profile_hour", {})
    if bucket and bucket["at"] > hour.isoformat():
        return c["base_kw"], {}
    if bucket and bucket["at"] != hour.isoformat():
        previous_hour = stamp(bucket["at"]).hour
        for field in ("load", "pv"):
            samples = bucket.get(field, {})
            expected = bucket.get("expected") if field=="pv" else c["base_kw"][previous_hour]
            if len(samples)>=10 and expected and expected>=.1:
                ratio = sum(samples.values()) / len(samples) / expected
                add_sample(state, field+"/"+str(previous_hour), ratio)
    if bucket.get("at") != hour.isoformat():
        expected = bucket.get("next_pv") if bucket.get("next_at")==hour.isoformat() else None
        bucket = state["profile_hour"] = dict(at=hour.isoformat(), expected=expected)
    upcoming = (hour+timedelta(hours=1)).isoformat()
    bucket.update(next_at=upcoming, next_pv=hours.get(upcoming, {}).get("pv"))
    for field in ("pv","load"):
        value = number(s.get(field))
        when = s.get("telemetry_times", {}).get(field)
        if value is None or value<0 or not when:
            continue
        observed = stamp(when)
        if not hour<=observed<=t or (t-observed).total_seconds()>300:
            continue
        if field=="load" and (s.get("mode")!="off" or s.get("running_mode")!="off"):
            continue
        bucket.setdefault(field,{})[str(observed.minute//5)] = value
    factors = {key: validated(values, 1.) for key,values in state.get("history",{}).items()
               if key.startswith(("pv/","load/"))}
    for at,row in hours.items():
        if row["pv"] is not None:
            row["pv"] *= factors.get("pv/"+str(stamp(at).hour),1.)
    return [v*factors.get("load/"+str(i),1.) for i,v in enumerate(c["base_kw"])], {
        k:round(v,3) for k,v in factors.items() if v!=1.}
