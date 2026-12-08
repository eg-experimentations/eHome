import React, {useEffect,useState} from "react";
import {Platform,Pressable,Text,View} from "react-native";
import Svg,{Path} from "react-native-svg";
import {RoiReport} from "./RoiReport";
import {Activity} from "./Activity";
import {palette,powerColors} from "./palette";

const DAY=86400000, OFFSET=8*3600000;
const text={color:palette.limestone}, muted={color:palette.muted,fontSize:13};
const fields={Solar:["pv",powerColors.solar],Home:["load",powerColors.home],Grid:["grid",powerColors.grid],Battery:["battery",powerColors.battery],Charge:["soc",powerColors.charge],EV:["ev",powerColors.ev]};
const perthDay = offset=>new Date(Date.now()+OFFSET+offset*DAY).toISOString().slice(0,10);
export const sharedEnabled = Platform.OS==="web" && typeof window!=="undefined" &&
  new URLSearchParams(window.location.search).get("history")==="shared";

async function read(day, signal, totals) {
  if (window.parent!==window && location.pathname.startsWith("/local/ehome/")) {
    // Parent validates the frame and forwards just the dated request via HA authentication.
    return new Promise((resolve,reject)=>{
      const id=Math.random().toString(36).slice(2);
      const stop=()=>{clearTimeout(timer);window.removeEventListener("message",receive);signal.removeEventListener("abort",cancel);};
      const cancel=()=>{stop();reject(new Error("History request ended"));};
      const receive=e=>{
        if(e.source!==parent || e.origin!==location.origin || e.data?.id!==id) return;
        stop();e.data.error?reject(new Error(e.data.error)):resolve(e.data.report);
      };
      const timer=setTimeout(cancel,24000);
      window.addEventListener("message",receive);
      signal.addEventListener("abort",cancel,{once:true});
      parent.postMessage({type:"ehome-history",day,id,totals},location.origin);
    });
  }
  const response=await fetch("/api/ehome/history/"+day+(totals?"?totals=1":""),{signal,cache:"no-store"});
  if(!response.ok) throw new Error("Household history unavailable");
  return response.json();
}

export function SharedHistory({page}) {
  const [offset,shift]=useState(page==="ROI"?-1:0), [field,choose]=useState("Solar"), [result,setResult]=useState(null);
  const [index,pick]=useState(null), [width,resize]=useState(300);
  const day=perthDay(offset);
  useEffect(()=>{
    let timer;
    const abort=new AbortController();
    pick(null);
    async function refresh(){
      try {
        const report=await read(day,abort.signal,page==="ROI");
        if (!Array.isArray(report.samples)||report.day!==day) throw new Error();
        if (!abort.signal.aborted) setResult({day,report});
      } catch {
        if (!abort.signal.aborted) setResult(previous=>previous?.day===day && previous.report
          ? {day,report:{...previous.report,stale:true}} : {day,error:true});
      } finally {
        if(!abort.signal.aborted && offset===0) timer=setTimeout(refresh,300000);
      }
    }
    refresh();
    return ()=>{abort.abort();clearTimeout(timer);};
  },[day,offset,page]);
  const report=result?.day===day?result.report:null;
  const button=(label,action,disabled=false,color=palette.limestone)=><Pressable key={label}
    accessibilityRole="button" disabled={disabled} onPress={action} style={{paddingVertical:9,paddingHorizontal:5}}>
    <Text style={{color,opacity:disabled ? 0.45 : 1}}>{label}</Text></Pressable>;
  const rows=report?.samples||[];
  const start=Date.parse(day+"T00:00:00+08:00")/1000;
  const minute=r=>(r.at-start)/60;
  const time=r=>new Date(r.at*1000+OFFSET).toISOString().slice(11,16);
  const names=Array.from(new Set(rows.flatMap(r=>Object.keys(r.rooms))));
  const intervals={};
  rows.slice(0,-1).forEach((r,i)=>{
    const next=rows[i+1];
    if(next.at-r.at>360) return;
    for(const [room,mode] of Object.entries(r.rooms)) if(mode) {
      (intervals[room]??=[]).push([minute(r),minute(next),mode]);
    }
  });
  const [key,color]=fields[field];
  const values=rows.map(r=>r.power[key]).filter(Number.isFinite);
  const lo=Math.min(0,...values),hi=Math.max(1,...values);
  let last=null;
  const path=rows.map(r=>{
    if(!Number.isFinite(r.power[key])) {last=null;return "";}
    const command=last!==null && r.at-last<=360?"L":"M";last=r.at;
    return command+(minute(r)/1440*width)+" "+(102-(r.power[key]-lo)/(hi-lo)*96);
  }).join(" ");
  const current=rows[Math.min(index??rows.length-1,rows.length-1)];
  const scrub=e=>{
    const m=1440*(e.nativeEvent.locationX??e.nativeEvent.offsetX)/width;
    if(rows.length) pick(rows.reduce((best,r,i)=>Math.abs(minute(r)-m)<Math.abs(minute(rows[best])-m)?i:best,0));
  };
  return <View style={{gap:14}}>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
      {button("Previous day",()=>shift(offset-1))}<Text style={text}>{day} · Perth</Text>
      {button("Next day",()=>shift(offset+1),offset>=0)}</View>
    {report?.checkedAt && <Text accessibilityLiveRegion="polite" style={muted}>
      {report.stale ? "Cached history · last checked " : "Archive checked "}{new Date(report.checkedAt*1000).toLocaleString("en-AU",{timeZone:"Australia/Perth"})} AWST
    </Text>}
    {rows.length>0 && <Text style={muted}>Latest reading · {time(rows[rows.length-1])} AWST</Text>}
    {!report?<Text style={muted}>{result?.day===day && result.error?"Shared history unavailable. Check the household connection.":"Loading shared history…"}</Text>
    :page==="ROI"?<RoiReport costDays={report.costDays} day={day} actual={report.cost.netCost} covered={report.cost.coveredMinutes} finished={offset<0}/>
    :!rows.length?<Text style={muted}>No household readings recorded for this date.</Text>
    :page==="Incident log"?<>{report.incidents.length?report.incidents.map((r,i)=><Text key={i} style={text}>{time(r)} · {r.reason}</Text>):<Text style={muted}>No recorded incidents.</Text>}</>
    :page==="Daily cost log"?<><Text style={text}>Net electricity cost · A${report.cost.netCost.toFixed(2)}</Text>
      <Text style={muted}>Imports A${report.cost.importCost.toFixed(2)} · Export credit A${report.cost.exportCredit.toFixed(2)}</Text>
      <Text style={muted}>Estimated from {Math.round(report.cost.coveredMinutes)} observed minutes. Excludes supply charges and gaps.</Text></>
    :page==="History & plan"?<Activity names={names} intervals={intervals}/>
    :<><View style={{flexDirection:"row",gap:6,flexWrap:"wrap"}}>{Object.entries(fields).map(([name,[,tint]])=>button(name,()=>choose(name),false,tint))}</View>
      <Text style={text}>{field} · {current && time(current)} · {current?.power[key]??"Unavailable"} {key==="soc"?"%":"kW"}</Text>
      <View onLayout={e=>resize(e.nativeEvent.layout.width)} onStartShouldSetResponder={()=>true} onResponderGrant={scrub} onResponderMove={scrub} style={{touchAction:"none"}}>
        <View pointerEvents="none"><Svg width="100%" height={110}><Path d={path} fill="none" stroke={color} strokeWidth={2}/></Svg></View>
      </View><Text style={muted}>00:00 — 24:00 AWST · Drag to inspect</Text></>}
  </View>;
}
