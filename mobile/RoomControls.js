import React,{useEffect,useState} from "react";
import {Platform,Pressable,Switch,Text,TextInput,View} from "react-native";
import {palette as p} from "./palette";

import {formatWindows,parseWindows} from "./roomSchedules";

export const livePanel=Platform.OS==="web" && typeof window!=="undefined" &&
  window.parent!==window && window.location.pathname.startsWith("/local/ehome/");
const row={flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8};
const choiceRow={...row,minHeight:44,paddingHorizontal:12,borderRadius:8};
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
  Custom:"Choose which rooms can receive automatic comfort.",
  Holiday:"Pause automatic comfort until you return."
};

export function AutomationType({mode,onSelect,busy=false}){
  return <View style={{gap:8,paddingBottom:14,borderBottomWidth:1,borderColor:p.line}}>
    <Text style={title}>Automation type</Text>
    <View accessibilityRole="radiogroup" accessibilityLabel="Automation type"
      style={{flexDirection:"row",gap:4,padding:4,backgroundColor:p.surface,borderRadius:10}}>
      {Object.keys(automationDescriptions).map(name=><Pressable key={name} accessibilityRole="radio"
        accessibilityState={{checked:name===mode,disabled:busy}} disabled={busy} onPress={()=>onSelect(name)}
        style={{flex:1,minHeight:44,alignItems:"center",justifyContent:"center",borderRadius:7,backgroundColor:name===mode?p.clayShade:p.surface}}>
        <Text style={{fontWeight:name===mode?"700":"500",color:name===mode?p.terracotta:p.muted}}>{name}</Text>
      </Pressable>)}
    </View>
    <Text style={small}>{automationDescriptions[mode]}</Text>
  </View>;
}

export function RoomSelection({names,preferences,busy=false,onChange}){
  function toggle(name){
    const {selected,main}=preferences;
    const next=selected.includes(name)?selected.filter(n=>n!==name):[...selected,name];
    onChange({selected:next,main:next.includes(main)?main:next[0]??null});
  }
  return <View style={{gap:8,padding:12,backgroundColor:p.surface,borderRadius:8}}>
    <Text style={title}>Rooms included in advice</Text>
    {names.map(name=>{
      const included=preferences.selected.includes(name);
      return <Pressable key={name} accessibilityRole="checkbox" accessibilityState={{checked:included}}
        disabled={busy} onPress={()=>toggle(name)} style={{...choiceRow,backgroundColor:included?p.oliveShade:"transparent"}}>
        <Text style={title}>{name}</Text><Text style={small}>{included?"✓ Included":"Excluded"}</Text>
      </Pressable>;
    })}
  </View>;
}

function RoomPreferences({data,busy,save}){
  const [editor,edit]=useState(null);
  const prefs=data.preferences;
  function action(label,onPress,disabled=false,expanded){
    return <Pressable accessibilityRole="button" accessibilityState={{expanded}} disabled={disabled||busy} onPress={onPress}
      style={{...button,opacity:disabled||busy?0.5:1}}><Text style={{color:p.terracotta}}>{label}</Text></Pressable>;
  }
  const persist=next=>save({action:"preferences",...next,previous:prefs});
  if(!prefs)return <Text style={small}>Update the household controller to edit room selection.</Text>;
  return <View style={{gap:10}}>
    {data.automationType && <AutomationType mode={data.automationType} busy={busy} onSelect={async mode=>{
      if(mode!==data.automationType && !await save({action:"automationType",mode,previous:data.automationType}))return;
      if(mode==="Custom")edit("selection");else edit(null);
    }}/>}
    <View style={row}><Text style={title}>{prefs.selected.length} {prefs.selected.length===1?"room":"rooms"} selected</Text>{action("Edit selection",()=>edit(editor==="selection"?null:"selection"),false,editor==="selection")}</View>
    <View style={row}><View><Text style={small}>Adviser main zone</Text><Text style={title}>{prefs.main??"None selected"}</Text></View>
      {action("Change adviser zone",()=>edit(editor==="main"?null:"main"),!prefs.selected.length,editor==="main")}</View>
    {editor==="selection" && <RoomSelection names={data.rooms.map(r=>r.name)} preferences={prefs} busy={busy} onChange={persist}/>}
    {editor==="main" && <View style={{gap:8,padding:12,backgroundColor:p.surface,borderRadius:8}}>
      <Text style={title}>Choose adviser main zone</Text>
      {prefs.selected.map(name=><Pressable key={name} accessibilityRole="button" accessibilityState={{selected:name===prefs.main}}
        disabled={busy} style={{...choiceRow,backgroundColor:name===prefs.main?p.oliveShade:"transparent"}} onPress={async()=>{
          if(await persist({selected:prefs.selected,main:name}))edit(null);
        }}>
        <Text style={title}>{name}</Text><Text style={small}>{prefs.main===name?"Current":"Choose"}</Text>
      </Pressable>)}
    </View>}
  </View>;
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
    {data && <RoomPreferences data={data} busy={pending} save={command}/>}
    {data?.rooms.map(r=><View key={r.name} style={{gap:8}}>
      <Pressable accessibilityRole="button" accessibilityLabel={"Edit "+r.name+" settings"} disabled={pending||!r.mapped}
        onPress={()=>R(room===r.name?null:r.name)} style={{...row,backgroundColor:r.open?p.oliveShade:p.surface,padding:12,borderRadius:8}}>
        <View><Text style={title}>{r.name}</Text><Text style={small}>{r.band.join("–")} °C{Number.isFinite(r.target)?" · Target "+r.target+" "+r.unit:""}</Text></View>
        <Text style={small}>{r.temp==null?"—":r.temp.toFixed(1)+" °C"}  ›</Text>
      </Pressable>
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
