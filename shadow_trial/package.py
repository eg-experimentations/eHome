"""Build the read-only observer installer with the candidate's pure policy modules."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import sys

HERE = Path(__file__).resolve().parent

def build(output):
    policy = HERE.parent / 'custom_components/perth_adviser'
    with ZipFile(output,'w',ZIP_DEFLATED) as archive:
        archive.write(HERE/'install.py','__main__.py')
        archive.writestr('candidate/__init__.py','')
        archive.write(HERE/'observer.py','candidate/observer.py')
        for name in ('engine','pacing','day_plan','feedback'):
            archive.write(policy/(name+'.py'),'candidate/'+name+'.py')


if __name__=='__main__':
    build(sys.argv[1])
