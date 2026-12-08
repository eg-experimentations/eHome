"""Perth daily cost totals for cumulative reports, using the daily log calculation."""
from collections import defaultdict
from datetime import datetime, timedelta
from .report import PERTH, day_report


def cost_rows(first, last, samples):
    by_day = defaultdict(list)
    for sample in samples:
        # Each day uses the same six-minute midnight margin as the daily log.
        at = sample["at"]
        dates = {datetime.fromtimestamp(at + offset, PERTH).date() for offset in (-360, 0, 360)}
        for day in dates:
            if first <= day <= last:
                by_day[day].append(sample)
    day = first
    while day <= last:
        key = day.isoformat()
        cost = day_report(key, by_day[day])["cost"]
        yield key, cost["netCost"], cost["coveredMinutes"]
        day += timedelta(days=1)
