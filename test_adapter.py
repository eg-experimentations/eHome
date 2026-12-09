"""Exercise the actual integration setup/poll/event paths against fake HA interfaces."""
import json
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import Mock,AsyncMock,patch
from custom_components.perth_adviser import async_setup
from test_controller import T,sim


class IntegrationDryRun(unittest.IsolatedAsyncioTestCase):
    async def test_setup_poll_manual_event_and_restart(self):
        directory=Path(self.enterContext(tempfile.TemporaryDirectory()))/"perth_adviser"
        directory.mkdir()
        (directory/"settings.json").write_text(json.dumps(dict(sim.C,automatic_aircon=False)))
        mapping=json.loads((sim.ROOT/"mapping.json").read_text())
        mapping.update(reserve_percent_entity="number.reserve",system="synthetic.main",weather="synthetic.weather",solar_config_entry="fixture",
                       solar_update_entity="synthetic.pvtime")
        mapping["rooms"]["Living"]["climate"]="synthetic.living"
        mapping["power"]["soc"]["entity"]="synthetic.soc"
        (directory/"mapping.json").write_text(json.dumps(mapping))
        def obj(v,**attrs):
            return NS(state=v,attributes=attrs,last_updated=T,last_changed=T-sim.timedelta(hours=1))
        states={"number.reserve":obj("20",unit_of_measurement="%"),"synthetic.main":obj("off"),"synthetic.living":obj("off",current_temperature=17),
                "synthetic.soc":obj("50"),"synthetic.weather":obj("sunny",temperature=18),"synthetic.pvtime":obj("1")}
        hours=sim.forecast(T,"winter")["hours"]
        omitted_hour = 20
        start_weather = T + sim.timedelta(hours=1)
        async def call(domain,service,data,**kwargs):
            if (domain,service)==("weather","get_forecasts"):
                return {"synthetic.weather":{"forecast":[dict(datetime=k,temperature=v["out"]) for k,v in hours.items()
                    if sim.datetime.fromisoformat(k) >= start_weather]}}
            self.assertEqual((domain,service),("forecast_solar","get_forecast"))
            return {"watts":{}, "wh_period":{k:v["pv"]*1000 for k,v in hours.items()
                                               if sim.datetime.fromisoformat(k).hour != omitted_hour}}
        async def executor(fn,*args):
            return fn(*args)
        hass=NS(config=NS(path=lambda _:directory),states=NS(get=states.get,async_set=Mock()),
                async_add_executor_job=executor,services=NS(async_register=Mock(),async_call=call),bus=NS(async_fire=Mock()))
        timers,changes=Mock(),Mock()
        stored={}
        async def save(m):
            stored.update(json.loads(json.dumps(m)))
        store=NS(async_save=save,async_load=AsyncMock(side_effect=lambda:dict(stored)))
        modules={"homeassistant.helpers.sun":NS(get_astral_event_date=lambda hass,event,day:
                    sim.datetime.combine(day, T.replace(hour=6 if event=="sunrise" else 19,minute=30).timetz())),
                 "homeassistant.helpers.event":NS(async_track_utc_time_change=timers,async_track_state_change_event=changes),
                 "homeassistant.helpers.storage":NS(Store=lambda *args:store),
                 "homeassistant.exceptions":NS(HomeAssistantError=RuntimeError)}
        with patch.dict("sys.modules",modules),patch("custom_components.perth_adviser.datetime") as clock:
            clock.now.return_value=T
            await async_setup(hass,{})
            d=hass.bus.async_fire.call_args.args[1]
            self.assertEqual(d["action"]["mode"],"heat")
            self.assertIsNotNone(d["battery"])
            await timers.call_args.args[1](T)
            self.assertIsNone(hass.bus.async_fire.call_args.args[1]["action"])
            self.assertAlmostEqual(d["battery"]["reserve_kwh"], 5.5872)
            states["synthetic.weather"].last_updated = T - sim.timedelta(minutes=61)
            await timers.call_args.args[1](T)
            self.assertIsNone(hass.bus.async_fire.call_args.args[1]["battery"])
            states["synthetic.weather"].last_updated = T
            start_weather += sim.timedelta(hours=1)
            await timers.call_args.args[1](T)
            self.assertIsNone(hass.bus.async_fire.call_args.args[1]["battery"])
            start_weather -= sim.timedelta(hours=1)
            states["number.reserve"] = obj("30", unit_of_measurement="%")
            await timers.call_args.args[1](T)
            self.assertAlmostEqual(hass.bus.async_fire.call_args.args[1]["battery"]["reserve_kwh"], 8.3808)
            states["number.reserve"] = obj("unavailable", unit_of_measurement="%")
            await timers.call_args.args[1](T)
            unavailable = hass.bus.async_fire.call_args.args[1]
            self.assertIsNone(unavailable["battery"])
            self.assertIsNone(unavailable["battery_limits"]["reserve_percent"])
            states["number.reserve"] = obj("20", unit_of_measurement="%")
            states["synthetic.pvtime"].state = "unavailable"
            await timers.call_args.args[1](T)
            no_solar=hass.bus.async_fire.call_args.args[1]
            self.assertEqual(no_solar["weather_forecast_age_min"],0)
            self.assertIsNone(no_solar["solar_forecast_age_min"])
            self.assertIsNone(no_solar["battery"])
            self.assertIn("daylight solar",no_solar["battery_reason"])
            states["synthetic.pvtime"].state = "1"
            omitted_hour = 19  # The sun sets partway through this hour.
            await timers.call_args.args[1](T)
            self.assertIsNone(hass.bus.async_fire.call_args.args[1]["battery"])
            await changes.call_args.args[2](NS(data={"old_state":obj("off"),"new_state":obj("cool")},time_fired=T))
            await async_setup(hass,{})
            final=hass.bus.async_fire.call_args.args[1]
            self.assertIsNone(final["action"])
            self.assertGreater(final["override_until_epoch"],T.timestamp())

