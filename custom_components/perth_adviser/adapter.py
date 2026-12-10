"""Translate HA State objects using commissioning mappings. No I/O."""
from .engine import number, stamp


def normalized(value, unit, sign, field, c):
    v = number(value)
    if v is None or sign not in (-1,1):
        return None
    if field=="soc":
        if unit=="kWh":
            v=v*100/c["capacity"]
        elif unit!="%":
            return None
        return v if 0<=v<=100 else None
    if unit not in ("W","kW"):
        return None
    return sign*v/(1000 if unit=="W" else 1)


def snapshot(t, get, mapping, c, weather, weather_issued):
    def state(key, minutes=None):
        obj=get(key) if key else None
        if obj is None or obj.state in ("unavailable","unknown"):
            return None
        age=(t-stamp(getattr(obj,"last_reported",obj.last_updated))).total_seconds()/60
        return obj if minutes is None or 0<=age<=minutes else None

    def value(key):
        obj=state(key)
        return obj.state if obj else None

    power={}
    timestamps={}
    for field,spec in {**mapping["power"],**mapping.get("diagnostics",{})}.items():
        obj=state(spec["entity"],spec.get("max_minutes",c["sensor_minutes"]))
        if obj:
            try:
                sample=stamp(obj.attributes[spec["timestamp_attribute"]]) if spec.get("timestamp_attribute") else stamp(getattr(obj,"last_reported",obj.last_updated))
                timestamps[field]=sample.isoformat()
                if not 0<=(t-sample).total_seconds()/60<=spec.get("max_minutes",c["sensor_minutes"]):
                    obj=None
            except (ValueError,KeyError,TypeError,AttributeError):
                obj=None
        raw = (obj.attributes.get(spec["attribute"]) if spec.get("attribute") else obj.state) if obj else None
        unit=obj.attributes.get("unit_of_measurement",spec["unit"]) if obj and not spec.get("attribute") else spec["unit"]
        power[field]=normalized(raw,unit,spec["sign"],field,c)
    if mapping["pv_excludes_separate"]:
        pair=(power["pv"],power["separate_pv"])
        power["pv"]=sum(pair) if None not in pair else None
    main=state(mapping["system"],c["sensor_minutes"])
    attrs=main.attributes if main else {}
    def celsius(v,unit):
        v=number(v)
        return (v-32)*5/9 if v is not None and unit=="°F" else v
    rooms, knobs={},{}
    zone=value(mapping["myzone"])
    for n,spec in mapping["rooms"].items():
        obj=state(spec["climate"],c["sensor_minutes"])
        a=obj.attributes if obj else {}
        present=value(spec["presence"])
        opened=value(spec["open"]) if spec["open"] else (obj.state if obj else None)
        unit=a.get("temperature_unit") or mapping.get("climate_unit","°C")
        step=number(a.get("target_temp_step"))
        rooms[n]=dict(temp=celsius(a.get("current_temperature"),unit), unit=unit,
                      minimum=number(a.get("min_temp")),maximum=number(a.get("max_temp")),
                      step=step if step and step>0 else None,
                      setpoint=celsius(a.get("temperature"),unit),
                      occupied={"on":True,"off":False}.get(present))
        knobs[n]=[opened,a.get("temperature")]
    timers=[value(mapping[k]) for k in ("timer_on","timer_off")]
    active=any(v is not None and (number(v) or 0)>0 for v in timers)
    # HA timer sensors may be timestamps of a scheduled operation.
    for v in timers:
        if v and number(v) is None:
            try:
                active |= stamp(v)>t
            except ValueError:
                active=True
    controls=[main.state if main else None,attrs.get("temperature"),attrs.get("fan_mode"),zone,knobs,active]
    unknown_guard = any(mapping[k] and value(mapping[k]) is None
                        for k in ("override","timer_on","timer_off"))
    # Preserve each provider independently. Missing PV must not erase hourly temperatures.
    hours={}
    issues={"out":None,"pv":None}
    if weather_issued:
        try:
            issues["out"]=stamp(weather_issued).isoformat()
        except (TypeError,ValueError,AttributeError):
            pass
        for row in weather:
            try:
                at=stamp(row["datetime"]).isoformat()
            except (TypeError,ValueError,KeyError,AttributeError):
                continue
            hours[at]={"out":celsius(row.get("temperature"),mapping.get("weather_unit","°C"))}
    pv_spec=mapping["pv_hourly"]
    pv_obj=state(pv_spec["entity"])
    if pv_obj:
        try:
            issue=stamp(pv_obj.attributes[pv_spec["issued_attribute"]])
            values=pv_obj.attributes[pv_spec["attribute"]]
            for k,v in values.items():
                hours.setdefault(stamp(k).isoformat(),{})["pv"]=number(v)
            issues["pv"]=issue.isoformat()
        except (TypeError,ValueError,KeyError,AttributeError):
            pass
    forecast=dict(issues=issues,hours=hours,issued=min(issues.values()) if all(issues.values()) else None)
    select=state(mapping["myzone"])
    options=select.attributes.get("options",[]) if select else []
    capable=mapping["myzone_confirmed"] and zone not in (None,"Inactive") and all(
        spec["myzone_option"] in options for spec in mapping["rooms"].values())
    contacts=[state(k) for k in mapping.get("feedback_contacts",[])]
    contact_bad=any(obj is None or obj.state!="off" for obj in contacts)
    contact_changed=max((obj.last_changed.timestamp() for obj in contacts if obj),default=0)
    activity=value(mapping.get("hvac_activity")) if mapping.get("hvac_activity") else attrs.get("hvac_action")
    if activity=="on" and main:
        activity=main.state
    running={"heat":"heat","heating":"heat","cool":"cool","cooling":"cool","idle":"off","off":"off"}.get(activity)
    if main and main.state=="off":
        running="off"
    flags={n:value(spec.get("active_zone")) for n,spec in mapping["rooms"].items()}
    active_rooms=[n for n,v in flags.items() if v in ("on","open")] if all(
        v in ("on","open","off","closed") for v in flags.values()) else []
    # Archive zone activity even on systems with only an Advantage Air room climate.
    # Keep the feedback loop's active_rooms based on its configured activity sensors.
    for name, spec in mapping["rooms"].items():
        if not spec.get("active_zone"):
            observed = knobs[name][0]
            flags[name] = {"heat_cool":"open","on":"open","open":"open",
                           "off":"closed","closed":"closed"}.get(observed)
    return dict(time=t.isoformat(),**power,rooms=rooms,forecast=forecast,mode=main.state if main else None,
                contact_bad=contact_bad,contact_changed=contact_changed,running_mode=running,active_rooms=active_rooms, zone_observations=flags,
                observed_since=main.last_changed.isoformat() if main else None,
                controls=controls if main else None,timer=active,manual=unknown_guard or value(mapping["override"])=="on",
                myzone_capable=capable,telemetry_times=timestamps)

