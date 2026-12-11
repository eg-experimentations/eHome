import json
import unittest
from copy import deepcopy
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch
import replay as sim
from custom_components.perth_adviser.adapter import normalized, snapshot
from custom_components.perth_adviser.engine import budget,evaluate,flow,period,plan,stamp

# The original synthetic regression scenarios model a 12 kWh battery.
C=dict(sim.C, capacity=12, reserve=1.5, reserve_percent=12.5)
T=stamp("2026-07-11T09:00:00+08:00")


def scene(temp=22,t=T):
    return dict(time=t.isoformat(),rooms={"Living":{"temp":temp,"occupied":True}},
                mode="off",controls=["off"],soc=98,pv=0,forecast=sim.forecast(t,"mild"),
                myzone_capable=True)


def decide(s,m=None,c=C):
    return evaluate(s,c,{} if m is None else m)


class Acceptance(unittest.TestCase):
    def test_measured_snapshot(self):
        raw=json.loads((sim.ROOT/"fixtures/alphaess.json").read_text())
        p={k:normalized(v,"%" if k=="soc" else "W",1,k,C) for k,v in raw.items()}
        self.assertAlmostEqual(p["pv"]+p["grid"]+p["battery"]-p["load"],0)
        self.assertEqual(p["soc"],89.6)
        self.assertEqual(p["ev"],0)
        self.assertIsNone(p["ev1"])
        self.assertLess(p["battery"],0)
        self.assertLess(p["grid"],0)
        self.assertAlmostEqual(-p["grid"],.254)
        self.assertAlmostEqual(-p["grid"]-p["battery"],5.270)
        self.assertIsNone(decide(scene()|p)["action"])

    def test_stable_high_and_low_soc_demand(self):
        for soc in (90,95,100):
            self.assertIsNone(decide(scene()|{"soc":soc})["action"])
        self.assertEqual(decide(scene(17)|{"soc":2,"pv":7})["action"]["mode"],"heat")

    def test_opposite_season_and_priority(self):
        self.assertEqual(decide(scene(17,T.replace(month=1)))["action"]["mode"],"heat")
        s=scene(28)
        s["rooms"]["Bedroom"]={"temp":16,"occupied":True}
        both=dict(C["rooms"],Bedroom=dict(C["rooms"]["Bedroom"], windows=[[0,1440]]))
        d=decide(s,c=dict(C,rooms=both))
        self.assertTrue(d["conflict"])
        self.assertEqual(d["action"],dict(mode="cool",zones=["Living"],reference="Living"))

    def test_tariff_edges(self):
        for hhmm,want in [("08:59","off"),("09:00","cheap"),("14:59","cheap"),("15:00","peak"),
                          ("20:59","peak"),("21:00","off"),("00:00","off")]:
            at=stamp("2026-07-10T"+hhmm+":00+08:00")
            self.assertEqual(period(at.astimezone(sim.datetime.now().astimezone().tzinfo),C),want)

    def test_revised_budget(self):
        c=C|{"reserve":0,"eta_d":1,"charge_kw":5}
        rows=[(T,1,0,0,0),(T.replace(hour=15),2,0,4,0)]
        for e,expected in ((5,3),(7,1)):
            b=plan(T,e,rows,c)
            self.assertEqual(b["target_kwh"],8)
            self.assertEqual(b["shortfall_kwh"],expected)
            self.assertAlmostEqual(b["grid_kwh"],expected/c["eta_c"],places=4)
            self.assertAlmostEqual(b["stored_from_grid_kwh"],expected,places=4)
        self.assertEqual(budget(8,7),1)

    def test_last_minute_revision_full_flat(self):
        t=T.replace(hour=14,minute=59)
        rows=[(t,1/60,0,0,0),(T.replace(hour=15),3,0,3,0)]
        self.assertEqual(plan(t,3,rows,C)["windows"], [])
        b=plan(t,3,rows,C,late_grid_kwh=.2)
        self.assertAlmostEqual(b["grid_kwh"],C["charge_kw"]/60)
        self.assertGreater(b["residual_kwh"],7)
        self.assertEqual(plan(t,12,rows,C)["windows"],[])
        self.assertEqual(plan(t,3,rows,C|{"plan":"A1"})["forecast_saving"],0)
        self.assertEqual(plan(t,3,rows,C|{"plan":"A1"})["grid_kwh"],0)

    def test_dispatch_chronology_and_reserve(self):
        e,imp,_,_=flow(C["reserve"],0,2,.5,0,C)
        self.assertEqual(imp,1)
        e,_,export,_=flow(e,4,0,.5,0,C)
        self.assertAlmostEqual(export,.5)
        self.assertAlmostEqual(e,C["reserve"]+1.5*C["eta_c"])
        t=T.replace(hour=15)
        rows=[(t,1,0,2,0),(t+timedelta(hours=1),1,10,0,0)]
        self.assertGreater(plan(t,e,rows,C)["target_kwh"],plan(t+timedelta(hours=1),e,rows[1:],C)["target_kwh"])

    def test_outages_and_transient(self):
        s=scene(17)
        s["forecast"]["issued"]=(T-timedelta(hours=4)).isoformat()
        d=decide(s)
        self.assertIsNone(d["battery"])
        self.assertEqual(d["action"]["mode"],"heat")
        for pv in (0,6,None):
            d=decide(scene(17)|{"soc":None,"pv":pv})
            self.assertIsNone(d["battery"])
            self.assertEqual(d["action"]["mode"],"heat")
        self.assertIsNotNone(decide(scene()|{"soc":0})["battery"])

    def test_restart_dedup_override(self):
        s,m=scene(17),{}
        self.assertEqual(decide(s,m)["action"]["mode"],"heat")
        m=json.loads(json.dumps(m))
        self.assertIsNone(decide(s,m)["action"])
        s["controls"]=["off","changed zone"]
        self.assertIsNone(decide(s,m)["action"])
        self.assertGreater(m["override_until"],T.timestamp())
        self.assertIsNone(decide(s,json.loads(json.dumps(m)))["action"])

    def test_minimum_times_and_shared_mode(self):
        s,m=scene(17),{}
        decide(s,m)
        s["rooms"]["Living"]["temp"]=28
        for minute,want in ((1,None),(15,None),(26,None),(27,"off"),(45,None),(56,None),(57,"cool")):
            s["time"]=(T+timedelta(minutes=minute)).isoformat()
            action=decide(s,m)["action"]
            self.assertEqual(action and action["mode"],want)

    def test_preconditioning_and_session_energy(self):
        t=T.replace(hour=14,minute=30)
        s=scene(24.9,t)
        s["forecast"]=sim.forecast(t,"summer")
        d=decide(s)
        self.assertEqual(d["action"]["mode"],"cool")
        from custom_components.perth_adviser.engine import forecast_rows
        _,rows=forecast_rows(t,s,C,C["hvac_kw"],t+timedelta(minutes=15))
        self.assertEqual(rows[0][3:],(C["base_kw"][14],C["hvac_kw"]))

    def test_no_future_actuals(self):
        with patch.object(sim,"actual",side_effect=AssertionError("leak")):
            s=scene(18)
            s["forecast"]=sim.forecast(T,"winter")
            decide(s)
        self.assertNotAlmostEqual(sim.actual(T,"winter")[1],s["forecast"]["hours"][T.isoformat()]["pv"])

    def test_mapping_units_age_and_disjoint_pv(self):
        mapping=json.loads((sim.ROOT/"mapping.json").read_text())
        def obj(v,u,age=0,attrs=None):
            at=T-timedelta(minutes=age)
            return SimpleNamespace(state=v,attributes={"unit_of_measurement":u,**(attrs or {})},
                                   last_updated=at,last_changed=at)
        entities={"a":obj("3","kW"),"b":obj("1000","W"),"c":obj("6","kWh"),
                  "d":obj("0","W",30),"e":obj("-100","W")}
        for k,key in zip(("pv","separate_pv","soc","load","grid"),entities):
            mapping["power"][k]["entity"]=key
        def read():
            return snapshot(T,entities.get,mapping,C,[],None)
        self.assertEqual(read()["pv"],3)
        mapping["pv_excludes_separate"]=True
        self.assertEqual(read()["pv"],4)
        self.assertEqual(read()["soc"],50)
        self.assertIsNone(read()["load"])
        mapping["power"]["grid"]["sign"]=-1
        self.assertEqual(read()["grid"],.1)

    def test_seasonal_pairs(self):
        results={}
        for name in sim.SCENARIOS:
            a=sim.replay(name,"adviser")
            b=sim.replay(name,"baseline")
            self.assertTrue(0<=a["end"]<=sim.C["capacity"])
            self.assertGreaterEqual(b["soc_mae_pp"],0)
            results[name]=a
        self.assertGreater(results["winter"]["topup"],results["summer"]["topup"])
        self.assertGreater(results["winter"]["heat_h"],0)
        self.assertGreater(results["summer"]["cool_h"],0)
        self.assertEqual(results["mild"]["starts"],0)


