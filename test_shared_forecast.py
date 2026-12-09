"""Decision-level checks for independent forecasts and a shared AC load projection."""
from datetime import timedelta
from unittest import TestCase

from custom_components.perth_adviser.battery_limits import battery_limits
from test_controller import C, T, decide, scene


class SharedForecast(TestCase):
    def fixture(self, t):
        s=scene(temp=29,t=t)
        s.update(runtime_ledger={"seconds":0,"hour_seconds":0},soc=75)
        for hour in s["forecast"]["hours"].values():
            hour.update(out=33,pv=0)
        return s

    def test_overnight_off_and_provisional_future_window(self):
        t=T.replace(month=12,hour=1,minute=55)
        s=self.fixture(t)
        f=s["forecast"]
        f["issues"]={"out":t.isoformat(),"pv":(t-timedelta(minutes=348)).isoformat()}
        c=dict(C,rooms={"Living":dict(C["rooms"]["Living"],windows=[[420,540]])})
        d=decide(s,c=c)
        self.assertEqual(d["reason"],"outside scheduled hours")
        self.assertIsNone(d["action"])
        self.assertEqual(d["weather_forecast_age_min"],0)
        self.assertEqual(d["solar_forecast_age_min"],348)
        self.assertIsNone(d["battery"])
        self.assertTrue(d["daily_runtime_plan"]["provisional"])
        windows=d["daily_runtime_plan"]["projected_windows"]
        self.assertTrue(windows)
        self.assertGreaterEqual(windows[0]["start"],t.replace(hour=7,minute=0).isoformat())
        f["issues"]["out"],f["issues"]["pv"]=f["issues"]["pv"],f["issues"]["out"]
        self.assertNotIn("projected_windows",decide(s,c=c)["daily_runtime_plan"])

    def test_known_dark_hours_can_be_used_without_pv_feed(self):
        t=T.replace(hour=20)
        s=self.fixture(t)
        f=s["forecast"]
        f["issues"]={"out":t.isoformat(),"pv":None}
        f["issued"]=None
        for row in f["hours"].values():
            row.update(dark=True,pv=9)
        d=decide(s)
        self.assertFalse(d["daily_runtime_plan"]["provisional"])
        self.assertIsNotNone(d["battery"])
        self.assertEqual(d["pv_error_kw"],0)
        f["hours"][t.isoformat()]["dark"]=False
        d=decide(s)
        self.assertIsNone(d["battery"])
        self.assertTrue(d["daily_runtime_plan"]["provisional"])

    def test_moving_room_window_changes_peak_energy_balance(self):
        t=T.replace(hour=14,minute=30)
        s=self.fixture(t)
        results=[]
        for start in (15,22):
            c=dict(C,base_kw=[0.1]*24,rooms={"Living":dict(C["rooms"]["Living"],windows=[[start*60,(start+1)*60]])})
            results.append(decide(s,c=c))
        early,late=results
        peak,after=early["battery"],late["battery"]
        self.assertEqual(peak["ac_load_source"],"projected AC windows")
        self.assertAlmostEqual(peak["estimated_peak_ac_kwh"],sum(w["expected_kwh"] for w in early["daily_runtime_plan"]["projected_windows"]))
        self.assertGreater(peak["estimated_peak_ac_kwh"],after["estimated_peak_ac_kwh"])
        self.assertLess(peak["expected_peak_end_kwh"],after["expected_peak_end_kwh"])
        self.assertGreater(peak["target_kwh"],after["target_kwh"])

    def test_proposed_topup_never_inflates_expected_energy(self):
        s=self.fixture(T)
        c=dict(C,base_kw=[1.5]*24)
        s["soc"]=30
        memory={"soc_sample":{"time":T.isoformat(),"soc":30,"status":"verified"}}
        proposed=decide(s,memory,c)["battery"]
        without=decide(s,{},c)["battery"]
        self.assertGreater(proposed["grid_kwh"],0)
        self.assertGreater(proposed["achievable_kwh"],proposed["projected_kwh"])
        self.assertEqual(without["grid_kwh"],0)
        self.assertEqual(proposed["expected_peak_end_kwh"],without["expected_peak_end_kwh"])

    def test_expected_peak_end_uses_current_household_reserve(self):
        t=T.replace(hour=15)
        s=self.fixture(t)
        s["soc"]=40.
        for percent in (20.,30.):
            c=dict(C,capacity=27.936,reserve_percent=percent,base_kw=[4.]*24)
            c["reserve"]=battery_limits(c)["reserve_kwh"]
            battery=decide(s,c=c)["battery"]
            self.assertAlmostEqual(battery["expected_peak_end_kwh"],27.936*percent/100)
            self.assertEqual(battery["reserve_kwh"],c["reserve"])

    def test_manual_session_and_live_load_reproject(self):
        t=T.replace(hour=19)
        s=self.fixture(t)
        s.update(mode="cool",running_mode="cool",load=2.5)
        first=decide(s)["battery"]
        s["load"]=6.
        second=decide(s)["battery"]
        self.assertEqual(first["ac_load_source"],"manual session estimate")
        self.assertGreater(second["peak_load_kwh"],first["peak_load_kwh"])
