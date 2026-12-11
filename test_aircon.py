"""Automatic control through the integration entry point with an observed fake unit."""
import json
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock, patch

from custom_components.perth_adviser import async_setup
from test_controller import T, sim


class AutomaticControl(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.now = T
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (directory / "settings.json").write_text(json.dumps(dict(sim.C, automatic_aircon=True)))
        mapping = json.loads((sim.ROOT / "mapping.json").read_text())
        mapping.update(system="climate.main", override="input_boolean.hold")
        for name, room in mapping["rooms"].items():
            room["climate"] = "climate." + name.lower()
        (directory / "mapping.json").write_text(json.dumps(mapping))
        def state(value, **attrs):
            return NS(state=value, attributes=attrs, last_updated=self.now,
                      last_changed=self.now-timedelta(hours=1))
        self.states = {"climate.main":state("off"), "climate.living":state("heat_cool", current_temperature=17),
                       "climate.bedroom":state("heat_cool", current_temperature=20),
                       "input_boolean.hold":state("off")}
        self.calls = []
        self.service_failure = False
        self.changes, self.timer = Mock(), Mock()
        async def service(domain, op, data, **kwargs):
            self.calls.append((op, data["entity_id"]))
            if self.service_failure:
                raise RuntimeError("device offline")
            key = data["entity_id"]
            old = self.states[key]
            attrs = dict(old.attributes)
            if op == "set_temperature":
                attrs["temperature"] = data["temperature"]
            value = {"turn_on":"heat_cool", "turn_off":"off"}.get(op, data.get("hvac_mode", old.state))
            self.states[key] = state(value, **attrs)
            await self.changes.call_args.args[2](NS(time_fired=self.now, data=dict(
                entity_id=key, old_state=old, new_state=self.states[key])))
        async def executor(fn, *args):
            return fn(*args)
        self.hass = NS(config=NS(path=lambda _:directory), states=NS(get=self.states.get, async_set=Mock()),
                       services=NS(async_register=Mock(),async_call=service), async_add_executor_job=executor, bus=NS(async_fire=Mock()))
        store = NS(async_load=AsyncMock(return_value={}), async_save=AsyncMock())
        self.store = store
        self.enterContext(patch.dict("sys.modules", {
            "homeassistant.helpers.event":NS(async_track_utc_time_change=self.timer,
                                            async_track_state_change_event=self.changes),
            "homeassistant.helpers.storage":NS(Store=lambda *args:store),
            "homeassistant.exceptions":NS(HomeAssistantError=RuntimeError)}))
        self.clock = self.enterContext(patch("custom_components.perth_adviser.datetime"))
        self.clock.now.return_value = self.now

    async def tick(self, minutes):
        self.now += timedelta(minutes=minutes)
        self.clock.now.return_value = self.now
        for state in self.states.values():
            state.last_updated = self.now
        await self.timer.call_args.args[1](self.now)

    def decision(self):
        return self.hass.bus.async_fire.call_args.args[1]

    async def test_start_and_stop(self):
        await async_setup(self.hass, {})
        self.assertEqual(self.calls, [("set_temperature","climate.living"),
                                      ("turn_off","climate.bedroom"), ("set_hvac_mode","climate.main")])
        self.assertEqual(self.states["climate.main"].state, "heat")
        self.assertEqual(self.decision()["aircon_status"], "confirmed")
        await self.tick(5)
        self.assertEqual(len(self.calls), 3)
        self.states["climate.living"].attributes["current_temperature"] = 22
        await self.tick(20)
        self.assertTrue(self.decision()["aircon_owned"])
        self.assertEqual(self.decision()["reason"], "minimum equipment interval")
        await self.tick(5)
        self.assertEqual(self.states["climate.main"].state, "off")
        self.assertFalse(self.decision()["aircon_owned"])

    async def test_holiday_survives_restart_and_custom_resumes_selected_rooms(self):
        self.store.async_load.return_value = {"automation_type":"Holiday",
                                              "room_preferences":{"main":"Living","selected":["Living"]}}
        await async_setup(self.hass,{})
        self.assertFalse(self.calls)
        self.assertEqual(self.decision()["demand"],{})
        self.assertEqual(self.decision()["room_controls"]["automation_type"],"Holiday")
        handlers = {args[1]:args[2] for args,_ in self.hass.services.async_register.call_args_list}
        handler = handlers["set_automation_type"]
        call = NS(context=NS(user_id=None),data={"mode":"Custom","previous":"Holiday"})
        await handler(call)
        with self.assertRaisesRegex(RuntimeError,"changed"):
            await handler(call)
        await self.tick(5)
        self.assertEqual(set(self.decision()["demand"]),{"Living"})
        self.assertEqual(self.decision()["room_controls"]["automation_type"],"Default")

        self.assertEqual(self.store.async_save.call_args.args[0]["automation_type"],"Default")

    async def test_legacy_custom_keeps_household_preferences(self):
        prefs = {"selected":["Bedroom"], "main":"Bedroom"}
        self.store.async_load.return_value = {"automation_type":"Custom", "room_preferences":prefs,
                                              "room_schedules":{"Bedroom":[[600,720]]},
                                              "comfort_bands":{"Bedroom":[18,24]}}
        await async_setup(self.hass,{})
        controls = self.decision()["room_controls"]
        self.assertEqual(controls["automation_type"], "Default")
        self.assertEqual(controls["preferences"], prefs)
        self.assertEqual(controls["rooms"]["Bedroom"]["windows"], [[600,720]])
        self.assertEqual(controls["rooms"]["Bedroom"]["band"], [18,24])

    async def test_room_range_persists_and_changes_next_decision(self):
        await async_setup(self.hass,{})
        handler = self.hass.services.async_register.call_args.args[2]
        call = NS(context=NS(user_id=None), data=dict(room="Living",low=16,high=25))
        await handler(call)
        stored = self.store.async_save.call_args.args[0]
        self.assertEqual(stored["comfort_bands"],{"Living":[16,25]})
        self.store.async_load.return_value = stored
        await async_setup(self.hass,{})
        self.assertEqual(self.decision()["room_controls"]["rooms"]["Living"]["band"],[16,25])
        self.assertEqual(self.decision()["demand"]["Living"]["band"],[16,25])
        for bounds in ((25,24),(20,20),(float("nan"),25),(10,100)):
            call.data.update(low=bounds[0],high=bounds[1])
            with self.assertRaises(RuntimeError):
                await handler(call)
        self.hass.auth=NS(async_get_user=AsyncMock(return_value=NS(permissions=NS(check_entity=lambda *args: False))))
        with patch.dict("sys.modules",{"homeassistant.auth.permissions.const":NS(POLICY_CONTROL="control")}):
            with self.assertRaisesRegex(RuntimeError,"permission"):
                await handler(NS(context=NS(user_id="viewer"),data=dict(room="Living",low=20,high=25)))

    async def test_split_schedule_persists_and_respects_boundaries(self):
        from custom_components.perth_adviser.engine import occupied
        await async_setup(self.hass, {})
        handlers = {args[1]:args[2] for args, _ in self.hass.services.async_register.call_args_list}
        handler = handlers["set_room_schedule"]
        periods = [[420,600],[1080,1260]]
        call = NS(context=NS(user_id=None), data=dict(room="Living",windows=periods))
        await handler(call)
        self.store.async_load.return_value = self.store.async_save.call_args.args[0]
        await async_setup(self.hass, {})
        room = self.decision()["room_controls"]["rooms"]["Living"]
        self.assertEqual(room["windows"], periods)
        for hour, expected in ((6,False),(7,True),(10,False),(17,False),(18,True),(21,False)):
            self.assertEqual(occupied(room, self.now.replace(hour=hour,minute=0), True), expected)
        self.assertFalse(occupied({"windows":[]}, self.now, True))
        self.assertTrue(occupied({"windows":[[1260,420]]}, self.now.replace(hour=2)))
        call.data["windows"] = [[420,420]]
        with self.assertRaises(RuntimeError):
            await handler(call)

    async def test_manual_cooling_returns_to_eligible_heating(self):
        self.states["climate.main"].state = "cool"
        await async_setup(self.hass, {})
        self.assertEqual(self.states["climate.main"].state, "off")
        await self.tick(30)
        self.assertEqual(self.states["climate.main"].state, "heat")

    async def test_manual_start_returns_to_automation_after_minimum_run(self):
        self.states["climate.living"].attributes["current_temperature"] = 22
        await async_setup(self.hass, {})
        old = self.states["climate.main"]
        started = NS(state="cool", attributes=old.attributes,
                     last_changed=self.now, last_updated=self.now)
        self.states["climate.main"] = started
        await self.changes.call_args.args[2](NS(time_fired=self.now, data=dict(
            entity_id="climate.main", old_state=old, new_state=started)))
        await self.tick(5)
        self.assertEqual(self.states["climate.main"].state, "cool")
        self.assertEqual(self.decision()["reason"], "minimum equipment interval")
        await self.tick(25)
        self.assertEqual(self.states["climate.main"].state, "off")
        self.assertEqual(self.decision()["aircon_status"], "confirmed")

    async def test_override_helper_cancels_once_even_if_left_on(self):
        self.states["input_boolean.hold"].state = "on"
        await async_setup(self.hass, {})
        self.assertFalse(self.calls)
        await self.tick(5)
        self.assertEqual(self.states["climate.main"].state, "heat")

    async def test_old_hold_clears_on_upgrade(self):
        self.store.async_load.return_value = {"override_until": self.now.timestamp() + 7200}
        await async_setup(self.hass, {})
        self.assertEqual(self.states["climate.main"].state, "heat")
        self.assertIsNone(self.decision()["override_until_epoch"])
        self.assertNotIn("override_until", self.store.async_save.call_args.args[0])

    async def test_failed_command_retried(self):
        self.service_failure = True
        await async_setup(self.hass, {})
        self.assertEqual(self.decision()["aircon_status"], "unconfirmed")
        self.assertEqual(self.states["climate.main"].state, "off")
        self.service_failure = False
        await self.tick(5)
        self.assertEqual(self.decision()["aircon_status"], "confirmed")

    async def test_setpoint_edit_and_master_mirror_preserve_owned_cooling(self):
        self.states["climate.living"].attributes.update(current_temperature=29, temperature=23)
        await async_setup(self.hass, {})
        self.assertTrue(self.decision()["aircon_owned"])
        for entity in ("climate.living", "climate.main"):
            old = self.states[entity]
            edited = NS(**(vars(old) | {"attributes": old.attributes | {"temperature": 25}}))
            self.states[entity] = edited
            await self.changes.call_args.args[2](NS(time_fired=self.now, data=dict(
                entity_id=entity, old_state=old, new_state=edited)))
        await self.tick(5)
        self.assertTrue(self.decision()["aircon_owned"])
        self.assertEqual(self.decision()["demand"]["Living"]["cool_target"], 25)
        self.states["climate.living"].attributes["current_temperature"] = 24.5
        await self.tick(20)
        self.assertTrue(self.decision()["aircon_owned"])
        self.assertEqual(self.decision()["reason"], "minimum equipment interval")
        await self.tick(5)
        self.assertEqual(self.states["climate.main"].state, "off")
        self.assertEqual(self.decision()["aircon_status"], "confirmed")

    async def test_fan_change_with_setpoint_at_poll_resumes_automation(self):
        await async_setup(self.hass, {})
        self.states["climate.main"].attributes.update(temperature=24, fan_mode="high")
        await self.tick(5)
        self.assertTrue(self.decision()["aircon_owned"])
        self.assertEqual(self.states["climate.main"].state, "heat")

    async def test_manual_stop_during_owned_session(self):
        await async_setup(self.hass, {})
        old = self.states["climate.main"]
        self.states["climate.main"] = NS(state="off", attributes=old.attributes,
                                         last_changed=self.now, last_updated=self.now)
        await self.changes.call_args.args[2](NS(time_fired=self.now, data=dict(
            entity_id="climate.main", old_state=old, new_state=self.states["climate.main"])))
        await self.tick(20)
        self.assertEqual(self.states["climate.main"].state, "off")
        self.assertFalse(self.decision()["aircon_owned"])
        self.assertEqual(len(self.calls), 3)
        await self.tick(10)
        self.assertEqual(self.states["climate.main"].state, "heat")

    async def test_cooling_and_missing_zone(self):
        self.states["climate.living"].attributes["current_temperature"] = 29
        bedroom = self.states.pop("climate.bedroom")
        await async_setup(self.hass, {})
        self.assertEqual(self.decision()["aircon_status"], "unconfirmed")
        self.assertEqual(self.calls, [])
        self.states["climate.bedroom"] = bedroom
        await self.tick(5)
        self.assertEqual(self.states["climate.main"].state, "cool")

    async def test_unchecked_hot_room_stays_closed(self):
        self.store.async_load.return_value={"room_preferences":{"selected":["Bedroom"],"main":"Bedroom"}}
        self.states["climate.living"].attributes["current_temperature"]=30
        self.states["climate.living"].state = "off"
        await async_setup(self.hass, {})
        await self.tick(125)
        self.assertFalse(self.calls)
        self.assertNotIn("Living", self.decision()["eligible_rooms"])

    async def test_checked_closed_hot_rooms_join_the_cooling_run(self):
        directory=Path(self.hass.config.path(""))
        settings=json.loads((directory/"settings.json").read_text())
        mapping=json.loads((directory/"mapping.json").read_text())
        selected=["Living", "Big room", "Hall"]
        self.states["climate.living"].attributes["current_temperature"]=29
        for name,entity in (("Big room","climate.big"),("Hall","climate.hall")):
            mapping["rooms"][name]=dict(mapping["rooms"]["Living"],climate=entity)
            settings["rooms"][name]=dict(settings["rooms"]["Living"],windows=[[420,1260]])
            self.states[entity]=NS(state="off",attributes={"current_temperature":29,"temperature":26},
                                   last_updated=self.now,last_changed=self.now)
        (directory/"settings.json").write_text(json.dumps(settings))
        (directory/"mapping.json").write_text(json.dumps(mapping))
        self.store.async_load.return_value={"room_preferences":{"selected":selected,"main":"Living"}}
        await async_setup(self.hass,{})
        d=self.decision()
        self.assertCountEqual(d["eligible_rooms"],selected)
        self.assertCountEqual(d["action"]["zones"],selected)
        self.assertEqual(d["aircon_status"],"confirmed")
        self.assertEqual(self.states["climate.main"].state,"cool")
        for entity in ("climate.big","climate.hall"):
            self.assertIn(("turn_on",entity),self.calls)
            self.assertEqual(self.states[entity].state,"heat_cool")

    async def test_controller_parked_bedroom_can_reopen_at_night(self):
        await async_setup(self.hass, {})
        self.assertEqual(self.states["climate.bedroom"].state, "off")
        self.states["climate.bedroom"].attributes["current_temperature"] = 16
        self.states["climate.living"].attributes["current_temperature"] = 22
        await self.tick(30)
        await self.tick(12 * 60 - 30)
        self.assertIn(("turn_on","climate.bedroom"), self.calls)

    async def test_manual_zone_closure_reopens_when_eligible(self):
        await async_setup(self.hass, {})
        old = self.states["climate.living"]
        closed = NS(state="off", attributes=old.attributes,
                    last_changed=self.now, last_updated=self.now)
        self.states["climate.living"] = closed
        await self.changes.call_args.args[2](NS(time_fired=self.now, data=dict(
            entity_id="climate.living", old_state=old, new_state=closed)))
        await self.tick(5)
        self.assertIn("Living", self.decision()["eligible_rooms"])
        self.assertIn(("turn_on", "climate.living"), self.calls)

    async def test_enabled_helper_blocks_selected_hot_room(self):
        path = Path(self.hass.config.path("")) / "mapping.json"
        mapping = json.loads(path.read_text())
        mapping["rooms"]["Living"]["enabled"] = "input_boolean.living"
        path.write_text(json.dumps(mapping))
        self.states["climate.living"].attributes["current_temperature"] = 32
        await async_setup(self.hass, {})
        self.assertFalse(self.calls)
        self.assertNotIn("Living", self.decision()["eligible_rooms"])
        self.states["input_boolean.living"] = NS(state="on", attributes={},
                                                 last_updated=self.now, last_changed=self.now)
        await self.tick(5)
        self.assertEqual(self.states["climate.main"].state, "cool")

    async def test_seven_hour_stop_blocks_restart_and_recovers_next_day(self):
        await async_setup(self.hass, {})
        await self.tick(420)
        self.assertEqual(self.states["climate.main"].state,"off")
        self.assertEqual(self.decision()["aircon_budget"]["remaining_minutes"],0)
        saved=json.loads(json.dumps(self.store.async_save.await_args.args[0]))
        self.store.async_load.return_value=saved
        await async_setup(self.hass,{})
        await self.tick(20)
        self.assertEqual(self.states["climate.main"].state,"off")
        await self.tick(24*60-440)
        self.assertEqual(self.states["climate.main"].state,"heat")
        self.assertEqual(self.decision()["aircon_budget"]["remaining_minutes"],420)

    async def test_precise_deadline_and_no_short_final_start(self):
        import asyncio
        from unittest.mock import patch
        self.hass.async_create_task=asyncio.create_task
        self.now=self.now.replace(hour=23)
        self.clock.now.return_value=self.now
        self.states["climate.bedroom"].attributes["current_temperature"]=16
        for state in self.states.values():
            state.last_updated=self.now
        loop=asyncio.get_running_loop()
        self.store.async_load.return_value={"aircon_runtime":{
            "date":self.now.date().isoformat(),"seconds":(420-32)*60,
            "at":self.now.timestamp(),"running":False}}
        with patch.object(loop,"call_later",wraps=loop.call_later) as later:
            await async_setup(self.hass,{})
            callback=next(call.args[1] for call in later.call_args_list if call.args[0]==32*60)
        self.now+=timedelta(minutes=32)
        self.clock.now.return_value=self.now
        await callback()
        self.assertEqual(self.states["climate.main"].state,"off")
        self.assertEqual(self.hass.bus.async_fire.call_args.args[0],"perth_aircon_budget_stop")
        self.store.async_load.return_value={"aircon_runtime":{
            "date":self.now.date().isoformat(),"seconds":(420-26)*60,
            "at":self.now.timestamp(),"running":False}}
        await async_setup(self.hass,{})
        self.assertEqual(self.decision()["reason"],"daily budget below minimum cycle")
        self.assertEqual(self.states["climate.main"].state,"off")

    async def test_multizone_targets_and_myzone_readback(self):
        directory=Path(self.hass.config.path(""))
        mapping=json.loads((directory/"mapping.json").read_text())
        mapping.update(myzone="select.myzone",myzone_confirmed=True)
        for name,room in mapping["rooms"].items(): room["myzone_option"]=name.upper()
        (directory/"mapping.json").write_text(json.dumps(mapping))
        self.states["select.myzone"]=NS(state="LIVING",attributes={"options":["LIVING","BEDROOM"]},
                                        last_updated=self.now,last_changed=self.now)
        self.store.async_load.return_value={"room_schedules":{"Bedroom":[[0,1440]]},
                                           "room_preferences":{"selected":["Living","Bedroom"],"main":"Bedroom"}}
        self.states["climate.living"].attributes.update(current_temperature=28,temperature=23.3,
                                                        min_temp=16,max_temp=30,target_temp_step=.5)
        self.states["climate.bedroom"].attributes.update(current_temperature=82,temperature=73.1,
                    temperature_unit="°F", min_temp=60,max_temp=86,target_temp_step=1)
        service=self.hass.services.async_call
        async def apply(domain,op,data,**kwargs):
            if op=="select_option":
                self.states[data["entity_id"]].state=data["option"]
                return
            await service(domain,op,data,**kwargs)
        self.hass.services.async_call=apply
        await async_setup(self.hass,{})
        d=self.decision()
        self.assertEqual(d["aircon_status"],"confirmed")
        self.assertEqual(d["action"]["reference"],"Bedroom")
        self.assertEqual(self.states["select.myzone"].state,"BEDROOM")
        self.assertEqual(d["demand"]["Living"]["cool_target"],23.5)
        self.assertAlmostEqual(d["demand"]["Bedroom"]["cool_target"],(73-32)*5/9)
        self.assertEqual(self.states["climate.living"].attributes["temperature"],23.5)
        self.assertEqual(self.states["climate.bedroom"].attributes["temperature"],73)
        self.assertEqual(self.states["climate.main"].state,"cool")

    async def test_summer_cooling_preserves_user_zone_setpoint(self):
        self.now=self.now.replace(month=1)
        self.clock.now.return_value=self.now
        for state in self.states.values():
            state.last_updated=self.now
            state.last_changed=self.now-timedelta(hours=1)
        self.states["climate.living"].attributes.update(current_temperature=26,temperature=23)
        self.states["climate.main"].attributes.update(supported_features=1,temperature=25)
        await async_setup(self.hass,{})
        self.assertEqual(self.states["climate.main"].state,"cool")
        self.assertNotIn(("set_temperature","climate.living"),self.calls)
        self.assertEqual(self.states["climate.main"].attributes["temperature"],23)
        self.assertEqual(self.decision()["demand"]["Living"]["cool_target"],23)

    async def test_myzone_temperature_echo_before_selector_readback(self):
        from custom_components.perth_adviser.aircon import Aircon
        mapping=json.loads((Path(self.hass.config.path(""))/"mapping.json").read_text())
        mapping.update(myzone="select.myzone")
        mapping["rooms"]["Living"]["myzone_option"]="LIVING ROOM"
        for changed_target in (26., 24.):
            with self.subTest(changed_target=changed_target):
                controller=Aircon(self.hass,mapping)
                main=self.states["climate.main"]=NS(state="off",attributes={"temperature":25.})
                self.states["select.myzone"]=NS(state="BEDROOM",attributes={})
                for room,target in (("living",26.),("bedroom",25.)):
                    self.states["climate."+room].attributes["temperature"]=target
                async def apply(domain,op,data,**kwargs):
                    if op=="select_option":
                        after=NS(state="off",attributes={"temperature":changed_target})
                        controller.manual=not controller.expected_change("climate.main",main,after)
                        self.states["climate.main"]=after
                        self.states["select.myzone"].state=data["option"]
                    elif op=="set_hvac_mode":
                        self.states["climate.main"].state=data["hvac_mode"]
                    else:
                        self.fail(op)
                self.hass.services.async_call=apply
                args=(dict(mode="cool",zones=["Living","Bedroom"],reference="Living"),
                      {"Living":{"cool_target":26.},"Bedroom":{"cool_target":25.}},False)
                if changed_target==26.:
                    await controller.apply(*args)
                    self.assertEqual(self.states["climate.main"].state,"cool")
                else:
                    with self.assertRaisesRegex(ValueError,"household control changed"):
                        await controller.apply(*args)
                    self.assertEqual(self.states["climate.main"].state,"off")
