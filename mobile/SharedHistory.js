import {useChartDismiss} from "./useChartDismiss";
import {EnergyTooltip,energyPointAt} from "./EnergyTooltip";
import {readHouseholdHistory} from "./householdHistory";
import {chartAxes,ChartAxes,useEnergyChartHeight,timeLabel} from "./ChartAxes";
import React, {useEffect,useState} from "react";
import {Platform,Pressable,Text,View} from "react-native";
import Svg,{Circle,Line,Path} from "react-native-svg";
import {RoiReport} from "./RoiReport";
import {MeasuredPowerChart} from "./MeasuredPowerChart";
import {requestHousehold} from "./RoomControls";
import {Activity} from "./Activity";
import {useHouseholdSnapshot} from "./HouseholdOverview";
import {palette,powerColors} from "./palette";

const DAY=86400000, OFFSET=8*3600000;
const text={color:palette.limestone}, muted={color:palette.muted,fontSize:13};
const fields={Solar:["pv",powerColors.solar],Home:["load",powerColors.home],Grid:["grid",powerColors.grid],Battery:["battery",powerColors.battery],Charge:["soc",powerColors.charge],EV:["ev",powerColors.ev]};
const perthDay = offset=>new Date(Date.now()+OFFSET+offset*DAY).toISOString().slice(0,10);
export const sharedEnabled = Platform.OS==="web" && typeof window!=="undefined" &&
  new URLSearchParams(window.location.search).get("history")==="shared";

function plannedRooms(window){
  return window.zones.map(name=>{
    const target=window.targets_c?.[name];
    return Number.isFinite(target)?name+" "+Number(target.toFixed(2))+" °C":name;
  }).join(", ");
}

export function NextPlannedAC({minute,detail,activity}){
  const running=["cooling","heating","drying","fan"].includes(activity);
  const start=Number.isFinite(minute)?timeLabel(Math.floor(minute))+" AWST":null;
  return <View style={{gap:6}}>
    <Text accessibilityLiveRegion="polite" style={{...text,fontSize:20,fontWeight:"700"}}>Next AC: <Text style={{
      color:powerColors.charge,fontWeight:"600",fontVariant:["tabular-nums"]
    }}>{running?"Currently Running":start??"—"}</Text></Text>
    <Text style={start?text:muted}>{running && start?"Next start "+start+" · ":""}{detail}</Text>
  </View>;
}

function duration(minutes){
  const rounded=Math.round(minutes), hours=Math.floor(rounded/60), rest=rounded%60;
  return hours ? hours+" h"+(rest?" "+rest+" min":"") : rest+" min";
}

