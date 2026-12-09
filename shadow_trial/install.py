"""Executed from the self-contained Pi shadow trial zipapp."""
import argparse
import os
import tempfile
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile
import sys

BEFORE = '            d=await hass.async_add_executor_job(evaluate,planning_snapshot,decision_config,working)'
AFTER = '            hass.bus.async_fire("perth_household_decision",d)'
SEED = '''            trial_snapshot, trial_config = deepcopy(planning_snapshot), deepcopy(decision_config)
            trial_inputs = {k:deepcopy(working[k]) for k in ("shadow","controls","switch","review_at","override_until") if k in working}
'''
MARK = '            # eHome shadow observer'
def hook(package):
    return f'''{MARK}
            try:
                from .{package}.observer import submit
                submit(hass, trial_snapshot, trial_config, trial_inputs, d)
            except Exception:
                _LOG.exception("Shadow observer unavailable")
            # end eHome shadow observer
'''


def update(root, archive, remove=False):
    target = root / "custom_components/perth_adviser/__init__.py"
    source = target.read_text()
    if source.count(BEFORE)!=1 or source.count(AFTER)!=1:
        raise ValueError("Unrecognised installed controller. No files changed.")
    original = source
    if MARK in source:
        start = source.index(MARK)
        stop = source.index('            # end eHome shadow observer\n', start) + len('            # end eHome shadow observer\n')
        source = source[:start] + source[stop:]
        source = source.replace(SEED, '', 1)
    if not remove:
        files = {n.split('/')[1]:archive.read(n) for n in archive.namelist() if n.startswith('candidate/')}
        digest = sha256()
        for name,data in sorted(files.items()):
            compile(data,name,'exec')
            digest.update(name.encode()+data)
        package = '_shadow_'+digest.hexdigest()[:12]
        directory = target.parent/package
        directory.mkdir(exist_ok=True)
        for name,data in files.items():
            path = directory/name
            if path.exists() and path.read_bytes()!=data:
                raise ValueError("Existing shadow package differs")
            if not path.exists():
                path.write_bytes(data)
        source = source.replace(BEFORE, SEED+BEFORE).replace(AFTER, AFTER+'\n'+hook(package).rstrip('\n'))
    compile(source,str(target),'exec')
    if source!=original:
        with tempfile.NamedTemporaryFile(dir=target.parent,delete=False) as tmp:
            tmp.write(source.encode())
        os.chmod(tmp.name,target.stat().st_mode & 0o7777)
        os.replace(tmp.name,target)
    print("Shadow observer detached." if remove else "Shadow observer installed.")
    print("Restart Home Assistant to apply.")


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--config',type=Path,default=Path('/config'))
    parser.add_argument('--remove',action='store_true')
    args=parser.parse_args()
    with ZipFile(sys.argv[0]) as archive:
        update(args.config,archive,args.remove)
