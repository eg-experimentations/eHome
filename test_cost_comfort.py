import unittest
from datetime import timedelta

from custom_components.perth_adviser import feedback
from custom_components.perth_adviser.day_plan import preferred
from custom_components.perth_adviser.engine import evaluate
from test_controller import C,T,scene


class CostComfort(unittest.TestCase):
    def test_cost_only_breaks_close_comfort_choices(self):
        def plan(discomfort,cost):
            return dict(comfort=discomfort,cost=cost,starts=1)
        a,b,c=plan(.5,2),plan(.55,1),plan(1,0)
        self.assertIs(preferred([a,b,c]),b)

    def test_report_only_scheduled_rooms_with_unserved_demand(self):
        s=scene(34)
        s["runtime_ledger"]=dict(seconds=7*3600,hour_seconds=0)
        cfg=dict(C,rooms={"Living":dict(C["rooms"]["Living"],windows=[[540,600]]),
                          "Bedroom":dict(C["rooms"]["Bedroom"],windows=[])})
        for row in s["forecast"]["hours"].values():
            row.update(out=40,pv=1)
        plan=evaluate(s,cfg,{})["daily_runtime_plan"]
        self.assertEqual(set(plan["budget_risk"]),{"Living"})
        self.assertGreater(plan["budget_risk"]["Living"]["worst_c"],0)
        self.assertLessEqual(plan["budget_risk"]["Living"]["minutes"],60)
        s["runtime_ledger"]["seconds"]=0
        self.assertEqual(evaluate(s,cfg,{})["daily_runtime_plan"]["budget_risk"],{})

    def test_profiles_require_completed_hours_and_validate_on_later_day(self):
        state={}
        cfg=dict(C,base_kw=[1.]*24)
        for day in range(4):
            start=T.replace(hour=8)+timedelta(days=day)
            for minute in [55,*range(60,125,5)]:
                t=start+timedelta(minutes=minute)
                hours={(start+timedelta(hours=h)).isoformat():dict(pv=4.) for h in range(3)}
                s=dict(forecast=dict(hours=hours),pv=2.,load=1.5,mode="off",running_mode="off",
                       telemetry_times=dict(load=t.isoformat(),pv=t.isoformat()))
                base,factors=feedback.calibrate_profiles(t,s,cfg,state)
            if day<3:
                self.assertEqual(factors,{})
        self.assertGreater(base[9],1.)
        self.assertLess(factors["pv/9"],1.)
        self.assertEqual(feedback.validated([.5,.5,.5,1.1],1.),1.)

    def test_recovery_requires_verified_cycles_for_exact_combination(self):
        state={}
        for i in range(4):
            for minutes,mode in [(0,"off"),(5,"cool"),(15,"cool"),(25,"off")]:
                t=T+timedelta(hours=i,minutes=minutes)
                s=dict(rooms={n:dict(temp=27-max(0,minutes-5)/60) for n in ("A","B")},
                       running_mode=mode,active_rooms=["B","A"] if mode=="cool" else [])
                feedback.observe_group(t,s,C,state)
        self.assertLess(feedback.group_recovery(state,["A","B"],"cool",3),3)
        self.assertEqual(feedback.group_recovery(state,["A"],"cool",3),3)
