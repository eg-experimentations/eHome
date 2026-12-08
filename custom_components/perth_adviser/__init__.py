"""YAML-loaded Home Assistant Container adviser. Optional automatic Advantage Air control."""
import asyncio
import json
import logging
from copy import deepcopy
from datetime import datetime, timedelta
from pathlib import Path
from .adapter import snapshot
from .aircon import Aircon, controls
from .runtime import ACTIVE, account
from .engine import PERTH, evaluate, stamp

_LOG = logging.getLogger(__name__)


async def async_setup(hass, config):
    from homeassistant.helpers.event import async_track_utc_time_change, async_track_state_change_event
    from homeassistant.helpers.storage import Store
    from homeassistant.exceptions import HomeAssistantError

    def read_files():
        directory=Path(hass.config.path("perth_adviser"))
        return [json.loads((directory/file).read_text(encoding="utf-8-sig"))
                for file in ("settings.json","mapping.json")]

    c,mapping=await hass.async_add_executor_job(read_files)
    store=Store(hass,1,"perth_adviser.memory")
    memory=await store.async_load() or {}
    for name, band in memory.get("comfort_bands", {}).items():
        if name in c["rooms"]:
            c["rooms"][name]["band"] = band
    lock=asyncio.Lock()

    def room_controls():
        return {"system": mapping["system"], "unit": mapping.get("climate_unit", "°C"),
                "rooms": {name: {"band": list(room["band"]), "entity": mapping["rooms"][name]["climate"],
                                 "enabled": mapping["rooms"][name].get("enabled")}
                          for name,room in c["rooms"].items()}}

    async def set_band(call):
        name = call.data.get("room")
        lo, hi = (call.data.get(key) for key in ("low","high"))
        if name not in c["rooms"] or not all(type(v) in (int,float) for v in (lo,hi)) or not 5 <= lo < hi <= 40:
            raise HomeAssistantError("Enter an ordered comfort range between 5 and 40 °C")
        entity = mapping["rooms"][name]["climate"]
        if not entity:
            raise HomeAssistantError("Room climate entity is unmapped")
        if call.context.user_id:
            from homeassistant.auth.permissions.const import POLICY_CONTROL
            user = await hass.auth.async_get_user(call.context.user_id)
            if not user or not user.permissions.check_entity(entity,POLICY_CONTROL):
                raise HomeAssistantError("Room control permission required")
        async with lock:
            saved = {**memory.get("comfort_bands",{}), name:[lo,hi]}
            await store.async_save({**memory, "comfort_bands":saved})
            memory["comfort_bands"] = saved
            c["rooms"][name]["band"] = [lo,hi]
            sensor = hass.states.get("sensor.perth_household_advice")
            if sensor:
                hass.states.async_set("sensor.perth_household_advice",sensor.state,
                                      {**sensor.attributes,"room_controls":room_controls()})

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
                await aircon.apply(stop,c,True,memory.setdefault("controller_closed_rooms",{}),now)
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
                    if source:
                        attr=mapping["weather_issued_attribute"]
                        issued=source.attributes.get(attr) if attr else source.last_updated
                except (HomeAssistantError,TimeoutError,KeyError,TypeError):
                    _LOG.warning("Hourly weather unavailable")
            s=snapshot(now,hass.states.get,mapping,c,weather,issued)
            if mapping.get("solar_config_entry") and issued:
                try:
                    response=await asyncio.wait_for(hass.services.async_call(
                        "forecast_solar","get_forecast",{"config_entry":mapping["solar_config_entry"],
                        "resolution":"hourly"},blocking=True,return_response=True),20)
                    source=hass.states.get(mapping["solar_update_entity"])
                    attr=mapping.get("solar_issued_attribute")
                    solar_time=stamp(source.attributes[attr] if attr else source.last_updated)
                    if solar_time<=now and stamp(issued)<=now:
                        power={stamp(k).isoformat():float(v)/1000 for k,v in response["watts"].items()}
                        hours={}
                        for row in weather:
                            k=stamp(row["datetime"]).isoformat()
                            if k in power:
                                out=float(row["temperature"])
                                if mapping.get("weather_unit")=="°F":
                                    out=(out-32)*5/9
                                hours[k]=dict(out=out,pv=power[k])
                        s["forecast"]=dict(issued=min(stamp(issued),solar_time).isoformat(),hours=hours,
                                           issues={"pv":solar_time.isoformat(),"out":stamp(issued).isoformat()})
                except (HomeAssistantError,TimeoutError,KeyError,TypeError,ValueError,AttributeError):
                    _LOG.warning("Hourly solar forecast unavailable")
            s["time"]=datetime.now(PERTH).isoformat()
            working=deepcopy(memory)
            if automatic:
                s["sim_owned"]=s["mode"] in ("heat","cool") and working.get("aircon_owned")==s["mode"]
                if s["mode"] is not None and not s["sim_owned"]:
                    working.pop("aircon_owned",None)
                    if s["mode"]=="off" and (working.get("shadow") or {}).get("mode") in ("heat","cool"):
                        working.pop("shadow",None)
                        working.pop("peak_pacing",None)
                if (s["manual"] or s["timer"] or (memory.get("controls") is not None and
                        s["controls"] is not None and memory["controls"] != s["controls"])):
                    working.pop("aircon_owned",None)
                    s["sim_owned"]=False

            decision_config=c
            if automatic:
                s["runtime_ledger"]=observe_runtime(working,datetime.now(PERTH))
                parked=working.setdefault("controller_closed_rooms",{})
                eligible=aircon.eligible_rooms(parked)
                decision_config=dict(c,rooms={n:r for n,r in c["rooms"].items() if n in eligible})
                if working.get("eligible_rooms")!=sorted(eligible):
                    working.pop("peak_pacing",None)
                working["eligible_rooms"]=sorted(eligible)
            d=await hass.async_add_executor_job(evaluate,s,decision_config,working)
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
            d["telemetry"]={k:s.get(k) for k in mapping["power"] | mapping["diagnostics"]}
            d["room_controls"] = room_controls()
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
                        await aircon.apply(d["action"],c,s["sim_owned"],parked,budget_time)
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
                hass.bus.async_fire("ehome_household_observation", {
                    "at": int(stamp(s["time"]).timestamp()),
                    "power": {key:s.get(key) for key in ("pv","load","grid","battery","soc","ev")},
                    "rooms": zones, "incidents": problems,
                    "tariff": {**rates, **{key:c[key] for key in ("feed","cheap_start","peak_start","peak_end")}}
                })
    watched={mapping[key] for key in ("system","myzone","timer_on","timer_off","override")}
    for room in mapping["rooms"].values():
        watched.update((room["climate"],room["open"]))
    watched.discard(None)

    async def observe_change(event):
        before,after=(event.data.get(k) for k in ("old_state","new_state"))
        if before is None or after is None or before.state in ("unknown","unavailable"):
            return
        if controls(before)==controls(after):
            return
        if automatic and aircon.expected_change(event.data.get("entity_id"),before,after):
            return
        aircon.manual=True
        # A tablet change and reversal between polls must still establish a hold.
        now=event.time_fired.astimezone(PERTH)
        async with lock:
            if automatic and event.data.get("entity_id")==mapping["system"]:
                account(memory,now,after.state,now)
            for name,room in mapping["rooms"].items():
                if event.data.get("entity_id") in (room["climate"],room["open"]) and before.state!=after.state:
                    memory.get("controller_closed_rooms",{}).pop(name,None)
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

