import React,{useEffect,useState} from "react";
import {Platform,Pressable,Switch,Text,TextInput,View} from "react-native";
import {roomStatus} from "./roomStatus.mjs";
import {palette as p} from "./palette";

import {formatWindows,parseWindows} from "./roomSchedules";

export const livePanel=Platform.OS==="web" && typeof window!=="undefined" &&
  window.parent!==window && window.location.pathname.startsWith("/local/ehome/");
const row={flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8};
const title={color:p.limestone,fontWeight:"600",fontSize:15};
const small={color:p.muted,fontSize:13};
const button={paddingHorizontal:13,paddingVertical:10,borderRadius:8,backgroundColor:p.clayShade};

export function TargetEditor({name,value,unit="°C",min=16,max=32,step=1,editable=true,busy=false,onSave}){
  const [draft,setDraft]=useState(value);
  useEffect(()=>setDraft(value),[name,value]);
  function adjust(direction){
    const tick=(draft-min)/step;
    const next=direction>0?Math.floor(tick+1e-6)+1:Math.ceil(tick-1e-6)-1;
    setDraft(Number((min+next*step).toFixed(4)));
  }
  const changed=Number.isFinite(draft) && draft!==value;
  return <View style={{gap:8,padding:12,borderRadius:10,borderWidth:1,borderColor:p.line,backgroundColor:p.surface}}>
    <Text style={title}>Target temperature</Text>
    <View style={{...row,flexWrap:"wrap"}}>
      <View style={{flexDirection:"row",alignItems:"center",gap:12}}>
        {[-1,0,1].map(d=>{
          if(d===0)return <Text key={d} style={{...title,fontSize:21,minWidth:62,textAlign:"center"}}>{Number.isFinite(draft)?draft+" "+unit:"—"}</Text>;
          const disabled=busy||!editable||!Number.isFinite(draft)||(d<0?draft<=min:draft>=max);
          return <Pressable key={d} accessibilityRole="button" accessibilityLabel={(d<0?"Decrease":"Increase")+" target for "+name}
            disabled={disabled} onPress={()=>adjust(d)} style={{...button,width:44,height:44,alignItems:"center",justifyContent:"center",opacity:disabled?0.4:1}}>
            <Text style={{color:p.terracotta,fontSize:18}}>{d<0?"−":"+"}</Text></Pressable>;
        })}
      </View>
      {editable && <Pressable accessibilityRole="button" accessibilityLabel={"Save target for "+name} disabled={busy||!changed}
        onPress={()=>onSave(draft)} style={{...button,opacity:busy||!changed?0.5:1}}>
        <Text style={{color:p.terracotta}}>{busy?"Saving…":"Save target"}</Text></Pressable>}
    </View>
    {!editable && <Text style={small}>Target control unavailable</Text>}
  </View>;
}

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

export function ScheduleEditor({name,windows,onSave,busy=false}){
  const saved=formatWindows(windows);
  const [draft,setDraft]=useState(saved);
  useEffect(()=>setDraft(saved),[name,saved]);
  const parsed=parseWindows(draft);
  const changed=parsed && formatWindows(parsed)!==saved;
  return <View style={{gap:8}}>
    <Text style={title}>Daily schedule · Perth</Text>
    <Text style={small}>Use 24-hour times. Separate periods with a comma. Clear the hours to turn scheduling off.</Text>
    <TextInput accessibilityLabel={name+" daily schedule"} value={draft} onChangeText={setDraft}
      autoCorrect={false} autoCapitalize="none" editable={!busy} placeholder="Off" placeholderTextColor={p.muted}
      style={{color:p.limestone,borderColor:p.line,borderWidth:1,borderRadius:8,padding:10}}/>
    {!parsed && <Text style={small}>Example: 07:00–10:00, 18:00–21:00</Text>}
    <Pressable accessibilityRole="button" accessibilityLabel={"Save schedule for "+name} disabled={busy||!changed}
      onPress={()=>onSave(parsed)} style={{...button,alignSelf:"flex-end",opacity:busy||!changed?0.5:1}}>
      <Text style={{color:p.terracotta}}>Save schedule</Text></Pressable>
  </View>;
}

