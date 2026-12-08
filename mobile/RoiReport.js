import React,{useEffect,useState} from "react";
import {Pressable,Text,TextInput,View} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {palette as p} from "./palette";
import months from "./cost-benchmark.json";

const money = value=>new Intl.NumberFormat("en-AU",{style:"currency",currency:"AUD"}).format(value);
const annualSavings=months.reduce((sum,m)=>sum+m.previous-m.controller,0);
const storageKey="ehome-roi-setup-cost-aud";
const muted={color:p.muted,fontSize:13,lineHeight:19};
const heading={color:p.limestone,fontSize:18,fontWeight:"700"};
const row={flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:12};

function CostBars({items}){
  const min=Math.min(0,...items.map(i=>i.value));
  const max=Math.max(0,...items.map(i=>i.value));
  const percent=v=>100*(v-min)/(max-min||1);
  return <View style={{gap:10}}>{items.map(({label,value,color})=><View key={label} style={{gap:5}}>
    <View style={row}><Text style={muted}>{label}</Text><Text style={{color:p.limestone,fontWeight:"600"}}>{money(value)}</Text></View>
    <View style={{height:8,backgroundColor:p.surface,borderRadius:3,overflow:"hidden"}}>
      <View style={{position:"absolute",height:8,left:Math.min(percent(0),percent(value))+"%",
        width:Math.abs(percent(value)-percent(0))+"%",backgroundColor:color}}/>
      {min<0&&<View style={{position:"absolute",left:percent(0)+"%",width:1,height:8,backgroundColor:p.limestone}}/>}
    </View>
  </View>)}</View>;
}

function dayBudget(day){
  const [year,month]=day.split("-").map(Number);
  return months[month-1].controller/new Date(Date.UTC(year,month,0)).getUTCDate();
}

function Accumulation({days,through,finished}){
  const headingText=<Text style={heading}>Cumulative expenditure</Text>;
  if(!days) return <View style={{gap:6}}>{headingText}<Text style={muted}>Accumulated costs unavailable.</Text></View>;
  const recorded=days.filter(r=>r.day<=through && r.covered>0 && Number.isFinite(r.actual));
  if(!recorded.length) return <View style={{gap:6}}>{headingText}<Text style={muted}>No recorded cost through {through}.</Text></View>;
  const matched=recorded.filter(r=>(r.day<through || finished) && r.covered>=1440-1/60);
  const actual=matched.reduce((sum,r)=>sum+r.actual,0);
  const predicted=matched.reduce((sum,r)=>sum+dayBudget(r.day),0);
  const total=recorded.reduce((sum,r)=>sum+r.actual,0);
  const difference=actual-predicted;
  const calendarDays=Math.round((Date.parse(through)-Date.parse(days[0].day))/86400000)+1;
  return <View style={{gap:10,borderTopWidth:1,borderColor:p.line,paddingTop:18}}>
    {headingText}
    <Text style={muted}>{days[0].day} — {through} · Perth</Text>
    <View style={row}><Text style={muted}>Total recorded cost</Text><Text style={heading}>{money(total)}</Text></View>
    <Text style={muted}>{matched.length} of {calendarDays} days have full coverage. The total includes recorded portions of incomplete days.</Text>
    {matched.length>0?<><CostBars items={[
      {label:"Predicted · complete days",value:predicted,color:p.amber},
      {label:"Actual · complete days",value:actual,color:p.terracotta}
    ]}/>
    <Text style={{color:difference>=0.005?p.terracotta:p.olive,fontSize:17,fontWeight:"600"}}>
      {Math.abs(difference)<0.005?"On cumulative prediction":money(Math.abs(difference))+(difference>0?" above":" below")+" cumulative prediction · "+Math.abs(100*difference/predicted).toFixed(1)+"%"}
    </Text></>:<Text style={muted}>The cumulative comparison starts with the first complete day.</Text>}
  </View>;
}

