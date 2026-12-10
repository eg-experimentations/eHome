"""Apply a controller decision to the mapped Advantage Air climate entities."""
import asyncio
from time import monotonic



def controls(state):
    return (state.state, *(state.attributes.get(key) for key in
                           ("temperature", "fan_mode", "preset_mode")))


class Aircon:
    def __init__(self, hass, mapping):
        self.hass = hass
        self.mapping = mapping
        self.expected = {}
        self.manual = False
        self.expiry = 0

    def expire_expected(self):
        self.expiry = monotonic() + 2

    def expected_change(self, entity, before, after):
        if monotonic() > self.expiry or entity not in self.expected:
            return False
        expected = self.expected[entity]
        return all(i in expected and expected[i] == value for i, (old, value) in
                   enumerate(zip(controls(before), controls(after))) if old != value)

    async def command(self, entity, service, fields, expected):
        def matches():
            state = self.hass.states.get(entity)
            return state and all(controls(state)[i] == v for i, v in expected.items())

        if self.manual:
            raise ValueError("household control changed")
        if matches():
            return
        self.expected.setdefault(entity, {}).update(expected)
        domain = entity.split(".")[0]
        await asyncio.wait_for(self.hass.services.async_call(
            domain, service, {"entity_id": entity, **fields}, blocking=True), 20)
        async with asyncio.timeout(20):
            while not matches():
                if self.manual:
                    raise ValueError("household control changed")
                await asyncio.sleep(0.25)

    def eligible_rooms(self):
        eligible = set()
        for name, room in self.mapping["rooms"].items():
            zone = self.hass.states.get(room["climate"]) if room["climate"] else None
            helper = room.get("enabled")
            enabled = self.hass.states.get(helper) if helper else None
            if helper and (not enabled or enabled.state != "on"):
                continue
            if zone and zone.state in ("heat_cool", "off"):
                eligible.add(name)
        return eligible

    async def apply(self, proposal, demand, owned):
        self.expiry = float("inf")
        main = self.mapping["system"]
        mode = proposal["mode"]
        current = self.hass.states.get(main) if main else None
        if not current or current.state not in ("off", "heat", "cool"):
            raise ValueError("system state unavailable")
        if current.state != "off" and not owned:
            raise ValueError("household owns this session")
        if mode != "off":
            rooms = self.mapping["rooms"]
            selected = proposal["zones"]
            if not set(selected) <= self.eligible_rooms():
                raise ValueError("requested room is excluded")
            entities = [spec["climate"] for spec in rooms.values()]
            if (not selected or not set(selected) <= rooms.keys() or
                    len(set([main, *entities])) != len(entities) + 1 or
                    any(not e or not e.startswith("climate.") or
                        not self.hass.states.get(e) or
                        self.hass.states.get(e).state not in ("off", "heat_cool") for e in entities)):
                raise ValueError("check the temperature-controlled room climate mappings")
            for name in selected:
                room = rooms[name]
                entity = room["climate"]
                target = demand[name][mode+"_target"]
                unit = self.hass.states.get(entity).attributes.get("temperature_unit") or self.mapping.get("climate_unit")
                if unit == "°F":
                    target = target*9/5+32
                target = round(target,8)
                self.expected.setdefault(main, {})[1] = target
                await self.command(entity, "set_temperature", {"temperature": target}, {1: target})
                if name not in self.eligible_rooms():
                    raise ValueError("room excluded before opening")
                await self.zone(room, True)
            ref = proposal.get("reference")
            if ref:
                option = rooms[ref]["myzone_option"]
                selector = self.mapping["myzone"]
                observed = self.hass.states.get(selector)
                if observed and observed.state != option:
                    # eZone may mirror MyZone's setpoint before reporting the new selector.
                    zone = self.hass.states.get(rooms[ref]["climate"])
                    value = zone.attributes.get("temperature")
                    unit = self.mapping.get("climate_unit", "°C")
                    zone_unit = zone.attributes.get("temperature_unit") or unit
                    main_unit = current.attributes.get("temperature_unit") or unit
                    expected_main = self.expected.setdefault(main, {})
                    expected_main.pop(1, None)
                    if isinstance(value, (int, float)):
                        if zone_unit == "°F" and main_unit == "°C":
                            value = (value-32)*5/9
                        elif zone_unit == "°C" and main_unit == "°F":
                            value = value*9/5+32
                        expected_main[1] = round(value, 8)
                await self.command(selector, "select_option", {"option": option}, {0: option})
            elif current.attributes.get("supported_features", 0) & 1:
                target = demand[selected[0]][mode+"_target"]
                unit = current.attributes.get("temperature_unit") or self.mapping.get("climate_unit")
                if unit=="°F":
                    target = target*9/5+32
                target = round(target,8)
                await self.command(main, "set_temperature", {"temperature": target}, {1: target})
            for name, room in rooms.items():
                if name not in selected and self.hass.states.get(room["climate"]).state != "off":
                    await self.zone(room, False)
            if not set(selected) <= self.eligible_rooms():
                raise ValueError("room excluded before system start")
        await self.command(main, "set_hvac_mode", {"hvac_mode": mode}, {0: mode})

    async def zone(self, room, opened):
        mirror = room.get("open")
        if mirror and mirror != room["climate"]:
            state = self.hass.states.get(mirror)
            if state and state.state in ("on", "off", "open", "closed"):
                labels = ("closed", "open") if state.state in ("open", "closed") else ("off", "on")
                self.expected[mirror] = {0: labels[opened]}
        await self.command(room["climate"], "turn_on" if opened else "turn_off", {},
                           {0: "heat_cool" if opened else "off"})
