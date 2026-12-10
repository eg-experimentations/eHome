import React,{useEffect,useState} from "react";
import {Pressable,Text,View} from "react-native";
import {MeasuredPowerChart} from "./MeasuredPowerChart";
import {readHouseholdHistory} from "./householdHistory";
import {ArrowUpRight} from "lucide-react-native";
import {PowerScene} from "./EnergyView";
import {requestHousehold} from "./RoomControls";
import {palette,powerColors} from "./palette";

export function useHouseholdSnapshot(enabled=true) {
  const [snapshot,setSnapshot]=useState(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    if (!enabled) return;
    let active=true,timer;
    async function read(){
      try {
        const result=await requestHousehold({action:"overview"});
        if (active) {setSnapshot(result);setError("");}
      } catch (e) {
        if (active) {setSnapshot(null);setError(e.message);}
      } finally {
        if (active) timer=setTimeout(read,15000);
      }
    }
    read();
    return ()=>{active=false;clearTimeout(timer);};
  },[enabled]);
  return {snapshot,error};
}

const heading={color:palette.limestone,fontSize:20,fontWeight:"700"};
const body={color:palette.limestone,fontSize:15};
const link={color:palette.terracotta,fontWeight:"600"};
const kwh=value=>Number.isFinite(value)?value.toFixed(2)+" kWh":"Unavailable";

export function DecisionCard({status,reason,charge,openPlan}){
  const sentence=value=>value.charAt(0).toUpperCase()+value.slice(1);
  return <View style={{padding:16,gap:12,borderRadius:12,backgroundColor:palette.surface,borderWidth:1,borderColor:palette.line}}>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}>
      <Text style={heading}>Controller decision</Text>
      {status && <Text style={{fontSize:13,fontWeight:"600",color:palette.limestone,backgroundColor:palette.clayShade,
        paddingVertical:4,paddingHorizontal:9,borderRadius:12}}>{sentence(status)}</Text>}
    </View>
    <Text style={{...body,lineHeight:22}}>{sentence(reason || "Advice unavailable")}</Text>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",
      gap:10,borderTopWidth:1,borderColor:palette.line,paddingTop:8}}>
      {Number.isFinite(charge) && <View style={{gap:3}}>
        <Text style={{fontSize:13,color:palette.muted}}>Recommended grid charge</Text>
        <Text style={{...body,fontWeight:"700",fontVariant:["tabular-nums"]}}>{kwh(charge)}</Text>
      </View>}
      <Pressable accessibilityRole="button" onPress={openPlan} style={{minHeight:44,
        flexDirection:"row",alignItems:"center",gap:5}}><Text style={link}>View plan</Text><ArrowUpRight size={15} color={palette.terracotta}/></Pressable>
    </View>
  </View>;
}

export function HouseholdOverview({openEnergy,openPlan,split,Totals}) {
  const {snapshot,error}=useHouseholdSnapshot();
  const [expanded,setExpanded]=useState(false);
  const [archive,setArchive]=useState(null);
  const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const start=Date.parse(day+"T00:00:00+08:00")/1000;
  const cycle=Math.floor(Date.parse(snapshot?.updated)/300000);
  useEffect(()=>{
    const abort=new AbortController();
    readHouseholdHistory(day,abort.signal,false).then(report=>{
      if(!abort.signal.aborted && report?.day===day && Array.isArray(report.samples)) setArchive(report);
    }).catch(()=>{if(!abort.signal.aborted) setArchive(previous=>previous?.day===day?previous:{day,samples:[],unavailable:true});});
    return ()=>abort.abort();
  },[day,cycle]);
  const muted={color:palette.muted};
  if (!snapshot) return <Text style={muted}>{error || "Reading household telemetry…"}</Text>;
  const {power,updated,reason}=snapshot;
  const timestamp=Date.parse(updated);
  const recent=Number.isFinite(timestamp) && Date.now()-timestamp<10*60000;
  return <View style={{gap:14}}>
    <Text style={muted}>{Number.isFinite(timestamp)
      ? "Last adviser update · "+new Date(timestamp).toLocaleString("en-AU",{timeZone:"Australia/Perth"})+" AWST"
      : "Update time unavailable"}{!recent && Number.isFinite(timestamp) ? " · Stale" : ""}</Text>
    <View style={{flexDirection:split?"row":"column",gap:24}}>
      <View style={{flex:split?1:undefined,gap:8}}>
        <Pressable accessibilityRole="button" accessibilityLabel="Open Energy from house" onPress={openEnergy}>
          <PowerScene power={power} live={recent}/>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{expanded}} onPress={()=>setExpanded(!expanded)}>
          <Text style={link}>{expanded?"Hide energy readings":"Energy readings"}</Text>
        </Pressable>
        {expanded && [["Solar","pv"],["Household","load"],["Grid","grid"],["Battery","battery"]].map(([name,key])=>
          <Text key={key} style={body}>{name} · {Number.isFinite(power[key])?power[key].toFixed(2)+" kW":"Unavailable"}</Text>)}
        <View style={{gap:6,marginTop:10}}>
          <Text style={heading}>Battery charge</Text>
          <Text style={{color:palette.limestone,fontSize:26,fontWeight:"600"}}>{Number.isFinite(power.soc)
            ? <Text style={{color:powerColors.charge}}>{power.soc}%</Text>
            : <Text style={muted}>Unavailable</Text>}</Text>
          <Text style={body}>Backup reserve · {Number.isFinite(snapshot.limits?.reserve_percent)?snapshot.limits.reserve_percent+"% · ":""}{kwh(snapshot.limits?.reserve_kwh)}</Text>
          <Text style={body}>Capacity · {kwh(snapshot.limits?.capacity_kwh)}</Text>
          <Text style={body}>{snapshot.assessment==="remaining peak budget"?"Battery at evaluation":"Battery at peak start"} · {kwh(snapshot.projected)}</Text>
          {Number.isFinite(snapshot.peakEnd) && <Text style={body}>Expected at peak end · {kwh(snapshot.peakEnd)} · excludes proposed grid charging</Text>}
          {snapshot.assessment && <Text style={muted}>{snapshot.assessment}</Text>}
        </View>
        <Totals totals={snapshot.dailyTotals}/>
      </View>
      <View style={{flex:split?1:undefined,gap:8}}>
        <Text style={heading}>Energy today</Text>
        <Text style={body}>Total used today · {kwh(snapshot.dailyTotals?.load)}</Text>
        <MeasuredPowerChart key={day} start={start} field="load" rows={archive?.day===day?archive.samples:[]} snapshot={snapshot}/>
        {archive?.unavailable && <Text style={muted}>Household history unavailable</Text>}
        <Pressable accessibilityRole="button" onPress={openEnergy}><Text style={link}>View energy</Text></Pressable>
      </View>
    </View>
    <DecisionCard status={snapshot.controller || "Status unavailable"} reason={reason} charge={snapshot.gridCharge} openPlan={openPlan}/>
  </View>;
}
