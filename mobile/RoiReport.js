import React,{useState} from "react";
import {Pressable,Text,View} from "react-native";
import Svg,{Circle,Path,Line} from "react-native-svg";
import {ChartAxes,chartAxes} from "./ChartAxes";
import {palette as p} from "./palette";
import months from "./cost-benchmark.json";

const money = value=>new Intl.NumberFormat("en-AU",{style:"currency",currency:"AUD"}).format(value);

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

const series=[
  {key:"previous",label:"Previous expenditure",color:p.amber},
  {key:"current",label:"Current expenditure",color:p.terracotta},
  {key:"saving",label:"Difference saved",color:p.olive},
];

function ReturnTrend({day,days=[],finished}){
  const [width,resize]=useState(340),[recorded,selectRecorded]=useState(false),[selection,pick]=useState(null);
  const available=(days||[]).filter(r=>r.day<=day && (r.day<day || finished) &&
    r.covered>=1440-1/60 && Number.isFinite(r.actual)).sort((a,b)=>a.day.localeCompare(b.day));
  // Match previous-household costs to the same complete Perth days as the observations.
  const periods=recorded ? available.map(r=>{
    const [year,month]=r.day.split("-").map(Number);
    return {label:r.day.slice(8)+"/"+r.day.slice(5,7),previous:months[month-1].previous/new Date(Date.UTC(year,month,0)).getUTCDate(),current:r.actual};
  }) : Array.from({length:12},(_,i)=>{
    const m=months[(i+3)%12];
    return {label:["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][m.month-1],previous:m.previous,current:m.controller};
  });
  let previous=0,current=0;
  const points=periods.map(period=>{
    previous+=period.previous;
    current+=period.current;
    return {label:period.label,previous,current,saving:previous-current};
  });
  const last=points.length-1;
  const index=Math.min(selection??last,last);
  const active=points[index];
  const axes=chartAxes([0,100], [0,...points.flatMap(v=>series.map(s=>v[s.key]))],width,150,"AUD");
  const position=i=>last>0?100*i/last:0;
  const labels=Array.from(new Set([0,Math.round(last/3),Math.round(2*last/3),last])).filter(i=>i>=0);
  const chart={...axes,time:{...axes.time,ticks:labels.map(position)}};
  function scrub(e){
    const px=e.nativeEvent.locationX??e.nativeEvent.offsetX;
    if(Number.isFinite(px)) pick(Math.round(axes.minuteAt(px)*last/100));
  }
  return <View style={{gap:12,borderTopWidth:1,borderColor:p.line,paddingTop:18}}>
    <Text style={heading}>Projected return on investment</Text>
    <View style={{flexDirection:"row",gap:16}}>{["Projection","Recorded"].map((label,i)=><Pressable key={label}
      accessibilityRole="button" accessibilityState={{selected:recorded===Boolean(i)}}
      onPress={()=>{selectRecorded(Boolean(i));pick(null);}} style={{minHeight:44,justifyContent:"center",borderBottomWidth:2,borderColor:recorded===Boolean(i)?p.terracotta:"transparent"}}>
      <Text style={{color:recorded===Boolean(i)?p.limestone:p.muted}}>{label}</Text></Pressable>)}</View>
    {active ? <>
      <Text style={{color:p.olive,fontSize:24,fontWeight:"700"}}>{money(active.saving)} <Text style={muted}>cumulative savings</Text></Text>
      <Text style={muted}>{recorded?"Recorded net costs and the previous-household benchmark, accumulated over complete recorded days.":"April 2025 – March 2026 · Modelled cumulative electricity costs. Savings are the difference between the previous and current setups."}</Text>
      <View onLayout={e=>resize(e.nativeEvent.layout.width)} onStartShouldSetResponder={()=>true} onResponderGrant={scrub}
        onResponderMove={scrub} style={{touchAction:"none"}}>
        <View pointerEvents="none"><Svg width="100%" height={176} accessibilityLabel="Cumulative previous expenditure, current expenditure and savings in Australian dollars">
          <ChartAxes axes={chart} formatX={v=>points[Math.round(v*last/100)].label}/>
          <Line x1={axes.x(position(index))} x2={axes.x(position(index))} y1={axes.top} y2={axes.bottom} stroke={p.muted} strokeDasharray="3 4"/>
          {series.map(s=><React.Fragment key={s.key}>
            <Path d={points.map((pt,i)=>(i?"L":"M")+axes.x(position(i))+" "+axes.y(pt[s.key])).join(" ")} fill="none" stroke={s.color} strokeWidth={2}/>
            <Circle cx={axes.x(position(index))} cy={axes.y(active[s.key])} r={3} fill={s.color}/>
          </React.Fragment>)}
        </Svg></View>
      </View>
      <Text style={muted}>Through {recorded?available[index].day:active.label} · Drag to inspect</Text>
      {series.map(s=><View key={s.key} style={row}><Text style={{color:s.color}}>{s.label}</Text><Text style={heading}>{money(active[s.key])}</Text></View>)}
    </>:<Text style={muted}>The recorded comparison starts with the first complete Perth day.</Text>}
  </View>;
}

export function RoiReport({day,actual,covered=0,finished,demo=false,costDays}){
  const budget=dayBudget(day);
  const observed=Number.isFinite(actual)&&covered>0;
  const complete=observed&&finished&&covered>=1440-1/60;
  const diff=actual-budget, cents=Math.round(diff*100);
  const items=[{label:"Controller prediction · full day",value:budget,color:p.amber}];
  if(observed) items.push({label:complete?"Actual daily cost":"Recorded cost so far",value:actual,color:p.terracotta});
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
    <ReturnTrend day={day} days={costDays} finished={finished}/>
  </View>;
}
