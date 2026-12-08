import asyncio
import unittest
from datetime import date, datetime
from unittest.mock import AsyncMock

from custom_components.ehome_history.cache import ReportCache
from custom_components.ehome_history.report import PERTH


class ReportCacheTests(unittest.IsolatedAsyncioTestCase):
    async def test_residents_share_one_query_and_midnight_upload_refreshes_both_dates(self):
        first, second, other = (date(2026,12,n) for n in (7,8,9))
        load = AsyncMock(side_effect=lambda day: {"day": day.isoformat()})
        cache = ReportCache(load)
        responses = await asyncio.gather(*(cache.read(first) for _ in range(5)))
        self.assertEqual(load.await_count,1)
        self.assertTrue(all(r == responses[0] for r in responses))
        await cache.read(second)
        await cache.read(other)
        await cache.invalidate([datetime(2026,12,8,0,3,tzinfo=PERTH).timestamp()])
        for day in (first,second,other):
            await cache.read(day)
        self.assertEqual(load.await_count,5)

    async def test_failed_refresh_preserves_timestamp_and_recovery(self):
        day = date(2026,12,8)
        load = AsyncMock(side_effect=[{"samples":[1]}, OSError(), {"samples":[1,2]}])
        cache = ReportCache(load)
        original = await cache.read(day)
        t = datetime(2026,12,8,12,tzinfo=PERTH).timestamp()
        await cache.invalidate([t])
        stale = await cache.read(day)
        self.assertEqual(stale,{**original,"stale":True})
        self.assertEqual(await cache.read(day),stale)
        await cache.invalidate([t])
        refreshed = await cache.read(day)
        self.assertFalse(refreshed["stale"])
        self.assertEqual(refreshed["samples"],[1,2])

    async def test_empty_cache_outage_does_not_invent_data(self):
        cache = ReportCache(AsyncMock(side_effect=OSError()))
        with self.assertRaises(OSError):
            await cache.read(date(2026,12,8))
