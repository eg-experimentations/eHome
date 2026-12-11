import {useChartDismiss} from "./useChartDismiss";
import React,{useEffect,useMemo,useState} from "react";
import {readHouseholdHistory} from "./householdHistory";
import {demoCost,demoYear,demoToday,shiftDay} from "./reportDemo";
import ReportPlot from "./ReportPlot";
import css from "./reportStyles";

const colors={'Critical Peak':'#d394c5',Peak:'#efa184','Off-peak':'#91bada','Super off-peak':'#b3c77d',Flat:'#efbe69'};
const money=v=>new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(v);
const time=v=>String(Math.floor(v/60)).padStart(2,'0')+':'+String(Math.floor(v%60)).padStart(2,'0');
const dateText=d=>new Intl.DateTimeFormat('en-AU',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(d));
const minuteTicks=[[0,'00:00'],[360,'06:00'],[720,'12:00'],[1080,'18:00'],[1440,'24:00']];
function useReport(day,yearly,shared,now){
  const [state,setState]=useState({});
  const key=day+yearly+shared;
  useEffect(()=>{
    const abort=new AbortController();
    const load=async()=>{
      try{
        const data=shared?await readHouseholdHistory(day,abort.signal,yearly?'trends':false)
          :yearly?demoYear(day.slice(0,4),now):demoCost(day,now);
        if(!abort.signal.aborted)setState({key,data});
      }catch{if(!abort.signal.aborted)setState({key,error:true});}
    };
    load();
    const timer=shared?setInterval(load,300000):null;
    return ()=>{abort.abort();clearInterval(timer);};
  },[key,shared?0:now]);
  return state.key===key?state:{};
}
function Nav({label,prev,next}){
  return <nav><button aria-label="Previous period" onClick={prev}>‹</button><b>{label}</b><button aria-label="Next period" onClick={next} disabled={!next}>›</button></nav>;
}
function Breakdown({periods,total}){
  const [focus,setFocus]=useState(null);
  const plotRef=useChartDismiss(focus!=null,setFocus);
  let angle=0;
  const slices=Object.keys(colors).filter(b=>periods[b]?.cost>0).map(b=>{
    const share=total?periods[b].cost/total:0;
    const slice={b,share,from:angle};angle+=share;return slice;
  });
  const inspect=e=>{
    const r=e.currentTarget.getBoundingClientRect();
    const angle=(Math.atan2(e.clientY-r.top-r.height/2,e.clientX-r.left-r.width/2)/(2*Math.PI)+1.25)%1;
    setFocus(slices.find(s=>angle<s.from+s.share)?.b);
  };
  const current=slices.find(s=>s.b===focus);
  return <section><h3>Import cost by tariff</h3><div className="breakdown" ref={plotRef}>
    <svg className="donut" width="104" height="104" viewBox="0 0 100 100" aria-label="Share of import cost by tariff"
      onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);inspect(e);}} onPointerMove={e=>{if(e.buttons)inspect(e);}}>
      <circle cx="50" cy="50" r="40" fill="none" stroke="#403a34" strokeWidth="11"/>
      {slices.filter(s=>s.share>0).map(s=><circle key={s.b} cx="50" cy="50" r="40" fill="none" stroke={colors[s.b]} strokeWidth={focus===s.b?14:11} pathLength="100" strokeDasharray={s.share*100+' '+100} strokeDashoffset={-s.from*100} transform="rotate(-90 50 50)"/>)}
      <text x="50" y="46" textAnchor="middle" fontSize="9" fill="#c2b5a5">{current?.b||'Import cost'}</text><text x="50" y="62" textAnchor="middle" fontSize="15" fontWeight="600" fill="#f1e5d4">{money(current?periods[focus].cost:total)}</text>
    </svg><div className="bands">{slices.map(({b,share})=><button key={b} onClick={()=>setFocus(b)}><span><i style={{background:colors[b]}}/>{b}{periods[b].windows?.length>0&&<small>{periods[b].windows.map(([start,end])=>time(start)+'–'+time(end)).join(', ')} AWST</small>}<small>{periods[b].kwh.toFixed(2)} kWh</small></span><b>{money(periods[b].cost)}<small>{Math.round(share*100)}%</small></b></button>)}</div></div></section>;
}
function Daily({day,setDay,today,shared,now}){
  const [minute,select]=useState(null);
  const {data,error}=useReport(day,false,shared,now);
  const rows=data?.intervals||[],cost=data?.cost;
  const peak=rows.reduce((best,r)=>r.grid>0&&(!best||r.grid>best.grid)?r:best,null);
  const expensive=rows.reduce((best,r)=>r.delta>0&&(!best||r.delta>best.delta)?r:best,null);
  const picked=rows.find(r=>minute>=r.start&&minute<r.end)||(minute===1440&&rows.at(-1)?.end===1440?rows.at(-1):null);
  const points=[],running=[],bands=[];
  for(const r of rows){
    const gap=!bands.length||bands.at(-1).end!==r.start;
    points.push({x:r.start,y:r.grid,break:gap},{x:r.end,y:r.grid});
    running.push({x:r.start,y:r.running-r.delta,break:gap},{x:r.end,y:r.running});
    if(!gap&&bands.at(-1).band===r.band)bands.at(-1).end=r.end;
    else bands.push({start:r.start,end:r.end,color:colors[r.band],band:r.band});
  }
  const tip=<><strong>{time(minute||0)} AWST</strong>{picked?<><span>{picked.band} · {((picked.grid<0?picked.feed:picked.rate)*100).toFixed(1)}¢/kWh</span><span>{Math.abs(picked.grid).toFixed(2)} kW {picked.grid<0?'export':'import'} · {money(picked.delta)} interval</span><span>{money(picked.running)} through {time(picked.end)}</span></>:<span>No recorded interval</span>}</>;
  return <><h2>Daily cost log</h2><Nav label={dateText(day)} prev={()=>setDay(shiftDay(day,-1))} next={day<today?()=>setDay(shiftDay(day,1)):null}/>
    {!cost?<p>{error?'Household history unavailable.':'Loading daily readings…'}</p>:!cost.coveredMinutes?<p>No recorded grid intervals for this day.</p>:<>
    <small>Net electricity cost{day===today?' so far':''}</small><div className="big">{money(cost.netCost)}</div>
    <p>{money(cost.importCost)} imports − {money(cost.exportCredit)} export credits</p><small>{(cost.coveredMinutes/60).toFixed(1)} h recorded · excludes supply charges</small>
    {data.periods&&<Breakdown periods={data.periods} total={cost.importCost}/>}
    {rows.length>0?<><section><h3>Grid use</h3><small>Import above zero · export below</small>
    <ReportPlot name="Grid use" maxX={1440} ticks={minuteTicks} selected={minute} onSelect={select} tip={tip} unit="kW" bands={bands} includeZero marker={peak&&{x:peak.start,y:peak.grid}} series={[{color:'#91bada',points}]}/>
    {peak&&<p className="note">Highest recorded import was {peak.grid.toFixed(2)} kW at {time(peak.start)} during {peak.band.toLowerCase()}.</p>}</section>
    <section><h3>Cost through the day</h3><small>Running imports less export credits</small>
    <ReportPlot name="Accumulated net cost" maxX={1440} ticks={minuteTicks} selected={minute} onSelect={select} tip={tip} unit="AUD" bands={bands} includeZero series={[{color:'#efbe69',points:running}]}/>
    {expensive&&<p className="note">The largest interval charge was {money(expensive.delta)} from {time(expensive.start)} to {time(expensive.end)}, at {(expensive.rate*100).toFixed(1)}¢/kWh.</p>}</section></>:<p className="note">Interval detail is unavailable for this report.</p>}</>}</>;
}
function Trends({today,shared,now,open}){
  const [month,setMonth]=useState(today.slice(0,7));
  const year=Number(month.slice(0,4));
  const [room,setRoom]=useState('All rooms'),[index,setIndex]=useState(null);
  const first=year+'-01-01', end=year+'-12-31';
  const count=Math.round((Date.parse(end)-Date.parse(first))/86400000);
  const {data,error}=useReport(first,true,shared,now);
  const {rows,names}=useMemo(()=>{
    const byDate=new Map((data?.days||[]).map(r=>[r.day,r]));
    const names=new Set();
    const rows=Array.from({length:count+1},(_,i)=>{
      const day=shiftDay(first,i),r=byDate.get(day);
      const temps=r?.temperatures||{};
      Object.keys(temps).forEach(n=>names.add(n));
      const entries=Object.entries(temps).filter(([n,v])=>(room==='All rooms'||room===n)&&v.minutes>0&&Number.isFinite(v.mean));
      return {day,net:r?.covered>0?r.actual:null,covered:r?.covered||0,
        temp:entries.length?entries.reduce((s,[,v])=>s+v.mean,0)/entries.length:null,
        minutes:entries.length?Math.min(...entries.map(([,v])=>v.minutes)):0,rooms:entries.length};
    });
    return {rows,names:[...names].sort()};
  },[data,first,room]);
  const monthRows=rows.filter(r=>r.day.startsWith(month));
  const selected=monthRows[index];
  const monthLabel=new Intl.DateTimeFormat('en-AU',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01'));
  function moveMonth(offset){
    const newMonth=new Date(Date.UTC(year,Number(month.slice(5))-1+offset,1));
    setMonth(newMonth.toISOString().slice(0,7));
    setIndex(null);
  }
  const monthly={maxX:monthRows.length-1,ticks:[1,8,15,22,monthRows.length].map(d=>[d-1,String(d)]),selected:index,onSelect:setIndex};
  const ticks=[0,3,6,9,11].map(m=>[Math.round((Date.UTC(year,m,m===11?31:1)-Date.parse(first))/86400000),['Jan','Apr','Jul','Oct','Dec'][[0,3,6,9,11].indexOf(m)]]);
  const annual={maxX:count,ticks};
  const points=(days,key,coverage)=>days.map((r,x)=>({x,y:r[key],partial:r[coverage]<1439||r.day===today}));
  const rolling=rows.map((_,x)=>{
    const week=rows.slice(Math.max(0,x-6),x+1);
    return {x,y:week.length===7&&week.every(r=>r.covered>=1439&&r.day<today)?week.reduce((s,r)=>s+r.net,0)/7:null};
  });
  const monthStart=rows.indexOf(monthRows[0]);
  const monthlyMean=rolling.slice(monthStart,monthStart+monthRows.length).map((p,x)=>({...p,x}));
  const latest=monthRows.findLast(r=>Number.isFinite(r.net));
  return <><h2>Trends</h2><Nav label={monthLabel} prev={()=>moveMonth(-1)} next={month<today.slice(0,7)?()=>moveMonth(1):null}/>
    {!data?<p>{error?'Household history unavailable.':'Loading daily summaries…'}</p>:<>
    <section><header><h3>Daily expenditure</h3><small>AUD / day</small></header>
    {latest&&<p className="note">{money(latest.net)} · {dateText(latest.day)}{latest.covered<1439?' · partial day':''}</p>}
    <ReportPlot {...monthly} name="Daily expenditure" unit="AUD" includeZero series={[{color:'#efbe69',points:points(monthRows,'net','covered')},{color:'#92bbd4',dash:'4 3',points:monthlyMean}]}
      tip={selected&&<><strong>{dateText(selected.day)}</strong><span>{selected.net===null?'No recorded cost':money(selected.net)+' · '+(selected.covered/60).toFixed(1)+' h covered'}</span>{selected.day<=today&&<button onClick={()=>open(selected.day)}>View daily cost →</button>}</>}/>
    <div className="legend"><span><i style={{background:'#efbe69'}}/>Daily cost</span><span><i style={{background:'#92bbd4'}}/>7-day mean</span><span>○ Partial day</span></div></section>
    <section><header><h3>Room temperature</h3><select aria-label="Temperature room" value={room} onChange={e=>setRoom(e.target.value)}>{['All rooms',...new Set([...names,...(room==='All rooms'?[]:[room])])].map(n=><option key={n}>{n}</option>)}</select></header>
    <small>Daily average · {room==='All rooms'?'all reporting rooms':room}</small>
    <ReportPlot {...monthly} name="Daily room temperature" unit="°C" series={[{color:'#75c8b9',points:points(monthRows,'temp','minutes')}]}
      tip={selected&&<><strong>{dateText(selected.day)}</strong><span>{selected.temp===null?'No recorded temperature':selected.temp.toFixed(1)+' °C · '+selected.rooms+' room'+(selected.rooms===1?'':'s')}</span>{selected.rooms>0&&<span>{(selected.minutes/60).toFixed(1)} h minimum room coverage</span>}</>}/>
    {names.length?<p className="note">Each room’s average is weighted by recorded time. All rooms gives each reporting room equal weight.</p>:<p className="note">Room temperature history will appear as readings are recorded.</p>}</section>
    <section><header><h2>Year overview</h2><small>{year}</small></header></section>
    <h3>Daily expenditure</h3>
    <ReportPlot {...annual} name={year+' daily expenditure'} unit="AUD" includeZero series={[{color:'#efbe69',points:points(rows,'net','covered')},{color:'#92bbd4',dash:'4 3',points:rolling}]}/>
    <section><h3>Room temperature</h3><small>Daily average · {room}</small>
    <ReportPlot {...annual} name={year+' daily room temperature'} unit="°C" series={[{color:'#75c8b9',points:points(rows,'temp','minutes')}]}/>
    </section></>}</>;
}
export function MetricsReports({page,shared,now}){
  const today=shared?new Date(Date.now()+8*3600000).toISOString().slice(0,10):demoToday;
  const [day,setDay]=useState(today),[detail,setDetail]=useState(false);
  const origin=React.useRef(null);
  const scrollParent=node=>{while(node&&node.scrollHeight<=node.clientHeight)node=node.parentElement;return node;};
  const anchor=React.useRef(null);
  const open=d=>{const parent=scrollParent(anchor.current);origin.current=parent&&[parent,parent.scrollTop];setDay(d);setDetail(true);requestAnimationFrame(()=>{if(parent)parent.scrollTop=0;});};
  const back=()=>{setDetail(false);requestAnimationFrame(()=>{if(origin.current)origin.current[0].scrollTop=origin.current[1];});};
  return <div className="metrics" ref={anchor}><style>{css}</style>
    {page==='Trends'&&<div hidden={detail}><Trends today={today} shared={shared} now={now} open={open}/></div>}
    {detail&&<button style={{marginBottom:12}} onClick={back}>‹ Trends</button>}
    {(page==='Daily cost log'||detail)&&<Daily key={day} {...{day,setDay,today,shared,now}}/>}</div>;
}
