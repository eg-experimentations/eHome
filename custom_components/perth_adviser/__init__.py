"""YAML-loaded Home Assistant Container adviser. Optional automatic Advantage Air control."""
import asyncio
import json
import logging
from copy import deepcopy
from datetime import datetime, timedelta
from math import isfinite
from pathlib import Path
from .battery_limits import battery_limits
from .adapter import snapshot
from .aircon import Aircon, controls
from .runtime import ACTIVE, account
from .engine import PERTH, evaluate, household_controls_changed, number, schedule_windows, stamp, valid_windows

_LOG = logging.getLogger(__name__)


def critical_peak_schedule(events):
    """Normalize dated retailer events for the household cost archive."""
    result = []
    for event in events:
        start, end = (datetime.fromisoformat(event[key]) for key in ("start", "end"))
        rate = event["rate"]
        if (start.tzinfo is None or end.tzinfo is None or end <= start or
                type(rate) not in (float, int) or not isfinite(rate) or rate < 0):
            raise ValueError("Critical Peak needs dated, offset-aware start/end and a non-negative AUD/kWh rate")
        result.append(dict(start=start.timestamp(), end=end.timestamp(), rate=rate))
    result.sort(key=lambda event: event["start"])
    if any(b["start"] < a["end"] for a, b in zip(result, result[1:])):
        raise ValueError("Critical Peak events overlap")
    return result


