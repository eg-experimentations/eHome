"""Matched counterfactuals using a Synergy half-hour meter export and Perth outdoor history."""
import argparse
import csv
import json
import math
from datetime import datetime, timedelta
from pathlib import Path
from statistics import mean

from replay import C, PERTH, evaluate, flow, occupied, period


def read_meter(path):
    rows={}
    with Path(path).open(encoding="utf-8-sig",newline="") as f:
        for row in csv.DictReader(f):
            t=datetime.strptime(row["Date"]+" "+row["Time"],"%d/%m/%Y %H:%M").replace(tzinfo=PERTH)
            vals=tuple(float(row[k]) for k in ("ANYTIME (KWH)","Solar export (Units)"))
            if t in rows or t.minute not in (0,30) or not all(math.isfinite(v) and v>=0 for v in vals):
                raise ValueError(f"Invalid meter interval at {t}")
            rows[t]=vals
    times=sorted(rows)
    if not times or any(b-a!=timedelta(minutes=30) for a,b in zip(times,times[1:])):
        raise ValueError("Meter data empty or missing intervals")
    return rows


def simulate(meter, weather, share, paced, offpeak_grid, scheduled=True):
    first=min(meter)
    end=max(meter)+timedelta(minutes=30)
    c=dict(C,pacing=dict(C.get("pacing",{}),enabled=paced))
    mem={}
    temps=dict.fromkeys(c["rooms"],22.)
    e=initial=c["capacity"]/2
    mode,zones="off",[]
    switched=first-timedelta(hours=1)
    m=dict(cost=0.,cheap=0.,peak=0.,off=0.,export=0.,charge=0.,degree_hours=0.,
           peak_degree_hours=0.,occupied_hours=0.,runtime=0.,max_delta_c=0.,depleted_by_17_days=0,
           offpeak_grid_to_hvac_kwh=0.)
    energy17=[]
    depleted=False
    t=first
    while t<end:
        hour=t.replace(minute=0)
        half=t.replace(minute=30*(t.minute//30))
        if t==hour:
            # Predict from yesterday's same hour. Only current outdoor temperature
            # and past meter/temperature data are available to the decision engine.
            profile=list(C["base_kw"])
            forecast={}
            for i in range(24):
                future=hour+timedelta(hours=i)
                past=future-timedelta(days=1)
                values=[meter[k] for k in (past,past+timedelta(minutes=30)) if k< t and k in meter]
                predicted_pv=sum(v[1] for v in values) if len(values)==2 else 0.
                if len(values)==2:
                    profile[future.hour]=sum(v[0] for v in values)*(1-share)
                forecast[future.isoformat()]=dict(out=weather.get(past,weather[hour]) if i else weather[hour],
                                                   pv=predicted_pv)
            c["base_kw"]=profile
        boundary=min(end,half+timedelta(minutes=30),t.replace(minute=t.minute//15*15)+timedelta(minutes=15))
        finish=hour.replace(hour=c["peak_start"])-timedelta(minutes=5)
        if t<finish<boundary:
            boundary=finish
        hours=(boundary-t).total_seconds()/3600
        imp_meter,exp_meter=meter[half]
        base,pv=2*imp_meter*(1-share),2*exp_meter
        prior=meter.get(half-timedelta(minutes=30))
        s=dict(time=t.isoformat(),soc=100*e/c["capacity"],mode=mode,sim_owned=True,
               running_mode=mode,active_rooms=zones,load=2*prior[0]*(1-share)+(c["hvac_kw"] if mode!="off" else 0) if prior else None,
               pv=2*prior[1] if prior else None,forecast=dict(issued=hour.isoformat(),hours=forecast),
               rooms={n:{"temp":v} for n,v in temps.items()})
        d=evaluate(s,c,mem)
        desired=mem.get("shadow",{"mode":"off","zones":[]})
        wanted,active=desired["mode"],desired["zones"]
        p=period(t,c)
        ask=0.
        if scheduled and d["battery"]:
            for w in d["battery"]["windows"]:
                a,b=(datetime.fromisoformat(w[k]) for k in ("start","end"))
                seconds=max(0,(min(b,boundary)-max(a,t)).total_seconds())
                ask+=w["grid_kwh"]*seconds/(b-a).total_seconds()
        restricted=p=="peak" or (p=="off" and not offpeak_grid)
        # Ordinary house load has first call on battery output. Compare equal
        # dispatch intervals; grid can still supply the non-HVAC load.
        available=min(c["discharge_kw"],max(0,e-c["reserve"])*c["eta_d"]/hours)+pv-base
        if restricted and available+1e-8<c["hvac_kw"]:
            wanted,active="off",[]
        if mode=="off" and (t-switched).total_seconds()<60*c["min_off"]:
            wanted,active="off",[]
        if mode!=wanted:
            switched=t
        mode,zones=wanted,active
        on=mode!="off"
        if t.hour==15 and t.minute==0:
            depleted=False
        if p=="off":
            base_import=flow(e,pv,base,hours,0,c)[1]
        e,imp,exp,charge=flow(e,pv,base+on*c["hvac_kw"],hours,ask,c)
        if p=="off":
            m["offpeak_grid_to_hvac_kwh"]+=imp-base_import
        if p=="peak" and boundary.hour<=17 and boundary<=hour.replace(hour=17):
            depleted |= e<=c["reserve"]+1e-6
        if boundary.hour==17 and boundary.minute==0:
            energy17.append(e)
            m["depleted_by_17_days"]+=int(depleted)
        m[p]+=imp
        m["export"]+=exp
        m["charge"]+=charge
        m["runtime"]+=hours*on
        m["cost"]+=imp*c["rates"][p]-exp*c["feed"]
        for n,r in c["rooms"].items():
            old=temps[n]
            drive=(3 if mode=="heat" else -3)/len(zones) if on and n in zones else 0.
            temps[n]+=hours*(.092*(weather[hour]-old)+drive)
            if occupied(r,t):
                lo,hi=r["band"]
                misses=[max(0,lo-v,v-hi) for v in (old,temps[n])]
                dh=hours*mean(misses)
                m["degree_hours"]+=dh
                m["peak_degree_hours"]+=dh if p=="peak" else 0.
                m["occupied_hours"]+=hours
                m["max_delta_c"]=max(m["max_delta_c"],*misses)
        t=boundary
    m.update(end_kwh=e,adjusted_cost=m["cost"]+(initial-e)*c["eta_d"]*c["rates"]["off"],
             mean_delta_c=m["degree_hours"]/m["occupied_hours"],mean_17_kwh=mean(energy17))
    return {k:round(v,4) for k,v in m.items()}


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("meter")
    parser.add_argument("weather",help="Open-Meteo hourly temperature_2m JSON in Perth time")
    parser.add_argument("--share",type=float,default=.25)
    args=parser.parse_args()
    if not 0<=args.share<=1:
        parser.error("--share must be between 0 and 1")
    meter=read_meter(args.meter)
    hourly=json.loads(Path(args.weather).read_text(encoding="utf-8-sig"))["hourly"]
    weather={datetime.fromisoformat(k).replace(tzinfo=PERTH):float(v)
             for k,v in zip(hourly["time"],hourly["temperature_2m"],strict=True)}
    observed={p:sum(v[0] for k,v in meter.items() if period(k,C)==p) for p in ("cheap","peak","off")}
    observed["export"]=sum(v[1] for v in meter.values())
    observed["cost"]=sum(observed[p]*C["rates"][p] for p in ("cheap","peak","off"))-observed["export"]*C["feed"]
    print(json.dumps(dict(measured=observed,intervals=len(meter))),flush=True)
    for label,paced,fallback,scheduled in [("unpaced_offpeak_grid",False,True,True),
            ("paced_stored_only",True,False,True),("paced_offpeak_grid",True,True,True),
            ("paced_no_grid_topup",True,True,False)]:
        print(json.dumps(dict(policy=label,**simulate(meter,weather,args.share,paced,fallback,scheduled))),flush=True)
