"""Optional authenticated household archive. Firestore writes never block HVAC commands."""
import asyncio
from contextlib import closing
from datetime import date, datetime, time, timedelta
import json
import logging
import sqlite3
from threading import Lock
from .cumulative import daily_rows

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
    totals_lock = Lock()
    scope = json.dumps([project, household])

    def collection():
        nonlocal client
        if client is None:
            client = firestore.Client(project=project)
        return client.collection("households").document(household).collection("observations")

    def connect():
        return sqlite3.connect(path, timeout=10)

    def initialize():
        with closing(connect()) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS daily_metrics "
                       "(scope TEXT, day TEXT, cost REAL, minutes REAL, temperatures TEXT, PRIMARY KEY(scope,day))")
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
        affected = {(scope, datetime.fromtimestamp(int(key)+delta,PERTH).date().isoformat())
                    for key,_ in rows for delta in (-360,0,360)}
        with totals_lock, closing(connect()) as db, db:
            db.executemany("DELETE FROM daily_metrics WHERE scope=? AND day=?", affected)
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

    def cumulative_days(last, year_only=False):
        last = min(last,datetime.now(PERTH).date())
        observations = collection()
        with totals_lock, closing(connect()) as db:
            earliest = next(observations.order_by("at").limit(1).stream(timeout=15), None)
            if earliest is None:
                return []
            first = datetime.fromtimestamp(earliest.get("at"),PERTH).date()
            if year_only:
                first = max(first, date(last.year, 1, 1))
            cached = {row[0] for row in db.execute(
                "SELECT day FROM daily_metrics WHERE scope=? AND day BETWEEN ? AND ?",
                (scope,first.isoformat(),last.isoformat()))}
            day = first
            while day <= last:
                if day.isoformat() in cached:
                    day += timedelta(days=1)
                    continue
                end = day
                while (end < last and (end-day).days < 13
                       and (end+timedelta(days=1)).isoformat() not in cached):
                    end += timedelta(days=1)
                a = int(datetime.combine(day,time.min,PERTH).timestamp())
                b = int(datetime.combine(end,time.min,PERTH).timestamp())+86400
                query = observations.where(filter=FieldFilter("at",">=",a-360)).where(
                    filter=FieldFilter("at","<=",b+360)).select(["at","power.grid","tariff","temperatures"])
                samples = ({**doc.to_dict(),"incidents":[]} for doc in query.stream(timeout=30))
                with db:
                    db.executemany("INSERT OR REPLACE INTO daily_metrics VALUES (?,?,?,?,?)",
                                   ((scope,d,c,m,json.dumps(t)) for d,c,m,t in daily_rows(day,end,samples)))
                day = end + timedelta(days=1)
            return [dict(day=d,actual=c,covered=m,temperatures=json.loads(t)) for d,c,m,t in db.execute(
                "SELECT day,cost,minutes,temperatures FROM daily_metrics WHERE scope=? AND day BETWEEN ? AND ? ORDER BY day",
                (scope,first.isoformat(),last.isoformat()))]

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
                if request is not None and request.query.get("trends") == "1":
                    rows = [] if parsed.year > datetime.now(PERTH).year else await hass.async_add_executor_job(
                        cumulative_days, date(parsed.year,12,31), True)
                    return web.json_response({"days":rows}, headers={"Cache-Control":"no-store"})
                report = await reports.read(parsed)
            except Exception:
                _LOG.exception("Shared history unavailable")
                return web.json_response({"message":"Shared history unavailable"},status=503)
            if request is not None and request.query.get("totals")=="1":
                try:
                    days = await hass.async_add_executor_job(cumulative_days,parsed)
                    report = {**report,"costDays":days}
                except Exception:
                    _LOG.exception("Cumulative cost report unavailable")
            return web.json_response(report,headers={"Cache-Control":"no-store"})

    hass.http.register_view(History())
    hass.bus.async_listen("ehome_household_observation",observe)
    async_track_time_interval(hass,sync,timedelta(minutes=1))
    return True