export function ManualControl({state,modes,onPower,canStart,pending=false,zoneStatus}){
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
    {zoneStatus && <Text style={small}>{zoneStatus}</Text>}
    {!on && known && <View style={{flexDirection:"row",gap:8}}>
      {modes.map(m=><Pressable accessibilityRole="button" accessibilityState={{selected:m===mode}} key={m} disabled={pending}
        style={{...button,backgroundColor:m===mode?p.clayShade:p.surface}} onPress={()=>choose(m)}>
        <Text style={{color:m===mode?p.terracotta:p.muted}}>{m==="heat"?"Heat":"Cool"}</Text></Pressable>)}
    </View>}
  </View>;
}

export function requestHousehold(fields){
  return new Promise((resolve,reject)=>{
    const id="rooms-"+Math.random().toString(36).slice(2);
    const finish=()=>{clearTimeout(timer);window.removeEventListener("message",receive);};
    function receive(e){
      if(e.source!==parent||e.origin!==location.origin||e.data?.id!==id)return;
      finish();e.data.error?reject(new Error(e.data.error)):resolve(e.data.state);
    }
    const timer=setTimeout(()=>{finish();reject(new Error("Could not confirm the controller state."));},fields.action==="power"?150000:25000);
    window.addEventListener("message",receive);
    parent.postMessage({type:"ehome-room-controls",id,...fields},location.origin);
  });
}

const automationDescriptions={
  Default:"Use the saved rooms with their schedules.",
  Holiday:"Pause automatic comfort until you return."
};

export function AutomationType({mode,onSelect,busy=false}){
  return <View style={{gap:8,paddingBottom:14,borderBottomWidth:1,borderColor:p.line}}>
    <Text style={title}>Automation type</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel="Automation type"
      style={{flexDirection:"row",gap:4,padding:4,backgroundColor:p.surface,borderRadius:10}}>
      {Object.keys(automationDescriptions).map(name=><Pressable key={name} accessibilityRole="radio"
        aria-checked={name===mode} accessibilityState={{checked:name===mode,disabled:busy}} disabled={busy} onPress={()=>onSelect(name)}
        style={{flex:1,minHeight:44,alignItems:"center",justifyContent:"center",borderRadius:7,backgroundColor:name===mode?p.clayShade:p.surface}}>
        <Text style={{fontWeight:name===mode?"700":"500",color:name===mode?p.terracotta:p.muted}}>{name}</Text>
      </Pressable>)}
    </View>
    <Text style={small}>{automationDescriptions[mode]}</Text>
  </View>;
}

export function RoomRow({name,detail,reading,preferences,status,names,busy=false,onChange,onEdit}){
  const included=preferences?.selected.includes(name);
  const savedMain=preferences?.main===name;
  const {main,tone,mark,label}=status;
  const accent=tone==="running"?p.olive:tone==="standby"?p.amber:p.muted;
  const background=tone==="running"?p.oliveShade:tone==="standby"?p.clayShade:p.surface;
  function save(makeMain){
    if(!preferences || busy || (makeMain && savedMain))return;
    const selected=names.filter(n=>n===name ? makeMain || !included : preferences.selected.includes(n));
    const nextMain=makeMain ? name : selected.includes(preferences.main) ? preferences.main : selected[0]??null;
    onChange({selected,main:nextMain});
  }
  return <View style={{flexDirection:"row",alignItems:"center",backgroundColor:background,borderRadius:8}}>
    {preferences && <Pressable accessibilityRole="checkbox" accessibilityLabel={name+", "+label+". "+(included?"Remove from":"Add to")+" saved selection"}
      aria-checked={mark==="−"?"mixed":Boolean(mark)} accessibilityState={{checked:mark==="−"?"mixed":Boolean(mark),disabled:busy}} disabled={busy} onPress={()=>save(false)}
      style={{minWidth:44,minHeight:48,alignItems:"center",justifyContent:"center"}}>
      <View style={{width:21,height:21,borderWidth:1.5,borderRadius:5,borderColor:accent,
        backgroundColor:mark==="✓"?accent:"transparent",alignItems:"center",justifyContent:"center"}}>
        {Boolean(mark) && <Text style={{color:mark==="✓"?p.charcoal:accent,fontSize:15,fontWeight:"700"}}>{mark}</Text>}
      </View>
    </Pressable>}
    <Pressable accessibilityRole="button" accessibilityLabel={name+(main?", main room":"")+", "+label+", "+detail+", "+reading}
      accessibilityHint="Tap for settings. Hold to make this the main room." disabled={busy}
      onPress={onEdit} onLongPress={preferences?()=>save(true):undefined}
      accessibilityActions={preferences?[{name:"makeMain",label:"Set as main room"}]:undefined}
      onAccessibilityAction={e=>{if(e.nativeEvent.actionName==="makeMain")save(true);}}
      style={{...row,flex:1,minHeight:58,paddingHorizontal:10,paddingVertical:8}}>
      <View style={{flex:1,gap:3}}>
        <View style={{flexDirection:"row",alignItems:"center",gap:6}}>
          <Text style={{...title,flexShrink:1}}>{name}</Text>
          {main && <Text style={{fontWeight:"700",color:p.amber,backgroundColor:p.clayShade,fontSize:12,
            borderRadius:4,overflow:"hidden",paddingHorizontal:5,paddingVertical:2}}>M</Text>}
        </View>
        <Text style={{...small,color:accent}}>{label}</Text>
        <Text style={small}>{detail}</Text>
      </View>
      <Text style={small}>{reading}{onEdit?"  ›":""}</Text>
    </Pressable>
  </View>;
}

