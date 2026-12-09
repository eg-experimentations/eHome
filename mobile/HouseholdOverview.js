import React,{useEffect,useState} from "react";
import {Pressable,Text,View} from "react-native";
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

export function HouseholdOverview({openEnergy,Totals}) {
  const {snapshot,error}=useHouseholdSnapshot();
  const muted={color:palette.muted};
  if (!snapshot) return <Text style={muted}>{error || "Reading household telemetry…"}</Text>;
  const {power,updated,reason}=snapshot;
  const timestamp=Date.parse(updated);
  const recent=Number.isFinite(timestamp) && Date.now()-timestamp<10*60000;
  return <View style={{gap:14}}>
    <Text style={muted}>{Number.isFinite(timestamp)
      ? "Last adviser update · "+new Date(timestamp).toLocaleString("en-AU",{timeZone:"Australia/Perth"})+" AWST"
      : "Update time unavailable"}{!recent && Number.isFinite(timestamp) ? " · Stale" : ""}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Open Energy from house" onPress={openEnergy}>
      <PowerScene power={power} live={recent}/>
    </Pressable>
    <Text style={{color:palette.limestone,fontSize:18,fontWeight:"600"}}>Battery charge · {Number.isFinite(power.soc)
      ? <Text style={{color:powerColors.charge}}>{power.soc}%</Text>
      : <Text style={muted}>Unavailable</Text>}</Text>
    <Totals totals={snapshot.dailyTotals}/>
    {reason && <Text style={muted}>{reason}</Text>}
  </View>;
}
