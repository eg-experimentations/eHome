"""Matched five-minute HVAC comparison. Run python3 comfort_compare.py."""
import json
from datetime import datetime, timedelta

from replay import C, PERTH, SCENARIOS, actual, evaluate, flow, forecast, occupied, period, thermostat


def compare(scenario, policy):
    start = datetime(2026, SCENARIOS[scenario][0], 10, tzinfo=PERTH)
    end = start + timedelta(days=2)
    t = start
    temps = dict.fromkeys(C["rooms"], 22.)
    outside_minutes = dict.fromkeys(temps, 0)
    worst = dict.fromkeys(temps, 0.)
    mode, zones, last = "off", [], start-timedelta(hours=1)
    energy = initial = C["capacity"]/2
    cap = round(C["daily_aircon_hours"]*60)
    memory, exhausted = {}, []
    cost = 0.
    while t < end:
        if t.minute == 0:
            hour_used = 0
            if t.hour == 0:
                used = 0
        out, pv, base = actual(t, scenario)
        if policy == "thermostat":
            wanted, active = thermostat(t, temps, mode, last, zones)
        else:
            s = dict(time=t.isoformat(), mode=mode, sim_owned=True, soc=100*energy/C["capacity"],
                     pv=pv, load=base+C["hvac_kw"]*bool(zones), running_mode=mode,
                     active_rooms=zones, rooms={n:{"temp":v} for n,v in temps.items()},
                     forecast=forecast(t,scenario), myzone_capable=True,
                     runtime_ledger=dict(seconds=used*60,hour_seconds=hour_used*60))
            action = evaluate(s,C,memory)["action"]
            wanted, active = (action["mode"],action["zones"]) if action else (mode,zones)
        active = [n for n in active if occupied(C["rooms"][n], t)]
        if used>=cap or not active or (mode=="off" and cap-used<C["min_on"]):
            wanted, active = "off", []
        if wanted!=mode:
            last=t
        mode,zones=wanted,active
        if zones:
            used+=5
            hour_used+=5
            if used==cap:
                exhausted.append((t+timedelta(minutes=5)).isoformat())
        energy, imp, exp, _ = flow(energy,pv,base+C["hvac_kw"]*bool(zones),1/12,0,C)
        cost += imp*C["rates"][period(t,C)]-exp*C["feed"]
        for name, room in C["rooms"].items():
            before = temps[name]
            drive = (3 if mode=="heat" else -3)/len(zones) if name in zones else 0.
            after = temps[name] = before + (.092*(out-before)+drive)/12
            if occupied(room,t):
                low, high = room["band"]
                if not low <= (before+after)/2 <= high:
                    outside_minutes[name]+=5
                worst[name]=max(worst[name], low-min(before,after), max(before,after)-high)
        t+=timedelta(minutes=5)
    return dict(net_cost=round(cost,2), terminal_adjusted=round(cost+(initial-energy)*C["eta_d"]*C["rates"]["off"],2),
                outside_minutes=outside_minutes, worst_c={n:round(v,2) for n,v in worst.items()},
                budget_exhausted=exhausted)


if __name__=="__main__":
    for season in SCENARIOS:
        for policy in ("thermostat","adviser"):
            print(json.dumps(dict(season=season,policy=policy,**compare(season,policy))),flush=True)
