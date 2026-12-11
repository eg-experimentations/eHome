"""Build a daily report from stored observations, with explicit coverage."""
from datetime import datetime, timedelta, timezone

PERTH = timezone(timedelta(hours=8))


def day_report(day, samples):
    samples = sorted(samples, key=lambda row: row["at"])
    start = datetime.fromisoformat(day).replace(tzinfo=PERTH).timestamp()
    end = start + 86400
    cost = credit = seconds = 0
    periods, intervals, room_sums = {}, [], {}
    for previous, current in zip(samples, samples[1:]):
        a, b = previous["at"], current["at"]
        if b - a > 360:
            continue
        duration = max(0, min(end,b) - max(start,a))
        if not duration:
            continue
        for name, value in previous.get("temperatures", {}).items():
            if isinstance(value, (float, int)):
                total = room_sums.setdefault(name, [0, 0])
                total[0] += value * duration
                total[1] += duration
        if previous["power"].get("grid") is None:
            continue
        # Split at tariff boundaries even when a poll arrives several seconds late.
        rates = previous["tariff"]
        boundaries = [(start, rates["off"]), (start + rates["cheap_start"]*3600, rates["cheap"]),
                      (start + rates["peak_start"]*3600, rates["peak"]), (start + rates["peak_end"]*3600, rates["off"])]
        grid = previous["power"]["grid"]
        events = rates.get("critical_peak_events", [])
        edges = {max(a,start), min(b,end)}
        edges.update(t for t,_ in boundaries if max(a,start) < t < min(b,end))
        for event in events:
            edges.update(t for t in (event["start"],event["end"]) if max(a,start) < t < min(b,end))
        edges = sorted(edges)
        for left, right in zip(edges, edges[1:]):
            hours = (right-left)/3600
            index = max(i for i,(t,_) in enumerate(boundaries) if t <= left)
            rate = boundaries[index][1]
            band = ("Off-peak", "Super off-peak", "Peak", "Off-peak")[index]
            if rates.get("plan") == "A1" or rates["cheap"] == rates["peak"] == rates["off"]:
                band = "Flat"
            window = (boundaries[2][0], boundaries[3][0]) if band == "Peak" else None
            for event in events:
                if event["start"] <= left < event["end"]:
                    band, rate = "Critical Peak", event["rate"]
                    window = (max(start, event["start"]), min(end, event["end"]))
                    break
            period = periods.setdefault(band, {"cost": 0, "kwh": 0})
            if window:
                minutes = [(t-start)/60 for t in window]
                windows = period.setdefault("windows", [])
                if minutes not in windows:
                    windows.append(minutes)
            imported = max(0,grid)*hours
            period["kwh"] += imported
            period["cost"] += imported*rate
            cost += imported*rate
            credit += max(0,-grid)*rates["feed"]*hours
            intervals.append(dict(start=(max(a,left)-start)/60, end=(min(b,right)-start)/60,
                                  grid=grid, band=band, rate=rate, feed=rates["feed"],
                                  delta=(max(0,grid)*rate-max(0,-grid)*rates["feed"])*hours,
                                  running=cost-credit))
        seconds += duration
    today = [s for s in samples if start <= s["at"] < end]
    return dict(day=day, samples=today, incidents=[
        {"at":s["at"],"reason":reason} for s in today for reason in s["incidents"]
    ], periods=periods, intervals=intervals, temperatures={
        name: dict(mean=total/sec, minutes=sec/60) for name,(total,sec) in room_sums.items()
    }, cost=dict(importCost=cost,exportCredit=credit,netCost=cost-credit,coveredMinutes=seconds/60))
