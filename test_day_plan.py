from datetime import timedelta
from unittest import TestCase
from custom_components.perth_adviser.day_plan import allocate
from custom_components.perth_adviser.engine import evaluate
from custom_components.perth_adviser.runtime import account
from test_controller import C, T, scene


class DayPlan(TestCase):
    def test_keep_time_for_bedroom_and_release_it_at_night(self):
        budget={"seconds":400*60,"hour_seconds":0}
        s=scene(17)
        s["runtime_ledger"]=budget
        d=evaluate(s,C,{})
        self.assertIsNone(d["action"])
        self.assertTrue(d["daily_runtime_plan"]["deferred"])
        self.assertGreaterEqual(d["daily_runtime_plan"]["protected_minutes"],C["min_on"])
        night=T.replace(hour=23)
        s=scene(17,t=night)
        s["rooms"]={"Bedroom":{"temp":16,"occupied":True}}
        s["runtime_ledger"]=budget
        d=evaluate(s,C,{})
        self.assertEqual(d["action"]["zones"],["Bedroom"])
        self.assertEqual(d["daily_runtime_plan"]["protected_minutes"],0)

    def test_future_windows_available_even_when_no_current_call(self):
        s=scene(23)
        s["runtime_ledger"]={"seconds":0,"hour_seconds":0}
        for row in s["forecast"]["hours"].values():
            row.update(out=40,pv=3)
        decision=evaluate(s,C,{})
        self.assertIsNone(decision["action"])
        windows=decision["daily_runtime_plan"]["projected_windows"]
        self.assertTrue(windows)
        for window in windows:
            self.assertGreater(window["start"],T.isoformat())
            self.assertGreater(window["end"],window["start"])
            self.assertEqual(window["zones"],["Living"])
            self.assertEqual(window["mode"],"cool")
        s["runtime_ledger"]["seconds"]=7*3600
        self.assertEqual(evaluate(s,C,{})["daily_runtime_plan"]["projected_windows"],[])

    def test_hourly_spending_survives_restart_and_rolls_over(self):
        state={}
        account(state,T,"heat",T)
        checkpoint=account(state,T+timedelta(minutes=40),"heat",T)
        restored={"aircon_runtime":dict(checkpoint)}
        post=account(restored,T+timedelta(minutes=75),"off",T+timedelta(minutes=70))
        self.assertEqual(post["hour_seconds"],600)
        self.assertEqual(post["seconds"],4200)

    def test_forecast_fallback_and_manual_hold(self):
        s=scene(17)
        s.update(runtime_ledger={"seconds":0,"hour_seconds":0},forecast={})
        d=evaluate(s,C,{})
        self.assertEqual(d["daily_runtime_plan"]["method"],"hourly allocation")
        self.assertNotIn("projected_windows",d["daily_runtime_plan"])
        self.assertEqual(d["action"]["mode"],"heat")
        s["manual"]=True
        d=evaluate(s,C,{})
        self.assertIsNone(d["daily_runtime_plan"])
        self.assertIsNone(d["action"])

    def test_cost_and_forecast_shift_hourly_allowance(self):
        s=scene(22)
        s.update(runtime_forecast_age=0)
        for row in s["forecast"]["hours"].values():
            row.update(out=33,pv=0)
        ledger={"seconds":300*60,"hour_seconds":0}
        def allowance():
            return allocate(T,s,C,ledger,{},[])["hourly_allowance_minutes"]
        base=allowance()
        s["forecast"]["hours"][T.isoformat()]["pv"]=5
        self.assertGreater(allowance(),base)
        for key,row in s["forecast"]["hours"].items():
            if key!=T.isoformat(): row["out"]=43
        self.assertLess(allowance(),base)