export function AirconUsage({usedMinutes,limitHours}){
  const available=Number.isFinite(usedMinutes) && usedMinutes>=0 && Number.isFinite(limitHours) && limitHours>=0;
  const limit=limitHours*60;
  const color=available && usedMinutes>=limit ? palette.amber : powerColors.charge;
  return <View style={{backgroundColor:palette.surface,borderWidth:1,borderColor:palette.line,borderRadius:12,padding:14,gap:10}}>
    <View style={{flexDirection:"row",alignItems:"baseline",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
      <Text style={{...text,fontSize:18,fontWeight:"700"}}>Aircon usage</Text>
      {available && <Text style={{...text,fontWeight:"600",fontVariant:["tabular-nums"]}}>
        <Text style={{color}}>{duration(usedMinutes)}</Text> / {duration(limit)}
      </Text>}
    </View>
    {available ? <View style={{height:6,borderRadius:3,overflow:"hidden",backgroundColor:palette.line}}>
      <View style={{height:"100%",width:(limit>0?Math.min(100,100*usedMinutes/limit):0)+"%",backgroundColor:color}}/>
    </View> : <Text style={muted}>No runtime budget recorded for this day.</Text>}
  </View>;
}

export function SharedHistory({page,liveEnergy=false,livePlan=false}) {
  const [offset,shift]=useState(page==="ROI"?-1:0), [field,choose]=useState("Solar"), [result,setResult]=useState(null);
  const [selectedAt,pick]=useState(null), [width,resize]=useState(300);
  const plotRef=useChartDismiss(selectedAt!=null,pick);
  const day=perthDay(offset);
  const [recorded,setRecorded]=useState(null);
  useEffect(()=>{
    if (!livePlan || !sharedEnabled) return;
    let active=true,timer;
    async function refresh(){
      try {
        const spans=await requestHousehold({action:"recordedActivity",day});
        if (active) setRecorded({day,spans});
      } catch {
        // The shared archive remains available when Recorder history is unavailable.
      } finally {
        if (active && offset===0) timer=setTimeout(refresh,60000);
      }
    }
    refresh();
    return ()=>{active=false;clearTimeout(timer);};
  },[livePlan,day,offset]);
  const todayLive=liveEnergy && offset===0;
  const {snapshot,error:liveError}=useHouseholdSnapshot(todayLive || (livePlan && offset===0));
  useEffect(()=>{
    let timer;
    const abort=new AbortController();
    pick(null);
    async function refresh(){
      try {
        const report=await readHouseholdHistory(day,abort.signal,page==="ROI");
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
  const button=(label,action,disabled=false,color=palette.limestone,selected)=><Pressable key={label}
    accessibilityRole="button" accessibilityState={{disabled,selected}} disabled={disabled} onPress={action} style={{paddingVertical:9,paddingHorizontal:5,borderBottomWidth:selected?2:0,borderColor:color}}>
    <Text style={{color,opacity:disabled ? 0.45 : 1}}>{label}</Text></Pressable>;
  const rows=report?.samples||[];
  const archivedBudget=rows.findLast(r=>r.airconBudget?.date===day)?.airconBudget;
  const runtimeBudget=snapshot?.airconBudget?.date===day ? snapshot.airconBudget : archivedBudget;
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
  // Recorded transitions give exact session boundaries between archive samples.
  if (livePlan && recorded?.day===day) {
    for (const [room,spans] of Object.entries(recorded.spans)) {
      if (!names.includes(room)) names.push(room);
      (intervals[room]??=[]).push(...spans);
    }
  }
  const now=Date.now();
  const evaluationAge=now-Date.parse(snapshot?.updated);
  const hasProjection=livePlan && offset===0 && evaluationAge>=0 && evaluationAge<600000 && Array.isArray(snapshot?.acWindows);
  const projected=[];
  if(hasProjection){
    for(const w of snapshot.acWindows){
      const from=Math.max(Date.parse(w.start)/1000,now/1000,start);
      const to=Math.min(Date.parse(w.end)/1000,start+86400);
      if(!(to>from) || !Array.isArray(w.zones) || !w.zones.length)continue;
      const a=(from-start)/60,b=(to-start)/60;
      projected.push({...w,a,b});
      for(const name of w.zones){
        if(!names.includes(name))names.push(name);
        (intervals[name]??=[]).push([a,b,"planned"]);
      }
    }
  }
  projected.sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
  const next=projected.find(w=>Date.parse(w.start)>now);
  const [key,color]=fields[field];
  const values=rows.map(r=>r.power[key]).filter(Number.isFinite);
  const chartHeight=useEnergyChartHeight(160);
  const axes=chartAxes(rows.map(minute),values,width,chartHeight-24,key==="soc"?"%":"kW");
  const {x,y}=axes;
  let last=null;
  const path=rows.map(r=>{
    if(!Number.isFinite(r.power[key])) {last=null;return "";}
    const command=last!==null && r.at-last<=360?"L":"M";last=r.at;
    return command+x(minute(r))+" "+y(r.power[key]);
  }).join(" ");
  const current=selectedAt==null?null:energyPointAt(rows,selectedAt);
  const cursorTime=current?.at??selectedAt;
  const cursor=cursorTime==null?null:x((cursorTime-start)/60);
  const reading=current?.power[key];
  const scrub=e=>{
    const px=e.nativeEvent.locationX??e.nativeEvent.offsetX;
    if(Number.isFinite(px)) pick(start+axes.minuteAt(px)*60);
  };
  return <View style={{gap:14}}>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
      {button("Previous day",()=>shift(offset-1))}<Text style={text}>{day} · Perth</Text>
      {button("Next day",()=>shift(offset+1),offset>=0)}</View>
    {page==="Energy" && <View style={{flexDirection:"row",gap:6,flexWrap:"wrap"}}>{Object.entries(fields).map(([name,[,tint]])=>button(name,()=>{choose(name);pick(null);},false,tint,field===name))}</View>}
    {todayLive && <Text style={text}>{snapshot
      ? "Latest "+field.toLowerCase()+" · "+(Number.isFinite(snapshot.power?.[key]) ? snapshot.power[key]+" "+(key==="soc"?"%":"kW") : "Unavailable")+
        (Number.isFinite(Date.parse(snapshot.updated)) ? " · "+new Date(snapshot.updated).toLocaleString("en-AU",{timeZone:"Australia/Perth"})+" AWST" : "")
      : liveError || "Reading household telemetry…"}</Text>}
    {todayLive && field==="Solar" && <MeasuredPowerChart inPlotReading height={chartHeight} rows={rows} snapshot={snapshot} start={start}/>}
    {page==="History & plan" && <>
      {livePlan && offset===0 && <View style={{gap:8}}>
        <NextPlannedAC activity={snapshot?.activity} minute={next?.a} detail={next
          ? (next.mode==="heat"?"Heating":"Cooling")+" until "+timeLabel(Math.ceil(next.b))+" · "+plannedRooms(next)
          : hasProjection?"No further AC starts projected today.":snapshot?"No current AC projection from the controller.":liveError || "Reading the controller plan…"}/>
        {hasProjection && snapshot.provisionalAC && <Text style={muted}>Provisional comfort plan · daylight solar forecast uncertain.</Text>}
        {hasProjection && Object.entries(snapshot.budgetRisk || {}).map(([room,risk])=>
          <Text key={room} style={muted}>{room} · About {Math.round(risk.minutes)} min outside band with insufficient runtime remaining · up to {risk.worst_c.toFixed(1)} °C outside band</Text>)}
        {projected.filter(w=>w!==next).map((w,i)=><View key={i} style={{gap:2}}>
          <Text style={text}>{Date.parse(w.start)<=now?"Current projection · ":""}{timeLabel(Math.floor(w.a))}–{timeLabel(Math.ceil(w.b))} AWST · {w.mode==="heat"?"Heating":"Cooling"}</Text>
          <Text style={muted}>{plannedRooms(w)}</Text>
        </View>)}
        {projected.length>0 && <Text style={muted}>Estimated windows update as conditions change.</Text>}
      </View>}
      <AirconUsage usedMinutes={runtimeBudget?.used_minutes} limitHours={runtimeBudget?.limit_hours}/>
      <Activity key={day} names={names} intervals={intervals}/>
    </>}
    {!report?<Text style={muted}>{result?.day===day && result.error?"Shared history unavailable. Check the household connection.":"Loading shared history…"}</Text>
    :page==="ROI"?<RoiReport costDays={report.costDays} day={day} actual={report.cost.netCost} covered={report.cost.coveredMinutes} finished={offset<0}/>
    :!rows.length?<Text style={muted}>No household readings recorded for this date.</Text>
    :page==="Incident log"?<>{report.incidents.length?report.incidents.map((r,i)=><Text key={i} style={text}>{time(r)} · {r.reason}</Text>):<Text style={muted}>No recorded incidents.</Text>}</>
    :page==="Daily cost log"?<><Text style={text}>Net electricity cost · A${report.cost.netCost.toFixed(2)}</Text>
      <Text style={muted}>Imports A${report.cost.importCost.toFixed(2)} · Export credit A${report.cost.exportCredit.toFixed(2)}</Text>
      <Text style={muted}>Estimated from {Math.round(report.cost.coveredMinutes)} observed minutes. Excludes supply charges and gaps.</Text></>
    :page==="History & plan"?null
    :todayLive && field==="Solar"?null:<>
      <View ref={plotRef} onLayout={e=>resize(e.nativeEvent.layout.width)} onStartShouldSetResponder={()=>true} onResponderTerminationRequest={()=>false} onResponderGrant={scrub} onResponderMove={scrub} style={{touchAction:"none"}}>
        <View pointerEvents="none"><Svg width="100%" height={chartHeight}><ChartAxes axes={axes}/><Path d={path} fill="none" stroke={color} strokeWidth={2}/>
          {cursor!=null && <React.Fragment>
            <Line x1={cursor} x2={cursor} y1={6} y2={axes.bottom} stroke={palette.limestone} strokeWidth={1.5}/>
            <Circle cx={cursor} cy={6} r={3} fill={palette.limestone}/>
            {Number.isFinite(reading) && <Circle cx={cursor} cy={y(reading)} r={4} fill={color} stroke={palette.charcoal} strokeWidth={1.5}/>}
            <EnergyTooltip axes={axes} cursor={cursor} pointY={Number.isFinite(reading)?y(reading):null}
              time={time({at:cursorTime})} metric={field==="Charge"?"Battery state of charge":field}
              reading={Number.isFinite(reading)?reading.toFixed(key==="soc"?1:2)+" "+axes.unit:"No reading"} color={color}/>
          </React.Fragment>}
        </Svg></View>
      </View><Text style={muted}>Perth time (AWST) · Drag to inspect</Text></>}
    {report?.checkedAt && <Text accessibilityLiveRegion="polite" style={muted}>
      {report.stale ? "Cached history · last checked " : "Archive checked "}{new Date(report.checkedAt*1000).toLocaleString("en-AU",{timeZone:"Australia/Perth"})} AWST
    </Text>}
    {rows.length>0 && <Text style={muted}>Latest reading · {time(rows[rows.length-1])} AWST</Text>}
  </View>;
}
