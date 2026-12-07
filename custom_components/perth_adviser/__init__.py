"""YAML-loaded Home Assistant Container adviser. Only the weather read action is used."""
import asyncio
import json
import logging
from copy import deepcopy
from datetime import datetime, timedelta
from pathlib import Path
from .adapter import snapshot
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
    lock=asyncio.Lock()

    async def poll(now):
        nonlocal memory
        if lock.locked():
            return
        async with lock:
            now=now.astimezone(PERTH)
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
            d=await hass.async_add_executor_job(evaluate,s,c,working)
            d["telemetry"]={k:s.get(k) for k in mapping["power"] | mapping["diagnostics"]}
            d["telemetry_times"]=s["telemetry_times"]
            d["observed_controls"]=s["controls"]
            d["override_until_epoch"]=working.get("override_until")
            if d["action"]:
                working["last_proposal"]={"time":d["time"],**d["action"]}
            d["last_proposal"]=working.get("last_proposal")
            await store.async_save(working)
            memory=working
            hass.states.async_set("sensor.perth_household_advice",d["reason"],d)
            hass.bus.async_fire("perth_household_decision",d)
    watched={mapping[key] for key in ("system","myzone","timer_on","timer_off","override")}
    for room in mapping["rooms"].values():
        watched.update((room["climate"],room["open"]))
    watched.discard(None)

    async def observe_change(event):
        before,after=(event.data.get(k) for k in ("old_state","new_state"))
        if before is None or after is None or before.state in ("unknown","unavailable"):
            return
        def signature(obj):
            return (obj.state,*(obj.attributes.get(k) for k in ("temperature","fan_mode","preset_mode")))
        if signature(before)==signature(after):
            return
        # A tablet change and reversal between polls must still establish a hold.
        now=event.time_fired.astimezone(PERTH)
        async with lock:
            memory["override_until"]=max(memory.get("override_until",0),
                                          now.timestamp()+c["override_min"]*60)
            memory.pop("shadow",None)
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
    await poll(datetime.now(PERTH))
    return True