async def async_setup(hass, config):
    from homeassistant.helpers.event import async_track_utc_time_change, async_track_state_change_event
    from homeassistant.helpers.storage import Store
    from homeassistant.exceptions import HomeAssistantError

    def read_files():
        directory=Path(hass.config.path("perth_adviser"))
        return [json.loads((directory/file).read_text(encoding="utf-8-sig"))
                for file in ("settings.json","mapping.json")]

    c,mapping=await hass.async_add_executor_job(read_files)
    events = critical_peak_schedule(c.get("critical_peak_events", []))
    store=Store(hass,1,"perth_adviser.memory")
    memory=await store.async_load() or {}
    if memory.get("automation_type") == "Custom":
        memory["automation_type"] = "Default"
        await store.async_save(memory)
    for name, band in memory.get("comfort_bands", {}).items():
        if name in c["rooms"]:
            c["rooms"][name]["band"] = band
    for name, windows in memory.get("room_schedules", {}).items():
        if name in c["rooms"] and valid_windows(windows):
            c["rooms"][name]["windows"] = windows
    lock=asyncio.Lock()

    def room_preferences():
        prefs = memory.get("room_preferences", {})
        selected = [name for name in c["rooms"] if name in prefs.get("selected", c["rooms"])]
        main = prefs.get("main", c.get("main_zone", "Living"))
        return {"selected": selected, "main": main if main in selected else next(iter(selected), None)}

    def room_controls():
        return {"automation_type": memory.get("automation_type", "Default"), "preferences": room_preferences(), "system": mapping["system"], "unit": mapping.get("climate_unit", "°C"),
                "reference_entity": mapping.get("myzone") if mapping.get("myzone_confirmed") else None,
                "rooms": {name: {"reference_option": mapping["rooms"][name].get("myzone_option"),
                                 "band": list(room["band"]), "windows": schedule_windows(room), "entity": mapping["rooms"][name]["climate"],
                                 "enabled": mapping["rooms"][name].get("enabled")}
                          for name,room in c["rooms"].items()}}

    async def require_control(call, name):
        entity = mapping["rooms"][name]["climate"]
        if not entity:
            raise HomeAssistantError("Room climate entity is unmapped")
        if call.context.user_id:
            from homeassistant.auth.permissions.const import POLICY_CONTROL
            user = await hass.auth.async_get_user(call.context.user_id)
            if not user or not user.permissions.check_entity(entity,POLICY_CONTROL):
                raise HomeAssistantError("Room control permission required")

    async def set_automation_type(call):
        mode = call.data.get("mode")
        if mode not in ("Default", "Custom", "Holiday"):
            raise HomeAssistantError("Choose a supported automation type")
        async with lock:
            for name in c["rooms"]:
                await require_control(call, name)
            if call.data.get("previous") != memory.get("automation_type", "Default"):
                raise HomeAssistantError("Automation type changed. Refresh and try again.")
            # Older panels can still send the retired Custom label.
            changes = {"automation_type": "Default" if mode == "Custom" else mode, "peak_pacing": {}}
            await store.async_save({**memory, **changes})
            memory.update(changes)
            sensor = hass.states.get("sensor.perth_household_advice")
            if sensor:
                hass.states.async_set(sensor.entity_id, sensor.state,
                                      {**sensor.attributes, "room_controls": room_controls()})

    async def set_preferences(call):
        selected = call.data.get("selected")
        main = call.data.get("main")
        if (not isinstance(selected, list) or any(not isinstance(n, str) or n not in c["rooms"] for n in selected)
                or len(selected) != len(set(selected)) or (main not in selected if selected else main is not None)):
            raise HomeAssistantError("Choose a main zone from the selected rooms")
        async with lock:
            previous = room_preferences()
            if previous != call.data.get("previous"):
                raise HomeAssistantError("Room selection changed. Reopen the editor and try again.")
            changed = set(selected) ^ set(previous["selected"])
            if previous["main"] != main:
                changed.update(n for n in (main, previous["main"]) if n is not None)
            for name in changed:
                await require_control(call, name)
            prefs = {"selected": [n for n in c["rooms"] if n in selected], "main": main}
            await store.async_save({**memory, "room_preferences": prefs})
            memory["room_preferences"] = prefs
            sensor = hass.states.get("sensor.perth_household_advice")
            if sensor:
                hass.states.async_set("sensor.perth_household_advice", sensor.state,
                                      {**sensor.attributes, "room_controls": room_controls()})

    async def save_room_setting(call, field, store_key, value):
        name = call.data.get("room")
        if name not in c["rooms"]:
            raise HomeAssistantError("Unknown room")
        await require_control(call, name)
        async with lock:
            saved = {**memory.get(store_key,{}), name:value}
            await store.async_save({**memory, store_key:saved})
            memory[store_key] = saved
            c["rooms"][name][field] = value
            sensor = hass.states.get("sensor.perth_household_advice")
            if sensor:
                hass.states.async_set("sensor.perth_household_advice",sensor.state,
                                      {**sensor.attributes,"room_controls":room_controls()})

    async def set_schedule(call):
        windows = call.data.get("windows")
        if not valid_windows(windows):
            raise HomeAssistantError("Enter daily start and end times in minutes")
        await save_room_setting(call, "windows", "room_schedules", windows)

    async def set_band(call):
        lo, hi = (call.data.get(key) for key in ("low","high"))
        if not all(type(v) in (int,float) for v in (lo,hi)) or not 5 <= lo < hi <= 40:
            raise HomeAssistantError("Enter an ordered comfort range between 5 and 40 °C")
        await save_room_setting(call, "band", "comfort_bands", [lo,hi])

    hass.services.async_register("perth_adviser","set_automation_type",set_automation_type)
    hass.services.async_register("perth_adviser","set_room_preferences",set_preferences)
    hass.services.async_register("perth_adviser","set_room_schedule",set_schedule)
    hass.services.async_register("perth_adviser","set_room_band",set_band)
    automatic=c.get("automatic_aircon") is True
    aircon=Aircon(hass,mapping)
    if not automatic or not memory.get("aircon_owned"):
        memory.pop("aircon_owned",None)
        if automatic:
            memory.pop("shadow",None)
            memory.pop("peak_pacing",None)

    limit=float(c.get("daily_aircon_hours",7))*3600
    if not 0 <= limit <= 86400:
        raise ValueError("daily_aircon_hours must be between 0 and 24")
    deadline=None

    def observe_runtime(state, at, earliest=None):
        main=hass.states.get(mapping["system"]) if mapping["system"] else None
        since=main.last_changed if main else None
        if earliest and since:
            since=max(since,earliest)
        return account(state,at,main.state if main else None,since)

    def budget_status(ledger):
        return dict(date=ledger["date"],limit_hours=limit/3600,
                    used_minutes=round(ledger["seconds"]/60,2),
                    remaining_minutes=round(max(0,limit-ledger["seconds"])/60,2))

    def arm(state, now, retry=False):
        nonlocal deadline
        if deadline:
            deadline.cancel()
            deadline=None
        ledger=state.get("aircon_runtime",{})
        if automatic and state.get("aircon_owned") and ledger.get("running"):
            remaining=max(0,limit-ledger["seconds"])
            tomorrow=now.replace(hour=0,minute=0,second=0,microsecond=0)+timedelta(days=1)
            delay=min((tomorrow-now).total_seconds(), 30 if retry else remaining)
            deadline=asyncio.get_running_loop().call_later(
                max(0,delay),lambda: hass.async_create_task(check_deadline()))

    async def check_deadline():
        async with lock:
            now=datetime.now(PERTH)
            ledger=observe_runtime(memory,now)
            if not memory.get("aircon_owned") or not ledger["running"] or ledger["seconds"]<limit:
                arm(memory,now)
                await store.async_save(memory)
                return
            snap=snapshot(now,hass.states.get,mapping,c,[],None)
            main=hass.states.get(mapping["system"])
            if (snap["manual"] or snap["timer"] or aircon.manual or
                    main is None or main.state!=memory["aircon_owned"] or
                    memory.get("override_until",0)>now.timestamp()):
                arm(memory,now,retry=True)
                return
            stop=dict(mode="off",zones=[],reference=None)
            aircon.expected.clear()
            try:
                await aircon.apply(stop,{},True)
            except (HomeAssistantError, TimeoutError, ValueError) as exc:
                _LOG.warning("Daily aircon budget stop unconfirmed: %s",exc)
                arm(memory,datetime.now(PERTH),retry=True)
            else:
                memory.pop("aircon_owned",None)
                memory.pop("peak_pacing",None)
                memory["shadow"]=stop
                memory["switch"]=datetime.now(PERTH).timestamp()
                memory["controls"]=snapshot(datetime.now(PERTH),hass.states.get,mapping,c,[],None)["controls"]
                observe_runtime(memory,datetime.now(PERTH),now)
                arm(memory,datetime.now(PERTH))
                hass.bus.async_fire("perth_aircon_budget_stop",budget_status(ledger))
            finally:
                aircon.expire_expected()
            await store.async_save(memory)

    async def poll(now):
        nonlocal memory
        if lock.locked():
            return
        async with lock:
            aircon.manual=False
            now=now.astimezone(PERTH)
            # Leave the service lock free for the precise stop timer.
            # A weather fetch can otherwise delay a stop at the end of a poll.
            if automatic and memory.get("aircon_owned") and deadline and not deadline.cancelled():
                until=deadline.when()-asyncio.get_running_loop().time()
                if 0<until<90:
                    current=observe_runtime(memory,now)
                    if 0<limit-current["seconds"]<90:
                        return
            key=mapping["weather"]
            weather=[]
            issued=None
            if key:
                try:
                    response=await asyncio.wait_for(hass.services.async_call(
                        "weather","get_forecasts",{"entity_id":key,"type":"hourly"},
                        blocking=True,return_response=True),20)
                    weather=response[key]["forecast"]
                    source=hass.states.get(key)
                    if source and source.state not in ("unknown","unavailable"):
                        attr=mapping["weather_issued_attribute"]
                        issued=source.attributes.get(attr) if attr else source.last_updated
                        # Some hourly feeds start at the next whole hour. Use the live
                        # outdoor reading for the remainder of this hour only.
                        hour = now.replace(minute=0, second=0, microsecond=0)
                        if weather and stamp(weather[0]["datetime"]) == hour + timedelta(hours=1):
                            temp = number(source.attributes.get("temperature"))
                            updated = source.last_updated
                            if (temp is not None and source.state not in ("unknown", "unavailable")
                                    and timedelta(0) <= now - updated <= timedelta(hours=1)):
                                weather = [{"datetime": hour.isoformat(), "temperature": temp}, *weather]
                except (HomeAssistantError,TimeoutError,KeyError,TypeError):
                    _LOG.warning("Hourly weather unavailable")
            s=snapshot(now,hass.states.get,mapping,c,weather,issued)
            forecast=s["forecast"]
            if mapping.get("solar_config_entry"):
                try:
                    response=await asyncio.wait_for(hass.services.async_call(
                        "forecast_solar","get_forecast",{"config_entry":mapping["solar_config_entry"],
                        "resolution":"hourly"},blocking=True,return_response=True),20)
                    source=hass.states.get(mapping["solar_update_entity"])
                    if source is None or source.state in ("unknown","unavailable"):
                        raise ValueError("solar forecast timestamp unavailable")
                    attr=mapping.get("solar_issued_attribute")
                    solar_time=stamp(source.attributes[attr] if attr else source.last_updated)
                    values=response.get("wh_period",response.get("watts",{}))
                    power={stamp(k).isoformat():number(v) for k,v in values.items()}
                    for hour in forecast["hours"].values():
                        hour.pop("pv",None)
                    for at,v in power.items():
                        if v is not None:
                            forecast["hours"].setdefault(at,{})["pv"]=v/1000
                    forecast["issues"]["pv"]=solar_time.isoformat()
                except (HomeAssistantError,TimeoutError,KeyError,TypeError,ValueError,AttributeError):
                    _LOG.warning("Hourly solar forecast unavailable")
            issues=forecast["issues"]
            forecast["issued"]=min(issues.values()) if all(issues.values()) else None
            daylight={}
            for key,hour in forecast["hours"].items():
                at=stamp(key)
                if at.date() not in daylight:
                    from homeassistant.helpers.sun import get_astral_event_date
                    daylight[at.date()]=tuple(get_astral_event_date(hass,event,at.date())
                                              for event in ("sunrise","sunset"))
                sunrise,sunset=daylight[at.date()]
                if sunrise and sunset and (at+timedelta(hours=1)<=sunrise or at>=sunset):
                    hour["dark"]=True
            s["time"]=datetime.now(PERTH).isoformat()
            working=deepcopy(memory)
            if automatic:
                s["sim_owned"]=s["mode"] in ("heat","cool") and working.get("aircon_owned")==s["mode"]
                if s["mode"] is not None and not s["sim_owned"]:
                    working.pop("aircon_owned",None)
                    if s["mode"]=="off" and (working.get("shadow") or {}).get("mode") in ("heat","cool"):
                        working.pop("shadow",None)
                        working.pop("peak_pacing",None)
                if (s["manual"] or s["timer"] or household_controls_changed(
                        memory.get("controls"), s["controls"], s["sim_owned"])):
                    working.pop("aircon_owned",None)
                    s["sim_owned"]=False

            prefs = room_preferences()
            holiday = memory.get("automation_type") == "Holiday"
            eligible = set() if holiday else set(prefs["selected"])
            if automatic:
                s["runtime_ledger"]=observe_runtime(working,datetime.now(PERTH))
                eligible.intersection_update(aircon.eligible_rooms())
                if working.get("eligible_rooms")!=sorted(eligible):
                    working.pop("peak_pacing",None)
                working["eligible_rooms"]=sorted(eligible)
            decision_config = dict(c, main_zone=prefs["main"], rooms={n:r for n,r in c["rooms"].items() if n in eligible})
            entity = mapping.get("reserve_percent_entity")
            limits = battery_limits(c, entity, hass.states.get(entity) if entity else None)
            reserve = limits["reserve_kwh"]
            # With an unreadable mapped floor, model no discharge and withhold battery advice.
            decision_config["reserve"] = c["capacity"] if reserve is None else reserve
            planning_snapshot = dict(s, soc=None) if reserve is None else s
            if working.get("battery_limits") != limits:
                working.pop("peak_pacing", None)
                working.get("feedback", {}).pop("peak", None)
                working["battery_limits"] = limits
            d=await hass.async_add_executor_job(evaluate,planning_snapshot,decision_config,working)
            d["battery_limits"] = limits
            if reserve is None:
                d["battery_reason"] = "battery reserve percentage unavailable"
            if automatic:
                d["eligible_rooms"]=sorted(eligible)
                budget_time=datetime.now(PERTH)
                ledger=observe_runtime(working,budget_time)
                left=limit-ledger["seconds"]
                if left<=0 or (s["mode"]=="off" and left<c["min_on"]*60):
                    stop=dict(mode="off",zones=[],reference=None)
                    if (s["sim_owned"] and left<=0 and not s["manual"] and not s["timer"]
                            and working.get("override_until",0)<=budget_time.timestamp()):
                        d["action"]=stop
                        working["switch"]=budget_time.timestamp()
                    elif d["action"] and d["action"]["mode"] in ACTIVE:
                        d["action"]=None
                        if "switch" in memory:
                            working["switch"]=memory["switch"]
                        else:
                            working.pop("switch",None)
                    if s["mode"]=="off" or d["action"]==stop:
                        working["shadow"]=stop
                        working.pop("peak_pacing",None)
                        d["reason"]="daily aircon budget exhausted" if left<=0 else "daily budget below minimum cycle"
            if holiday and not d["action"] and s["mode"] == "off":
                d["reason"] = "automatic comfort paused for Holiday"
            d["telemetry"]={k:s.get(k) for k in mapping["power"] | mapping["diagnostics"]}
            d["room_controls"] = room_controls()
            forecast = s.get("forecast") or {}
            d["solar_forecast"] = {
                "issued": (forecast.get("issues") or {}).get("pv"),
                "max_age_minutes": c["forecast_minutes"],
                "hours": {at: row["pv"] for at, row in forecast.get("hours", {}).items()
                          if number(row.get("pv")) is not None and row["pv"] >= 0},
            }
            d["telemetry_times"]=s["telemetry_times"]
            d["observed_controls"]=s["controls"]
            d["override_until_epoch"]=working.get("override_until")
            if d["action"]:
                working["last_proposal"]={"time":d["time"],**d["action"]}
            d["last_proposal"]=working.get("last_proposal")
            if automatic:
                d["aircon_status"]="monitoring"
                if d["action"]:
                    try:
                        if s["manual"] or s["timer"] or aircon.manual:
                            raise ValueError("household override active")
                        aircon.expected.clear()
                        await aircon.apply(d["action"],d["demand"],s["sim_owned"])
                        mode=d["action"]["mode"]
                        if mode=="off":
                            working.pop("aircon_owned",None)
                        else:
                            working["aircon_owned"]=mode
                        d["aircon_status"]="confirmed"
                    except (HomeAssistantError,TimeoutError,ValueError) as exc:
                        d["aircon_status"]="unconfirmed"
                        d["aircon_error"]=str(exc) or "service or readback timed out"
                        _LOG.warning("Aircon command unconfirmed: %s",d["aircon_error"])
                        for key in ("shadow","switch","review_at","peak_pacing"):
                            if key in memory:
                                working[key]=deepcopy(memory[key])
                            else:
                                working.pop(key,None)
                        working.pop("peak_pacing",None)
                    finally:
                        aircon.expire_expected()
                    post=snapshot(datetime.now(PERTH),hass.states.get,mapping,c,[],None)
                    working["controls"]=post["controls"]
                now_budget=datetime.now(PERTH)
                ledger=observe_runtime(working,now_budget,budget_time)
                d["aircon_budget"]=budget_status(ledger)
                arm(working,now_budget,retry=d["aircon_status"]=="unconfirmed")
                d["aircon_owned"]=bool(working.get("aircon_owned"))
            else:
                d["aircon_status"]="advisory"
            await store.async_save(working)
            memory=working
            hass.states.async_set("sensor.perth_household_advice",d["reason"],d)
            hass.bus.async_fire("perth_household_decision",d)
            if "ehome_history" in config:
                problems = []
                if d["soc_status"] not in ("verified","awaiting second SOC sample"):
                    problems.append(d["soc_status"])
                if d["aircon_status"] == "unconfirmed":
                    problems.append("Aircon command unconfirmed")
                if s["contact_bad"]:
                    problems.append("Mapped contact open or unavailable")
                zones = {}
                for name, flag in s["zone_observations"].items():
                    if s["running_mode"] == "off" or flag in ("off","closed"):
                        zones[name] = "off"
                    elif flag in ("open","on"):
                        zones[name] = s["running_mode"]
                    else:
                        zones[name] = None
                rates = {band: c["rates"]["flat" if c["plan"]=="A1" else band]
                         for band in ("cheap","peak","off")}
                at = int(stamp(s["time"]).timestamp())
                event_rates = [e for e in events if e["end"] > at and e["start"] <= at + 360]
                hass.bus.async_fire("ehome_household_observation", {
                    "at": at,
                    "power": {key:s.get(key) for key in ("pv","load","grid","battery","soc","ev")},
                    "rooms": zones, "incidents": problems, "airconBudget": d.get("aircon_budget"),
                    "temperatures": {name:room["temp"] for name,room in s["rooms"].items()},
                    "tariff": {"critical_peak_events": event_rates, "plan":c["plan"], **rates, **{key:c[key] for key in ("feed","cheap_start","peak_start","peak_end")}}
                })
    climates = {mapping["system"], *(room["climate"] for room in mapping["rooms"].values())}
    watched={mapping[key] for key in ("system","myzone","timer_on","timer_off","override")}
    for room in mapping["rooms"].values():
        watched.update((room["climate"],room["open"]))
    watched.discard(None)

    async def observe_change(event):
        before,after=(event.data.get(k) for k in ("old_state","new_state"))
        if before is None or after is None or before.state in ("unknown","unavailable"):
            return
        previous, current = controls(before), controls(after)
        if previous == current:
            return
        if automatic and aircon.expected_change(event.data.get("entity_id"),before,after):
            return
        if automatic and memory.get("aircon_owned") and event.data["entity_id"] in climates:
            if previous[0] == current[0] and previous[2:] == current[2:]:
                return
        aircon.manual=True
        # A tablet change and reversal between polls must still establish a hold.
        now=event.time_fired.astimezone(PERTH)
        async with lock:
            if automatic and event.data.get("entity_id")==mapping["system"]:
                account(memory,now,after.state,now)
            memory["override_until"]=max(memory.get("override_until",0),
                                          now.timestamp()+c["override_min"]*60)
            memory.pop("shadow",None)
            memory.pop("aircon_owned",None)
            memory.pop("peak_pacing",None)
            memory.pop("review_at",None)
            memory["switch"]=now.timestamp()
            await store.async_save(memory)

    if watched:
        async_track_state_change_event(hass,list(watched),observe_change)
    async def scheduled_poll(now):
        local=now.astimezone(PERTH)
        if local.minute % 5 == 0 or (local.hour == c["peak_start"]-1 and local.minute >= 55):
            await poll(local)

    async_track_utc_time_change(hass,scheduled_poll,second=0)
    if automatic and memory.get("aircon_owned"):
        await check_deadline()
    await poll(datetime.now(PERTH))
    return True

