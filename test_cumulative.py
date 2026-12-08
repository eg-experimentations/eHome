import unittest
from datetime import date, datetime
from custom_components.ehome_history.report import PERTH
from custom_components.ehome_history.cumulative import cost_rows


class CumulativeTests(unittest.TestCase):
    def test_midnight_credit_and_missing_day(self):
        first=date(2026,1,31)
        start=datetime(2026,1,31,23,55,tzinfo=PERTH).timestamp()
        tariff=dict(off=.23,cheap=.09,peak=.54,feed=.04,cheap_start=9,peak_start=15,peak_end=21)
        samples=[dict(at=start+t,power={"grid":v},tariff=tariff,incidents=[]) for t,v in [(0,2),(360,-1),(660,2)]]
        rows=list(cost_rows(first,date(2026,2,2),samples))
        self.assertEqual([r[2] for r in rows],[5,6,0])
        self.assertAlmostEqual(rows[0][1],2*.23*5/60)
        self.assertAlmostEqual(rows[1][1],(2*.23-.04*5)/60)
        self.assertEqual(rows[2][1],0)
