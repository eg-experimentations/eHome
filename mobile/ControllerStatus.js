import React, {useEffect, useState} from "react";
import {Platform, Text, View} from "react-native";
import {palette} from "./palette";

export function ControllerStatus() {
  const [status,setStatus] = useState(null);
  const enabled = Platform.OS === "web" && typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("controller") === "1";
  useEffect(()=>{
    if (!enabled) return;
    const abort = new AbortController();
    let timer;
    async function read() {
      try {
        const response = await fetch("/api/controller",{signal:abort.signal,cache:"no-store"});
        const data = await response.json();
        if (!abort.signal.aborted) setStatus(data);
      } catch {
        if (!abort.signal.aborted) setStatus({message:"Controller connection unavailable."});
      } finally {
        if (!abort.signal.aborted) timer=setTimeout(read,30000);
      }
    }
    read();
    return ()=>{abort.abort();clearTimeout(timer);};
  },[enabled]);
  if (!enabled) return null;
  return <View style={{gap:6}}>
    <Text style={{fontSize:18,fontWeight:"700",color:palette.limestone}}>Home Assistant controller</Text>
    <Text style={{color:palette.limestone}}>{status?.reason || status?.message || "Connecting…"}</Text>
    {status?.updated && <Text style={{color:palette.muted}}>Last decision · {new Date(status.updated).toLocaleString("en-AU",{timeZone:"Australia/Perth"})} AWST</Text>}
  </View>;
}
