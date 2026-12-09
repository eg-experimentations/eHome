import asyncio
import importlib
import sys
import tempfile
import unittest
from copy import deepcopy
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock, Mock, patch
from zipfile import ZipFile

from shadow_trial.install import update
from shadow_trial.package import build
from test_controller import C,T,scene


class ShadowTrial(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.root = root
        self.directory = root/"custom_components/perth_adviser"
        self.directory.mkdir(parents=True)
        self.entry = self.directory/"__init__.py"
        self.original = Path("custom_components/perth_adviser/__init__.py").read_bytes()
        self.entry.write_bytes(self.original)
        build(root/"trial.pyz")
        self.archive = self.enterContext(ZipFile(root/"trial.pyz"))
        update(root,self.archive)
        sys.path.insert(0,str(self.directory))
        self.addCleanup(sys.path.remove,str(self.directory))
        self.observer = importlib.import_module(next(self.directory.glob("_shadow_*")).name+".observer")

    def test_install_twice_then_remove(self):
        once = self.entry.read_bytes()
        update(self.root,self.archive)
        self.assertEqual(once,self.entry.read_bytes())
        update(self.root,self.archive,True)
        self.assertEqual(self.entry.read_bytes(), self.original)

    def test_compare_isolated_and_persistent(self):
        s=scene(28)
        s.update(runtime_ledger=dict(seconds=0,hour_seconds=0),grid=1.)
        inputs=deepcopy(s)
        incumbent=dict(action=None,reason="monitoring")
        state={}
        d=self.observer.compare(s,C,{},incumbent,state)
        self.assertEqual(s,inputs)
        self.assertIsNone(incumbent["action"])
        self.assertEqual(d["candidate_request"]["mode"],"cool")
        self.assertIsNone(self.observer.compare(s,C,{},incumbent,state))
        s["time"]=(T+timedelta(minutes=5)).isoformat()
        d=self.observer.compare(s,C,{},incumbent,state)
        day=d["daily_observations"][T.date().isoformat()]
        self.assertEqual(day["polls"],2)
        self.assertEqual(day["grid_minutes"],5)
        self.assertEqual(day["rooms"]["Living"]["outside_minutes"],5)
        self.assertNotIn("shadow",state["learning"])
        s["time"]=(T+timedelta(minutes=25)).isoformat()
        self.observer.compare(s,C,{},incumbent,state)
        self.assertEqual(day["grid_minutes"],5)

    async def test_observer_failure_does_not_access_services_or_change_control(self):
        store=NS(async_load=AsyncMock(return_value={}),async_save=AsyncMock())
        states=Mock()
        tasks=[]
        hass=NS(data={},states=states,async_add_executor_job=AsyncMock(side_effect=RuntimeError("trial")),
                async_create_task=lambda coro:tasks.append(asyncio.create_task(coro)))
        with patch.dict(sys.modules,{"homeassistant.helpers.storage":NS(Store=lambda *a:store)}):
            with self.assertLogs(level="ERROR"):
                self.observer.submit(hass,{"time":T.isoformat()}, {}, {}, {})
                await tasks[0]
        store.async_save.assert_not_awaited()
        self.assertFalse(hass.data[self.observer.KEY]["busy"])
        self.assertEqual(states.async_set.call_args.args[:2],(self.observer.SENSOR,"comparison error"))