class SummerSetpoint(unittest.TestCase):
    def test_room_target_does_not_lower_start_threshold(self):
        for month in (12,1,2):
            for temp,expected in ((24.8,"off"),(25.2,"cool")):
                s=scene(temp,T.replace(month=month))
                s["rooms"]["Living"]["setpoint"]=22
                result=evaluate(s,C,{})
                self.assertEqual(result["demand"]["Living"]["mode"],expected)

    def test_active_zone_uses_selected_target_until_reached(self):
        for temp,expected in ((24.2,"cool"),(23.0,"off")):
            s=scene(temp,T.replace(month=1))
            s.update(mode="cool",sim_owned=True)
            s["rooms"]["Living"]["setpoint"]=23
            memory={"shadow":{"mode":"cool","zones":["Living"],"reference":None},"review_at":0}
            result=evaluate(s,C,memory)
            self.assertEqual(memory["shadow"]["mode"],expected)
            self.assertEqual(result["demand"]["Living"]["cool_target"],23)

    def test_comfortable_unowned_cooling_session_is_monitor_only(self):
        s = scene(24.7)
        s.update(mode="cool", sim_owned=False)
        result = decide(s)
        self.assertEqual(result["demand"]["Living"]["mode"], "off")
        self.assertIsNone(result["action"])
        self.assertEqual(result["reason"], "monitoring AC session outside controller ownership")

    def test_night_schedule_temperature_and_comfort_reasons(self):
        t=T.replace(month=12,hour=1,minute=55)
        c=dict(C,rooms={name:dict(C["rooms"]["Bedroom"],windows=[[420,1260]])
                        for name in ("Bedroom 1","Bedroom 2","Bedroom 3")})
        s=scene(t=t)
        s["rooms"]={n:{"temp":v,"occupied":True} for n,v in zip(c["rooms"],[27.4,27.5,27.9])}
        d=evaluate(s,c,{})
        self.assertEqual(d["reason"],"outside scheduled hours")
        self.assertFalse(d["demand"])
        self.assertIsNone(d["action"])
        s["time"]=t.replace(hour=8).isoformat()
        for room in s["rooms"].values(): room["temp"]=None
        self.assertEqual(evaluate(s,c,{})["reason"],"temperature unavailable")
        for room in s["rooms"].values(): room["temp"]=22
        self.assertEqual(evaluate(s,c,{})["reason"],"within comfort band")

    def test_other_seasons_and_rooms(self):
        for name,month in (("Living",3),("Bedroom",1)):
            s=scene(26,T.replace(month=month,hour=22))
            s["rooms"]={name:dict(temp=26,occupied=True,setpoint=22)}
            d=evaluate(s,C,{})
            self.assertEqual(d["demand"][name]["cool_target"],22)
