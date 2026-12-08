"""Build a daily report from stored observations, with explicit coverage."""
from datetime import datetime, timedelta, timezone

PERTH = timezone(timedelta(hours=8))


def day_report(day, samples):
    samples = sorted(samples, key=lambda row: row["at"])
    start = datetime.fromisoformat(day).replace(tzinfo=PERTH).timestamp()
    end = start + 86400
    cost = credit = seconds = 0
    for previous, current in zip(samples, samples[1:]):
        a, b = previous["at"], current["at"]
        if b - a > 360 or previous["power"].get("grid") is None:
            continue
        duration = max(0, min(end,b) - max(start,a))
        if not duration:
            continue
        # Split at tariff boundaries even when a poll arrives several seconds late.
        rates = previous["tariff"]
        boundaries = [(start, rates["off"]), (start + rates["cheap_start"]*3600, rates["cheap"]),
                      (start + rates["peak_start"]*3600, rates["peak"]), (start + rates["peak_end"]*3600, rates["off"])]
        grid = previous["power"]["grid"]
        for index, (left, rate) in enumerate(boundaries):
            right = boundaries[index+1][0] if index+1 < len(boundaries) else end
            hours = max(0, min(b,right) - max(a,left))/3600
            cost += max(0,grid)*rate*hours
            credit += max(0,-grid)*rates["feed"]*hours
        seconds += duration
    today = [s for s in samples if start <= s["at"] < end]
    return dict(day=day, samples=today, incidents=[
        {"at":s["at"],"reason":reason} for s in today for reason in s["incidents"]
    ], cost=dict(importCost=cost,exportCredit=credit,netCost=cost-credit,coveredMinutes=seconds/60))
