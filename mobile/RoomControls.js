import React,{useEffect,useState} from "react";
import {Platform,Pressable,Switch,Text,TextInput,View} from "react-native";
import {palette as p} from "./palette";

export const livePanel=Platform.OS==="web" && typeof window!=="undefined" &&
  window.parent!==window && window.location.pathname.startsWith("/local/ehome/");
const row={flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8};
const title={color:p.limestone,fontWeight:"600",fontSize:15};
const small={color:p.muted,fontSize:13};
const button={paddingHorizontal:13,paddingVertical:10,borderRadius:8,backgroundColor:p.clayShade};

export function RangeEditor({name,band,onSave,busy=false}){
  const [low,L]=useState(String(band[0])),[high,H]=useState(String(band[1]));
  useEffect(()=>{L(String(band[0]));H(String(band[1]));},[name,band[0],band[1]]);
  const values=[low,high].map(v=>v.trim()?Number(v):NaN);
  const valid=values.every(Number.isFinite) && values[0]>=5 && values[1]<=40 && values[0]<values[1];
  const changed=values.some((v,i)=>v!==band[i]);
  return <View style={{gap:8}}>
    <Text style={title}>Comfort range</Text>
    <View style={row}>{[[low,L,"Minimum"],[high,H,"Maximum"]].map(([value,set,label])=><View key={label} style={{flex:1,gap:4}}>
      <Text style={small}>{label} °C</Text>
      <TextInput accessibilityLabel={name+" "+label.toLowerCase()+" temperature"} keyboardType="decimal-pad" editable={!busy}
        value={value} onChangeText={set} style={{color:p.limestone,backgroundColor:p.surface,borderColor:p.line,borderWidth:1,borderRadius:8,padding:10}}/>
    </View>)}</View>
    {!valid && <Text style={small}>Enter 5–40 °C, with the minimum below the maximum.</Text>}
    <Pressable accessibilityRole="button" accessibilityLabel={"Save range for "+name} disabled={busy||!valid||!changed}
      onPress={()=>onSave(values)} style={{...button,alignSelf:"flex-end",opacity:(busy||!valid||!changed) ? 0.5 : 1}}>
      <Text style={{color:p.terracotta}}>Save range</Text></Pressable>
  </View>;
}

export function ManualControl({state,modes,onPower,canStart,pending=false}){
  const [preferred,choose]=useState("cool");
  const mode=modes.includes(preferred)?preferred:modes[0];
  const on=state==="heat"||state==="cool", known=on||state==="off";
  return <View style={{paddingVertical:16,gap:10,borderTopWidth:1,borderColor:p.line}}>
    <View style={row}><View style={{flex:1,gap:4}}><Text style={title}>Manual aircon override</Text>
      <Text style={small}>{pending?"Waiting for confirmation…":!known?"Aircon unavailable":on?(state==="heat"?"Heating":"Cooling"):!canStart?"Off · No available zones":"Off"}</Text></View>
      <Switch accessibilityLabel="Manual aircon override" value={on}
        disabled={pending||!known||(!on&&(!canStart||!mode))}
        onValueChange={value=>onPower(value?mode:"off")} trackColor={{true:p.olive,false:p.line}}/>
    </View>
    {!on && known && <View style={{flexDirection:"row",gap:8}}>
      {modes.map(m=><Pressable accessibilityRole="button" accessibilityState={{selected:m===mode}} key={m} disabled={pending}
        style={{...button,backgroundColor:m===mode?p.clayShade:p.surface}} onPress={()=>choose(m)}>
        <Text style={{color:m===mode?p.terracotta:p.muted}}>{m==="heat"?"Heat":"Cool"}</Text></Pressable>)}
    </View>}
  </View>;
}

function request(fields){
  return new Promise((resolve,reject)=>{
    const id="rooms-"+Math.random().toString(36).slice(2);
    const finish=()=>{clearTimeout(timer);window.removeEventListener("message",receive);};
    function receive(e){
      if(e.source!==parent||e.origin!==location.origin||e.data?.id!==id)return;
      finish();e.data.error?reject(new Error(e.data.error)):resolve(e.data.state);
    }
    const timer=setTimeout(()=>{finish();reject(new Error("Could not confirm the controller state."));},25000);
    window.addEventListener("message",receive);
    parent.postMessage({type:"ehome-room-controls",id,...fields},location.origin);
  });
}

export function HouseholdRooms(){
  const [data,set]=useState(null),[error,E]=useState(""),[pending,P]=useState(false),[room,R]=useState(null);
  useEffect(()=>{
    if(pending)return;
    let alive=true,timer;
    async function read(){
      try{const d=await request({action:"read"});if(alive)set(d);}
      catch(e){if(alive){set(null);E(e.message);}}
      finally{if(alive)timer=setTimeout(read,5000);}
    }
    read();return ()=>{alive=false;clearTimeout(timer);};
  },[pending]);
  async function command(fields){
    P(true);E("");
    try{set(await request(fields));if(fields.action==="band")R(null);}
    catch(e){E(e.message);}
    finally{P(false);}
  }
  return <View style={{gap:12}}>
    {error!=="" && <Text accessibilityLiveRegion="polite" style={{color:p.amber}}>{error}</Text>}
    {!data && !error && <Text style={small}>Reading room settings…</Text>}
    {data?.rooms.map(r=><View key={r.name} style={{gap:8}}>
      <Pressable accessibilityRole="button" accessibilityLabel={"Edit "+r.name+" comfort range"} disabled={pending||!r.mapped}
        onPress={()=>R(room===r.name?null:r.name)} style={{...row,backgroundColor:r.open?p.oliveShade:p.surface,padding:12,borderRadius:8}}>
        <View><Text style={title}>{r.name}</Text><Text style={small}>{r.band.join("–")} °C</Text></View>
        <Text style={small}>{r.temp==null?"—":r.temp.toFixed(1)+" °C"}  ›</Text>
      </Pressable>
      {room===r.name && <RangeEditor name={r.name} band={r.band} busy={pending} onSave={([low,high])=>command({action:"band",room:r.name,low,high})}/>}
    </View>)}
    <ManualControl state={data?.state} modes={(data?.modes??[]).filter(m=>m==="cool"||m==="heat")} pending={pending}
      canStart={data?.rooms.some(r=>r.open&&r.allowed)&&data?.rooms.every(r=>r.known&&(!r.open||r.allowed))}
      onPower={mode=>command({action:"power",mode})}/>
  </View>;
}
