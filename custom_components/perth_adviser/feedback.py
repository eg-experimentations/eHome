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
