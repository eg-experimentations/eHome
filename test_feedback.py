import json
import unittest
from datetime import timedelta
from types import SimpleNamespace
from custom_components.perth_adviser.adapter import snapshot
from replay import ROOT

from test_controller import C, T, scene, decide


class FeedbackTests(unittest.TestCase):
    config = C | {"base_kw":[.8]*24}

    def test_contact_and_activity_mapping(self):
        mapping=json.loads((ROOT/"mapping.json").read_text())
        mapping.update(system="test.unit",feedback_contacts=["test.door"])
        for name in mapping["rooms"]:
            mapping["rooms"][name]["active_zone"]="test."+name
        def obj(v,**attrs):
            return SimpleNamespace(state=v,attributes=attrs,last_changed=T,last_updated=T)
        states={"test.unit":obj("heat",hvac_action="idle"),"test.Living":obj("on"),
                "test.Bedroom":obj("off"),"test.door":obj("off")}
        def read():
            return snapshot(T,states.get,mapping,C,[],None)
        self.assertEqual(read()["running_mode"],"off")
        states["test.unit"]=obj("heat",hvac_action="heating")
        self.assertEqual(read()["running_mode"],"heat")
        self.assertEqual(read()["active_rooms"],["Living"])
        self.assertFalse(read()["contact_bad"])
        self.assertEqual(read()["contact_changed"],T.timestamp())
        for v in ("on","unavailable"):
            states["test.door"]=obj(v)
            self.assertTrue(read()["contact_bad"])

    def test_archive_uses_room_damper_when_activity_sensor_unmapped(self):
        mapping=json.loads((ROOT/"mapping.json").read_text())
        mapping["system"]="climate.system"
        for n in mapping["rooms"]:
            mapping["rooms"][n]["climate"]="climate."+n
        def state(v,**attrs):
            return SimpleNamespace(state=v,attributes=attrs,last_changed=T,last_updated=T)
        states={"climate.system":state("cool",hvac_action="cooling"),
                "climate.Living":state("heat_cool"),"climate.Bedroom":state("off")}
        def read():
            return snapshot(T,states.get,mapping,C,[],None)
        s=read()
        self.assertEqual(s["zone_observations"],{"Living":"open","Bedroom":"closed"})
        self.assertEqual(s["active_rooms"],[])
        mapping["rooms"]["Living"]["active_zone"]="sensor.explicit_but_unavailable"
        self.assertIsNone(read()["zone_observations"]["Living"])

    def reading(self,t,load=.8):
        s=scene(t=t)
        s.update(pv=0.,soc=52.,load=load,running_mode="off",active_rooms=[])
        for row in s["forecast"]["hours"].values():
            row.update(out=22.,pv=0.)
        return s

    def evening(self, day, load, memory, disturbed=False,missing=False):
        start=T.replace(hour=15)+timedelta(days=day)
        for m in [-20,-15,*range(0,361,15)]:
            s=self.reading(start+timedelta(minutes=m),load)
            if m==90:
                s.update(contact_bad=disturbed,load=None if missing else load)
            d=decide(s,memory,self.config)
            if m==-15:
                before=d["battery"]
        return before,d["feedback"]

    def test_adjusts_peak_targets_and_actual_topup_in_both_directions(self):
        for load in (.6,1.0):
            mem={}
            first,_=self.evening(0,load,mem)
            self.evening(1,load,mem)
            _,third=self.evening(2,load,mem)
            fourth,f=self.evening(3,load,json.loads(json.dumps(mem)))
            outcome=f["last_peak"]
            self.assertAlmostEqual(outcome["plan_error_kwh"],0,places=6)
            self.assertAlmostEqual(outcome["start_kwh"],6.24)
            self.assertEqual(f["counts"]["peak/mild"],4)
            self.assertGreater(abs(third["last_peak"]["plan_error_kwh"]),1.)
            self.assertGreater((fourth["target_kwh"]-first["target_kwh"])*(load-.8),0)
            self.assertGreater((fourth["grid_kwh"]-first["grid_kwh"])*(load-.8),0)

    def test_extreme_evening_and_bad_coverage(self):
        mem={}
        for day,load in enumerate([1.,4.,1.]):
            self.evening(day,load,mem)
        _,d=self.evening(3,1.,mem,disturbed=True)
        self.assertEqual(d["counts"]["peak/mild"],3)
        self.assertAlmostEqual(d["peak_adjustment_kwh"],1.2/self.config["eta_d"])
        self.assertIn("contact",d["last_peak"]["excluded"])
        _,d=self.evening(4,1.,mem,missing=True)
        self.assertEqual(d["counts"]["peak/mild"],3)
        self.assertIn("coverage",d["last_peak"]["excluded"])

    def test_measured_cycles_change_duration_and_ignore_door_exception(self):
        mem={}
        key="cycle/Living/heat"
        for i,rate in enumerate([1.4,1.4,5.,.15,1.4]):
            start=T+timedelta(hours=i)
            for minutes,mode in ((0,"off"),(5,"heat"),(15,"heat"),(25,"off")):
                s=self.reading(start+timedelta(minutes=minutes))
                s.update(running_mode=mode,active_rooms=["Living"] if mode=="heat" else [])
                s["rooms"]["Living"]["temp"]=20.+max(0,minutes-5)*rate/60
                if i==3 and minutes==25:
                    s["contact_changed"]=(start+timedelta(minutes=12)).timestamp()
                d=decide(s,mem,self.config)
            if i==3:
                self.assertEqual(d["feedback"]["counts"][key],3)
                self.assertIn("contact",d["feedback"]["last_cycle"]["excluded"])
        t=T+timedelta(hours=5)
        s=self.reading(t)
        s["rooms"]["Living"]["temp"]=19.7
        clean=decide(s,{},self.config)
        learned=decide(s,json.loads(json.dumps(mem)),self.config)
        self.assertAlmostEqual(learned["feedback"]["recovery_c_h"],1.4)
        self.assertGreater(learned["reassess_minutes"],clean["reassess_minutes"])

    def test_unexecuted_advice_never_counts_as_a_cycle(self):
        mem={}
        for i in range(12):
            s=self.reading(T+timedelta(minutes=5*i))
            s["rooms"]["Living"]["temp"]=18.
            result=decide(s,mem,self.config)
        self.assertEqual(result["feedback"]["counts"],{})
