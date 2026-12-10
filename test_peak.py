import json
import tempfile
import unittest
from pathlib import Path
from datetime import timedelta

from meter_compare import read_meter,simulate
from test_controller import C,T,decide,scene,sim


class PeakPacing(unittest.TestCase):
    def setup_case(self,hour=15,minute=0,temp=25.2,out=25.7,soc=45):
        t=T.replace(hour=hour,minute=minute)
        s=scene(temp,t)
        s.update(soc=soc,forecast=sim.forecast(t,"summer"))
        for v in s["forecast"]["hours"].values():
            v.update(out=out,pv=0)
        m={"soc_sample":{"time":(t-timedelta(minutes=5)).isoformat(),"soc":soc,"status":"verified"}}
        return s,m

    def test_small_miss_can_wait_until_later(self):
        s,m=self.setup_case()
        d=decide(s,m)
        self.assertFalse(d["peak_pacing"]["run"])
        self.assertIsNone(d["action"])
        s,m=self.setup_case(20,45)
        self.assertEqual(decide(s,m)["action"]["mode"],"cool")

    def test_hold_decision_to_next_quarter_and_restart(self):
        s,m=self.setup_case()
        decide(s,m)
        m=json.loads(json.dumps(m))
        s["rooms"]["Living"]["temp"]=26.4
        s["time"]=T.replace(hour=15,minute=5).isoformat()
        self.assertIsNone(decide(s,m)["action"])
        s["time"]=T.replace(hour=15,minute=15).isoformat()
        self.assertEqual(decide(s,m)["action"]["mode"],"cool")

    def test_heat_and_cool_comfort_priority_at_reserve(self):
        for temp,out,expected in [(27,35,"cool"),(18,10,"heat")]:
            s,m=self.setup_case(temp=temp,out=out,soc=12.5)
            d=decide(s,m)
            self.assertEqual(d["action"]["mode"],expected)
            self.assertEqual(d["peak_pacing"]["reason"],"comfort priority")

    def test_manual_hold_and_fallback(self):
        s,m=self.setup_case(temp=27)
        self.assertIsNone(decide(s|{"manual":True},m)["action"])
        for field,value in (("soc",None),("forecast",{})):
            s,m=self.setup_case(temp=27)
            d=decide(s|{field:value},m)
            self.assertEqual(d["action"]["mode"],"cool")
            self.assertIsNone(d["peak_pacing"]["run"])

    def test_peak_end_and_flat_plan(self):
        s,m=self.setup_case(21,temp=27)
        self.assertIsNone(decide(s,m)["peak_pacing"])
        s,m=self.setup_case(temp=27)
        self.assertIsNone(decide(s,m,C|{"plan":"A1"})["peak_pacing"])

    def test_storage_and_temperature_after_first_two_hours(self):
        for min_on, minimum_saving in ((15,.5),(30,.2)):
            results=[]
            for enabled in (False,True):
                s,m=self.setup_case(temp=25.3,out=28,soc=32)
                c=C|{"min_on":min_on,"base_kw":[.5]*24,"pacing":{"enabled":enabled}}
                energy,temp,degree_hours=3.84,25.3,0.
                for i in range(8):
                    s.update(time=(T.replace(hour=15)+timedelta(minutes=15*i)).isoformat(),
                             soc=100*energy/c["capacity"])
                    s["rooms"]["Living"]["temp"]=temp
                    decide(s,m,c)
                    on=m.get("shadow",{}).get("mode")=="cool"
                    energy,*_=sim.flow(energy,0,.5+2*on,.25,0,c)
                    temp+=.25*(.09*(28-temp)-2.6*on)
                    degree_hours+=.25*max(0,temp-25)
                results.append((energy,degree_hours))
            self.assertGreater(results[1][0]-results[0][0],minimum_saving)
            self.assertLess(results[1][1],.15)

    def test_meter_gaps_duplicates_and_missing_values(self):
        header="Date,Time,ANYTIME (KWH),Solar export (Units)\n"
        base="31/12/2025,00:00,1,0\n"
        with tempfile.TemporaryDirectory() as d:
            file=Path(d)/"meter.csv"
            for row in (base,"31/12/2025,01:00,0,0\n","31/12/2025,00:30,,0\n"):
                file.write_text(header+base+row)
                with self.assertRaises(ValueError):
                    read_meter(file)
            file.write_text(header+base+"31/12/2025,00:30,0,0.5\n")
            self.assertEqual(list(read_meter(file).values()),[(1.,0.),(0.,.5)])

    def test_historical_supply_rules_and_bill_reconciliation(self):
        day=T.replace(hour=0)
        meter={day+timedelta(minutes=30*i):(.8,0.) for i in range(48)}
        weather={day+timedelta(hours=i):35. for i in range(24)}
        strict=simulate(meter,weather,0,True,False)
        grid=simulate(meter,weather,0,True,True)
        self.assertAlmostEqual(strict["offpeak_grid_to_hvac_kwh"],0)
        self.assertGreater(grid["offpeak_grid_to_hvac_kwh"],0)
        self.assertLess(grid["degree_hours"],strict["degree_hours"])
        for m in (strict,grid):
            bill=sum(m[p]*C["rates"][p] for p in ("off","cheap","peak"))-m["export"]*C["feed"]
            self.assertAlmostEqual(bill,m["cost"],places=3)
            self.assertLessEqual(m["charge"],m["cheap"])
