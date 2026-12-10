"""Compare one run and one pause, projecting occupied comfort and storage to peak end."""
from datetime import timedelta


def choose(t, s, c, demands, wanted, soc, recovery, anchor, rows, dispatch, occupied):
    from .engine import room_call, driven_temperature, thermostat_duty
    end=t.replace(hour=c["peak_end"],minute=0,second=0,microsecond=0)
    start_energy=soc*c["capacity"]/100
    cfg=c.get("pacing",{})
    leak=cfg.get("thermal_leak_per_hour",.09)
    limit=cfg.get("comfort_priority_c",.9)
    direction=1 if wanted["mode"]=="heat" else -1
    room=wanted["zones"][0]
    band=demands[room]["band"]
    schedule=[]
    for at,dt,pv,base,_ in rows:
        key=at.replace(minute=0,second=0,microsecond=0).isoformat()
        schedule.append((at,dt,pv,base,s["forecast"]["hours"][key]["out"]))

    def project(first_run):
        energy=start_energy
        temps={n:v["temp"] for n,v in s["rooms"].items()
               if n in c["rooms"] and isinstance(v.get("temp"),(int,float))}
        discomfort=imports=early_deficit=0.
        first_miss=0.
        quarter=t.replace(minute=t.minute//15*15,second=0,microsecond=0)+timedelta(minutes=15)
        commitment=quarter
        if first_run and s.get("mode")=="off":
            commitment=max(quarter,t+timedelta(minutes=c["min_on"]))
        previous={}
        for at,dt,pv,base,out in schedule:
            active=[]
            for n,temp in temps.items():
                r=c["rooms"][n]
                present=s["rooms"][n].get("occupied") if at<quarter else None
                if occupied(r,at,present):
                    call=room_call(temp,temp,r["band"],r["targets"],previous.get(n,"off"))
                    active.append((r["priority"],n,{"heat":1,"cool":-1,"off":0}[call]))
            if at<commitment:
                zones=[n for _,n,_ in active if n in wanted["zones"]] if first_run else []
                sign=direction
            else:
                votes=sorted((v for v in active if v[2]),reverse=True)
                sign=votes[0][2] if votes else 0
                zones=[n for _,n,m in votes if m==sign]
            previous={n:("heat" if sign==1 else "cool") for n in zones}
            duty=thermostat_duty(temps,zones,"heat" if sign==1 else "cool",c["rooms"],leak,out,dt,recovery)
            energy,imp,_,_=dispatch(energy,pv,base+c["hvac_kw"]*duty,dt,0,c)
            imports+=imp
            remaining=max(0.,(end-at).total_seconds()/3600-dt)
            floor=c["reserve"]+max(0.,anchor["energy"]-c["reserve"])*remaining/anchor["hours"]
            early_deficit+=dt*max(0.,floor-energy)
            for n,temp in temps.items():
                drift=leak*(out-temp)
                if at<quarter and s.get("mode")=="off" and n in demands:
                    drift=(drift+demands[n]["trend_c_h"])/2
                temp+=dt*drift
                if n in zones:
                    temp=driven_temperature(temp,dt*sign*recovery/len(zones),c["rooms"][n]["targets"][previous[n]])
                temps[n]=temp
            for _,n,_ in active:
                lo,hi=c["rooms"][n]["band"]
                miss=max(0.,lo-temps[n],temps[n]-hi)
                discomfort+=dt*(miss+miss**2)
                if at<quarter and n==room:
                    first_miss=max(first_miss,miss)
        score=discomfort+cfg.get("import_weight",.35)*imports+cfg.get("early_deficit_weight",.5)*early_deficit
        return dict(score=score,first_miss_c=first_miss,forecast_import_kwh=imports,
                    battery_deficit_kwh_hours=early_deficit)

    run,pause=project(True),project(False)
    current=max(0.,band[0]-demands[room]["temp"],demands[room]["temp"]-band[1])
    urgent=max(current,pause["first_miss_c"])>=limit
    use=urgent or run["score"]<=pause["score"]
    return dict(run=use,reason="comfort priority" if urgent else "lowest projected peak score",
                run_projection=run,pause_projection=pause)
