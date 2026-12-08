"""A small per-household cache for the dated reports served by Home Assistant."""
import asyncio
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime

from .report import PERTH


@dataclass
class Entry:
    report: dict
    checked_at: int
    expires: float
    stale: bool = False

    def response(self):
        return {**self.report, "checkedAt": self.checked_at, "stale": self.stale}


class ReportCache:
    def __init__(self, load):
        self.load = load
        self.entries = OrderedDict()
        self.lock = asyncio.Lock()

    async def read(self, day):
        # Serialize refresh and invalidation so a read that started before a
        # completed write cannot repopulate the cache after its invalidation.
        async with self.lock:
            entry = self.entries.get(day)
            if entry is not None:
                self.entries.move_to_end(day)
                if time.monotonic() < entry.expires:
                    return entry.response()
            try:
                report = await self.load(day)
            except Exception:
                if entry is None:
                    raise
                entry.stale = True
                entry.expires = time.monotonic() + 15
            else:
                entry = Entry(report, int(time.time()), time.monotonic() + 300)
                self.entries[day] = entry
                if len(self.entries) > 8:
                    self.entries.popitem(last=False)
            return entry.response()

    async def invalidate(self, times):
        # Day queries include six minutes either side for midnight costs.
        days = {datetime.fromtimestamp(t + delta, PERTH).date()
                for t in times for delta in (-360, 0, 360)}
        async with self.lock:
            for day in days:
                if day in self.entries:
                    self.entries[day].expires = 0
