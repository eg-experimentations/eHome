import unittest
from datetime import timedelta
from custom_components.perth_adviser.engine import stamp
from custom_components.perth_adviser.runtime import account


class RuntimeLedger(unittest.TestCase):
    def test_midnight_and_restart_in_same_session(self):
        memory={}
        start=stamp("2026-12-08T23:30:00+08:00")
        account(memory,start,"heat",start)
        saved={"aircon_runtime":dict(account(memory,start+timedelta(minutes=20),"heat",start))}
        ledger=account(saved,start+timedelta(minutes=45),"heat",start)
        self.assertEqual(ledger["date"],"2026-12-09")
        self.assertEqual(ledger["seconds"],15*60)

    def test_multiple_modes_and_observed_stop(self):
        memory={}
        start=stamp("2026-12-08T12:00:00+08:00")
        account(memory,start,"heat",start-timedelta(hours=1))
        account(memory,start+timedelta(hours=2),"off",start+timedelta(minutes=20))
        ledger=account(memory,start+timedelta(hours=3),"cool",start+timedelta(hours=2))
        self.assertEqual(ledger["seconds"],140*60)
