"""Optional authenticated household archive. Firestore writes never block HVAC commands."""
import asyncio
from contextlib import closing
from datetime import date, datetime, time, timedelta
import json
import logging
import sqlite3

from .cache import ReportCache
from .report import PERTH, day_report

_LOG = logging.getLogger(__name__)


async def async_setup(hass, config):
    from aiohttp import web
    from google.cloud import firestore
    from google.cloud.firestore_v1.base_query import FieldFilter
    from homeassistant.components.http import HomeAssistantView
    from homeassistant.helpers.event import async_track_time_interval

    cfg = config["ehome_history"]
    project = cfg["project"]
    household = cfg["household"]
    if not isinstance(household, str) or not household or "/" in household:
        raise ValueError("Expected one household document ID")
    path = hass.config.path(".storage", "ehome-history.sqlite")
    lock = asyncio.Lock()
    client = None

    def collection():
        nonlocal client
        if client is None:
            client = firestore.Client(project=project)
        return client.collection("households").document(household).collection("observations")

    def connect():
        return sqlite3.connect(path, timeout=10)

    def initialize():
        with closing(connect()) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS pending (id TEXT PRIMARY KEY, body TEXT NOT NULL)")
    await hass.async_add_executor_job(initialize)

    def enqueue(record):
        with closing(connect()) as db, db:
            db.execute("INSERT OR REPLACE INTO pending VALUES (?,?)",
                       (str(record["at"]), json.dumps(record,allow_nan=False)))

    def flush():
        with closing(connect()) as db, db:
            rows = db.execute("SELECT id,body FROM pending ORDER BY id LIMIT 400").fetchall()
        if not rows:
            return
        observations = collection()
        batch = client.batch()
        for key, body in rows:
            batch.set(observations.document(key),json.loads(body))
        batch.commit(timeout=15)
        with closing(connect()) as db, db:
            db.executemany("DELETE FROM pending WHERE id=? AND body=?", rows)
        return [int(key) for key, _ in rows]

    async def sync(_):
        if lock.locked():
            return
        async with lock:
            try:
                uploaded = await hass.async_add_executor_job(flush)
                if uploaded:
                    await reports.invalidate(uploaded)
            except Exception:
                _LOG.exception("Shared history upload deferred")

    async def observe(event):
        await hass.async_add_executor_job(enqueue, dict(event.data))
        await sync(None)

    def read_day(day):
        start = int(datetime.combine(day,time.min,PERTH).timestamp())
        # Include neighbouring samples to account for the midnight interval.
        query = collection().where(filter=FieldFilter("at",">=",start-360)).where(
            filter=FieldFilter("at","<=",start+86400+360))
        return day_report(day.isoformat(),[doc.to_dict() for doc in query.stream(timeout=15)])

    reports = ReportCache(lambda day: hass.async_add_executor_job(read_day, day))

    class History(HomeAssistantView):
        url = "/api/ehome/history/{day}"
        name = "api:ehome:history"
        requires_auth = True

        async def get(self, request, day):
            try:
                parsed = date.fromisoformat(day)
            except ValueError:
                return web.json_response({"message":"Invalid history date"},status=400)
            try:
                report = await reports.read(parsed)
            except Exception:
                _LOG.exception("Shared history unavailable")
                return web.json_response({"message":"Shared history unavailable"},status=503)
            return web.json_response(report,headers={"Cache-Control":"no-store"})

    hass.http.register_view(History())
    hass.bus.async_listen("ehome_household_observation",observe)
    async_track_time_interval(hass,sync,timedelta(minutes=1))
    return True
