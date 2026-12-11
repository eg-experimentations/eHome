from datetime import datetime
import unittest

from custom_components.ehome_history.report import PERTH, day_report


class ReportMetricsTests(unittest.TestCase):
    def test_split_intervals_and_room_coverage(self):
        day = "2026-12-10"
        start = datetime.fromisoformat(day).replace(tzinfo=PERTH).timestamp()
        tariff = dict(cheap_start=9, peak_start=15, peak_end=21, cheap=.09, peak=.54, off=.23, feed=.04)
        samples = [dict(at=start+m*60, power=dict(grid=g), temperatures=t, tariff=tariff, incidents=[])
                   for m,g,t in [(898,3,{"Hall":24}),(903,-2,{"Hall":26}),
                                 (906,None,{"Hall":28}),(909,2,{}),(950,0,{})]]
        report = day_report(day,samples)
        self.assertAlmostEqual(report["periods"]["Super off-peak"]["kwh"],.1)
        self.assertAlmostEqual(report["periods"]["Peak"]["kwh"],.15)
        self.assertAlmostEqual(report["intervals"][-1]["running"],report["cost"]["netCost"])
        self.assertEqual(report["cost"]["coveredMinutes"],8)
        self.assertEqual(report["temperatures"]["Hall"]["minutes"],11)
        self.assertAlmostEqual(report["temperatures"]["Hall"]["mean"],(5*24+3*26+3*28)/11)

    def test_legacy_flat_export_only(self):
        start = datetime(2026,12,10,tzinfo=PERTH).timestamp()
        tariff = dict(cheap_start=9, peak_start=15, peak_end=21, cheap=.2, peak=.2, off=.2, feed=.04)
        samples = [dict(at=start+i*300, power=dict(grid=-3), tariff=tariff, incidents=[]) for i in range(2)]
        report = day_report("2026-12-10",samples)
        self.assertEqual(report["periods"],{"Flat":{"kwh":0,"cost":0}})
        self.assertAlmostEqual(report["cost"]["netCost"],-.01)
        self.assertEqual(report["temperatures"],{})

    def test_critical_peak_straddles_default_boundary_and_preserves_feed_credit(self):
        from custom_components.perth_adviser import critical_peak_schedule
        events = critical_peak_schedule([dict(start="2026-12-10T14:59:00+08:00",
                                             end="2026-12-10T15:04:00+08:00", rate=1.20)])
        start = datetime(2026,12,10,14,57,tzinfo=PERTH).timestamp()
        tariff = dict(cheap_start=9, peak_start=15, peak_end=21, cheap=.09, peak=.54,
                      off=.23, feed=.04, critical_peak_events=events)
        samples = [dict(at=start+minute*60, power=dict(grid=grid), tariff=tariff, incidents=[])
                   for minute,grid in [(0,6),(5,-3),(10,6)]]
        report = day_report("2026-12-10", samples)
        self.assertEqual(report["periods"]["Critical Peak"]["windows"], [[899,904]])
        self.assertEqual(report["periods"]["Peak"]["windows"], [[900,1260]])
        self.assertAlmostEqual(report["periods"]["Critical Peak"]["kwh"],.3)
        self.assertAlmostEqual(report["periods"]["Critical Peak"]["cost"],.36)
        self.assertAlmostEqual(report["cost"]["netCost"],.2*.09+.36-.25*.04)
        self.assertEqual(report["intervals"][-1]["band"],"Peak")