export function RoomHint(){
  return <Text style={small}>Tap the checkbox to edit saved rooms. Hold a room to save it as main. M follows MyZone during an AC session.</Text>;
}

export function HouseholdRooms(){
  const [data,set]=useState(null),[error,E]=useState(""),[pending,P]=useState(false),[room,R]=useState(null);
  useEffect(()=>{
    if(pending)return;
    let alive=true,timer;
    async function read(){
      try{const d=await requestHousehold({action:"read"});if(alive)set(d);}
      catch(e){if(alive){set(null);E(e.message);}}
      finally{if(alive)timer=setTimeout(read,5000);}
    }
    read();return ()=>{alive=false;clearTimeout(timer);};
  },[pending]);
  async function command(fields){
    P(true);E("");
    try{set(await requestHousehold(fields));R(null);return true;}
    catch(e){E(e.message);}
    finally{P(false);}
  }
  return <View style={{gap:12}}>
    {error!=="" && <Text accessibilityLiveRegion="polite" style={{color:p.amber}}>{error}</Text>}
    {!data && !error && <Text style={small}>Reading room settings…</Text>}
    {data?.automationType && <AutomationType mode={data.automationType==="Custom"?"Default":data.automationType} busy={pending}
      onSelect={mode=>{if(mode!==data.automationType)command({action:"automationType",mode,previous:data.automationType});}}/>}
    {data && (data.preferences?<RoomHint/>:<Text style={small}>Update the household controller to edit room selection.</Text>)}
    {data?.rooms.map(r=><View key={r.name} style={{gap:8}}>
      <RoomRow name={r.name} status={roomStatus({mode:data.state,activity:data.activity,zone:r,
        reference:data.eZoneReference,selected:data.preferences?.selected.includes(r.name),savedMain:data.preferences?.main===r.name})} reading={r.temp==null?"—":r.temp.toFixed(1)+" °C"}
        detail={r.band.join("–")+" °C"+(Number.isFinite(r.target)?" · Target "+r.target+" "+r.unit:"")}
        names={data.rooms.map(other=>other.name)} preferences={data.preferences} busy={pending}
        onEdit={r.mapped?()=>R(room===r.name?null:r.name):undefined}
        onChange={next=>command({action:"preferences",...next,previous:data.preferences})}/>
      {room===r.name && <TargetEditor name={r.name} value={r.target} unit={r.unit} min={r.min} max={r.max} step={r.step}
        editable={!!r.editableTarget} busy={pending} onSave={temperature=>command({action:"target",room:r.name,temperature})}/>}
      {room===r.name && Array.isArray(r.windows) && <ScheduleEditor name={r.name} windows={r.windows} busy={pending} onSave={windows=>command({action:"schedule",room:r.name,windows})}/>}
      {room===r.name && <RangeEditor name={r.name} band={r.band} busy={pending} onSave={([low,high])=>command({action:"band",room:r.name,low,high})}/>}
    </View>)}
    <ManualControl state={data?.state} modes={(data?.modes??[]).filter(m=>m==="cool"||m==="heat")} pending={pending}
      zoneStatus={(data?.preferences?.main ? "Manual start uses the selected rooms and their set temperatures. Main zone · "+data.preferences.main : "Select rooms and a main zone to start.") + (data?.eZoneReference ? " · Last reported eZone main zone: "+data.eZoneReference : "")}
      canStart={!!data?.preferences?.selected?.length}
      onPower={mode=>command({action:"power",mode,preferences:data.preferences,
        targets:Object.fromEntries(data.rooms.filter(r=>data.preferences?.selected.includes(r.name)).map(r=>[r.name,r.target]))})}/>
  </View>;
}
