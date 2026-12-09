"""Run from the controller directory with Python 3.11+."""
import argparse
import json
import math
from datetime import datetime, timedelta
from pathlib import Path
from statistics import mean
from custom_components.perth_adviser.engine import PERTH, evaluate, flow, occupied, period

from custom_components.perth_adviser.battery_limits import battery_limits

ROOT = Path(__file__).resolve().parent
C = json.loads((ROOT/"settings.json").read_text())
C["reserve"] = battery_limits(C)["reserve_kwh"]
SCENARIOS = {"summer": (1,31,7,6), "winter": (7,10,4,1.4), "mild": (10,22,1,4)}


def climate(h, scenario):
    _,mid,amplitude,solar = SCENARIOS[scenario]
    return (mid+amplitude*math.cos((h-15)*math.pi/12),
            solar*max(0,math.sin((h-6)*math.pi/12)) if 6<h<18 else 0)


def forecast(t,scenario):
    issued = t.replace(minute=0,second=0,microsecond=0)
    hours = {}
    for i in range(25):
        at = issued+timedelta(hours=i)
        out,pv = climate(at.hour+0.5,scenario)
        hours[at.isoformat()] = dict(out=out+0.7,pv=pv*(1.15 if issued.hour<12 else .94))
    return dict(issued=issued.isoformat(),hours=hours)


def actual(t,scenario):
    h = t.hour+t.minute/60
    out,pv = climate(h+.125,scenario)
    shock = math.sin(t.day*3+h*1.5)
    return out+shock*.8,pv*(.26 if 10<=h<11.5 else .95),C["base_kw"][t.hour]+.08*shock


def thermostat(t,rooms,mode,last,zones):
    votes = []
    for name,r in C["rooms"].items():
        if occupied(r,t):
            lo,hi = r["band"]
            temp = rooms[name]
            if temp<lo or (mode=="heat" and temp<lo+C["hysteresis"]):
                votes.append((r["priority"],name,"heat"))
            elif temp>hi or (mode=="cool" and temp>hi-C["hysteresis"]):
                votes.append((r["priority"],name,"cool"))
    votes.sort(reverse=True)
    wanted = votes[0][2] if votes else "off"
    if mode!="off" and wanted not in (mode,"off"):
        wanted="off"
    if wanted!=mode and (t-last).total_seconds()<60*C["min_off" if mode=="off" else "min_on"]:
        return mode,zones
    return wanted,[name for _,name,m in votes if m==wanted]


def replay(scenario, policy, samples=None):
    start = datetime(2026,SCENARIOS[scenario][0],10,tzinfo=PERTH)
    rooms = dict.fromkeys(C["rooms"],22.)
    e = initial = C["capacity"]/2
    mode,zones,last = "off",[],start-timedelta(hours=1)
    memory = {}
    m = dict(cheap=0.,peak=0.,off=0.,export=0.,cost=0.,runtime=0.,starts=0,
             discomfort=0.,topup=0.,heat_h=0.,cool_h=0.)
    errors,peak_estimates,first_starts = [],[],[]
    t = start
    previous_net = None
    while t < start+timedelta(days=2):
        nxt = t+timedelta(minutes=15)
        if t.hour == C["peak_start"]-1 and t.minute >= 45:
            nxt = t.replace(minute=55) if t.minute < 55 else t+timedelta(minutes=1)
        dt = (nxt-t).total_seconds()/3600
        out,pv,base = actual(t,scenario)
        if t.hour==15 and t.minute==0:
            errors.append(abs(e-pred)*100/C["capacity"])
        s = dict(time=t.isoformat(),mode=mode,sim_owned=True,soc=e*100/C["capacity"],pv=pv,
                 load=base+C["hvac_kw"]*(mode!="off"),running_mode=mode,active_rooms=zones,
                 rooms={n:{"temp":v} for n,v in rooms.items()},forecast=forecast(t,scenario),
                 myzone_capable=True)
        if previous_net is not None:
            s["previous_net_kw"]=previous_net
        d = evaluate(s,C,memory)
        b = d["battery"]
        if samples is not None and t.hour==9 and t.minute==0:
            samples.append(d)
        if t.hour==9 and t.minute==0:
            pred = b["achievable_kwh" if policy=="adviser" else "projected_kwh"]
            peak_estimates.append(b["peak_load_kwh"])
        ask=0
        if policy=="adviser":
            action=d["action"]
            wanted,active=(action["mode"],action["zones"]) if action else (mode,zones)
            if b:
                # Integrate the overlap with this simulated dispatch interval.
                for w in b["windows"]:
                    a,z=map(datetime.fromisoformat,(w["start"],w["end"]))
                    overlap=max(0,(min(z,nxt)-max(a,t)).total_seconds())
                    ask+=w["grid_kwh"]*overlap/(z-a).total_seconds()
        else:
            wanted,active=thermostat(t,rooms,mode,last,zones)
        if wanted!=mode:
            last=t
            if wanted!="off":
                m["starts"]+=1
                if not first_starts or first_starts[-1][:10]!=t.date().isoformat():
                    first_starts.append(t.isoformat())
        mode,zones=wanted,active
        running=mode!="off"
        m["runtime"]+=dt*running
        if running:
            m[mode+"_h"]+=dt
        e,imp,exp,charge=flow(e,pv,base+C["hvac_kw"]*running,dt,ask,C)
        previous_net=base+C["hvac_kw"]*running-pv
        p=period(t,C)
        m[p]+=imp
        m["export"]+=exp
        m["topup"]+=charge
        m["cost"]+=imp*C["rates"][p]-exp*C["feed"]
        for n,r in C["rooms"].items():
            old=rooms[n]
            rooms[n]+=dt*((out-old)*.092 + ((3.0 if mode=="heat" else -3.0)/max(1,len(zones)) if n in zones else 0))
            if occupied(r,t):
                lo,hi=r["band"]
                m["discomfort"]+=dt/2*sum(max(lo-v,v-hi,0) for v in (old,rooms[n]))
        t = nxt
    m.update(end=e,adjusted=m["cost"]+(initial-e)*C["eta_d"]*C["rates"]["off"],
             soc_mae_pp=mean(errors),peak_forecast_kwh=mean(peak_estimates))
    return {**{k:round(v,3) for k,v in m.items()},"first_starts":first_starts}


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("scenario",choices=[*SCENARIOS,"all"])
    args=parser.parse_args()
    for name in SCENARIOS if args.scenario=="all" else [args.scenario]:
        for policy in ("baseline","adviser"):
            print(json.dumps(dict(scenario=name,policy=policy,**replay(name,policy))))