export function RoiReport({day,actual,covered=0,finished,demo=false,costDays}){
  const [saved,setSaved]=useState(null),[draft,setDraft]=useState(""),[ready,setReady]=useState(false),[error,setError]=useState("");
  useEffect(()=>{
    let active=true;
    AsyncStorage.getItem(storageKey).then(v=>{if(active && v && Number(v)>0){
      setSaved(Number(v));setDraft(v);
    }}).catch(()=>{}).finally(()=>{if(active)setReady(true);});
    return ()=>{active=false;};
  },[]);
  const budget=dayBudget(day);
  const observed=Number.isFinite(actual)&&covered>0;
  const complete=observed&&finished&&covered>=1440-1/60;
  const diff=actual-budget, cents=Math.round(diff*100);
  const items=[{label:"Controller prediction · full day",value:budget,color:p.amber}];
  if(observed) items.push({label:complete?"Actual daily cost":"Recorded cost so far",value:actual,color:p.terracotta});
  const cost=Number(draft);
  const valid=draft.trim()===""||(/^\d+(\.\d{1,2})?$/.test(draft.trim())&&Number.isFinite(cost)&&cost>0);
  async function save(){
    try{
      if(draft.trim()===""){await AsyncStorage.removeItem(storageKey);setSaved(null);}
      else{await AsyncStorage.setItem(storageKey,String(cost));setSaved(cost);}
      setError("");
    }catch{setError("Could not save the setup cost on this device.");}
  }
  return <View style={{gap:18}}>
    <View style={{gap:6}}><Text style={heading}>Daily expenditure</Text>
      {complete?<><Text style={{color:cents>0?p.terracotta:p.olive,fontSize:26,fontWeight:"700"}}>
        {cents===0?"On prediction":money(Math.abs(diff))+(cents>0?" over prediction":" under prediction")}
      </Text><Text style={muted}>Actual − predicted · {diff>=0?"+":"−"}{Math.abs(100*diff/budget).toFixed(1)}%{demo?" · Demo readings":""}</Text></>
      :<Text style={muted}>{observed?"Partial day · "+Math.floor(covered)+" of 1,440 minutes covered.":"No measured cost available for this date."} Daily variance requires a complete Perth day.</Text>}
    </View>
    <CostBars items={items}/>
    <Text style={muted}>The prediction is the modelled monthly cost divided by the days in this month. Both costs include export credits and exclude supply charges.</Text>
    <Accumulation days={costDays} through={day} finished={finished}/>
    <View style={{gap:6,borderTopWidth:1,borderColor:p.line,paddingTop:18}}>
      <Text style={heading}>Projected return on investment</Text>
      <Text style={{color:p.olive,fontSize:23,fontWeight:"700"}}>{money(annualSavings)} / year</Text>
      <Text style={muted}>Modelled saving versus the previous household at 30¢/kWh. The controller uses midday charging, time-of-use prices and overnight grid backup. The April 2025–March 2026 model includes tariff and setup changes.</Text>
    </View>
    <View style={{gap:8}}><Text style={{color:p.limestone,fontWeight:"600"}}>One-off setup cost (AUD)</Text>
      <View style={row}>
        <TextInput accessibilityLabel="One-off setup cost in AUD" editable={ready} value={draft} onChangeText={setDraft} keyboardType="decimal-pad"
          placeholder="Enter cost" placeholderTextColor={p.muted} style={{flex:1,color:p.limestone,padding:10,borderWidth:1,borderColor:p.line,borderRadius:8}}/>
        <Pressable accessibilityRole="button" accessibilityLabel="Save setup cost" disabled={!ready||!valid} onPress={save}
          style={{padding:12,borderRadius:8,backgroundColor:p.clayShade,opacity:ready&&valid?1:.5}}><Text style={{color:p.terracotta}}>Save</Text></Pressable>
      </View>
      <Text style={muted}>{error||(!valid?"Enter a positive amount with up to two decimal places.":"Saved on this device. Include the upfront costs you want to recover.")}</Text>
    </View>
    {saved>0 && <View style={{gap:7}}>
      <View style={row}><Text style={muted}>Projected first-year ROI</Text><Text style={heading}>{((annualSavings-saved)/saved*100).toFixed(1)}%</Text></View>
      <View style={row}><Text style={muted}>Simple payback</Text><Text style={heading}>{(saved/annualSavings*12).toFixed(1)} months</Text></View>
      <Text style={muted}>Based on {money(saved)} upfront and the modelled annual saving. Excludes ongoing maintenance and financing.</Text>
    </View>}
  </View>;
}
