import json
import unittest
from datetime import timedelta

from test_controller import C, T, decide, plan, scene, stamp


class DeadlinePolicy(unittest.TestCase):
    def setUp(self):
        self.c = C | {"base_kw": [1.0]*24}
        self.cutoff = T.replace(hour=15)
        self.memory = {}

    def sample(self, minutes, *, solar=1., issued=-60, soc=45, sample_time=None,
               pv_issue=None, weather_issue=None, peak_temp=22.):
        t = self.cutoff + timedelta(minutes=minutes)
        s = scene(t=t)
        for hour, row in s["forecast"]["hours"].items():
            row.update(out=peak_temp if stamp(hour).hour==15 else 22.,
                       pv=solar if stamp(hour).hour==15 else 0.)
        def when(offset):
            return (self.cutoff+timedelta(minutes=offset)).isoformat()
        pv_time = issued if pv_issue is None else pv_issue
        out_time = issued if weather_issue is None else weather_issue
        s["forecast"].update(issued=when(min(pv_time,out_time)),
                             issues={"pv":when(pv_time),"out":when(out_time)})
        s.update(soc=soc,telemetry_times={"soc":when(minutes if sample_time is None else sample_time)})
        return decide(s,self.memory,self.c)

    def prime(self):
        self.sample(-15)
        self.sample(-10)

    def test_ordinary_finish_and_no_extension_for_existing_shortfall(self):
        self.prime()
        b=self.sample(-7)["battery"]
        self.assertTrue(b["windows"])
        self.assertEqual(stamp(b["windows"][-1]["end"]),self.cutoff-timedelta(minutes=5))
        for minute in (-5,-1,0,1):
            self.assertEqual(self.sample(minute)["battery"]["windows"],[])

    def test_genuine_solar_revision_and_restart(self):
        self.prime()
        self.memory=json.loads(json.dumps(self.memory))
        for m in (-5,-1):
            b=self.sample(m,solar=0,pv_issue=-5)["battery"]
            self.assertTrue(b["late_forecast_exception"])
            self.assertAlmostEqual(b["grid_kwh"],C["charge_kw"]*(-m)/60)
            self.assertEqual(stamp(b["windows"][-1]["end"]),self.cutoff)
        self.assertEqual(self.sample(0,solar=0,pv_issue=-5)["battery"]["windows"],[])

    def test_nonqualifying_forecasts(self):
        self.prime()
        for kwargs in (dict(pv_issue=-5), dict(solar=0,weather_issue=-5),
                       dict(solar=1.5,pv_issue=-5), dict(solar=.99,pv_issue=-5),
                       dict(solar=0,pv_issue=-180), dict(solar=0,pv_issue=1),
                       dict(soc=44)):
            with self.subTest(kwargs=kwargs):
                b=self.sample(-5,**kwargs)["battery"]
                self.assertFalse(b and b["windows"])

    def test_weather_only_and_revision_withdrawal(self):
        self.prime()
        b=self.sample(-5,peak_temp=12.,weather_issue=-5)["battery"]
        self.assertTrue(b["late_forecast_exception"])
        b=self.sample(-4,peak_temp=22.,weather_issue=-4)["battery"]
        self.assertFalse(b["windows"])

    def test_soc_discharge_limit_with_rounding(self):
        self.prime()
        maximum_pp=100*(self.c["discharge_kw"]/self.c["eta_d"])*5/60/self.c["capacity"]
        floor=45-maximum_pp-self.c["soc_tolerance_pp"]
        self.assertIsNone(self.sample(-5,soc=floor-.01)["battery"])
        self.assertEqual(self.sample(-5,soc=floor)["soc_status"],"verified")

    def test_sudden_drop_rejection_and_recovery(self):
        self.prime()
        for m in (-5,-4):
            d=self.sample(m,solar=0,pv_issue=-5,soc=15)
            self.assertIsNone(d["battery"])
            self.assertIn("physical power",d["soc_status"])
        self.memory=json.loads(json.dumps(self.memory))
        d=self.sample(-3,solar=0,pv_issue=-5,soc=44)
        self.assertTrue(d["battery"]["late_forecast_exception"])

    def test_sample_time_and_cold_start(self):
        first=self.sample(-20)
        self.assertFalse(first["battery"]["windows"])
        self.assertEqual(self.sample(-15,sample_time=-20)["soc_status"],first["soc_status"])
        self.assertIsNone(self.sample(-10,soc=43,sample_time=-19)["battery"])
        self.assertIsNone(self.sample(-10,sample_time=-21)["battery"])
        self.assertEqual(self.sample(-10,soc=42,sample_time=-14)["soc_status"],"verified")
        self.memory.clear()
        self.sample(-5,solar=0,pv_issue=-5)
        self.assertFalse(self.sample(-4,solar=0,pv_issue=-5)["battery"]["windows"])

    def test_crossing_cutoff_and_flat_tariff(self):
        start=self.cutoff-timedelta(seconds=30)
        rows=[(start,.1,0,1,0),(start+timedelta(hours=.1),2,0,4,0)]
        b=plan(start,3,rows,C,late_grid_kwh=1.)
        self.assertAlmostEqual(b["grid_kwh"],C["charge_kw"]/120)
        self.assertEqual(stamp(b["windows"][-1]["end"]),self.cutoff)
        self.assertFalse(plan(start,3,rows,C|{"plan":"A1"},late_grid_kwh=1.)["windows"])
