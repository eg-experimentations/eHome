import unittest
from datetime import datetime, timedelta
from custom_components.ehome_history.report import PERTH, day_report


class HistoryTests(unittest.TestCase):
    def report(self, samples):
        midnight = datetime(2026,12,8,tzinfo=PERTH)
        tariff = dict(cheap_start=9,peak_start=15,peak_end=21,cheap=.09,peak=.54,off=.23,feed=.04)
        records = [dict(at=int((midnight+timedelta(minutes=m)).timestamp()),power={"grid":v},
                        incidents=["example"] if m==901 else [],tariff=tariff) for m,v in samples]
        return day_report("2026-12-08",records)

    def test_day_clipping_tariff_split_exports_and_incidents(self):
        report=self.report([(-2,1),(3,None),(899,3),(901,-2),(906,2)])
        self.assertAlmostEqual(report["cost"]["importCost"],(.23*3+3*(.09+.54))/60)
        self.assertAlmostEqual(report["cost"]["exportCredit"],2*.04*5/60)
        self.assertEqual(report["cost"]["coveredMinutes"],10)
        self.assertEqual(len(report["samples"]),4)
        self.assertEqual(len(report["incidents"]),1)

    def test_gap_is_unknown_and_empty_date_is_valid(self):
        self.assertEqual(self.report([(12,5),(60,2)])["cost"]["coveredMinutes"],0)
        self.assertEqual(self.report([])["samples"],[])
