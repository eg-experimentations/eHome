import {useChartDismiss} from "./useChartDismiss";
import React,{useState} from "react";
import {Text,View} from "react-native";
import Svg,{Circle,Path,Line} from "react-native-svg";
import {ChartAxes,chartAxes} from "./ChartAxes";
import {palette as p} from "./palette";
import {YearOutlook} from "./YearOutlook";
import months from "./cost-benchmark.json";

const money = value=>new Intl.NumberFormat("en-AU",{style:"currency",currency:"AUD"}).format(value);

const muted={color:p.muted,fontSize:13,lineHeight:19};
const heading={color:p.limestone,fontSize:18,fontWeight:"700"};
const row={flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:12};

function dayBudget(day,benchmark="controller"){
  const [year,month]=day.split("-").map(Number);
  return months[month-1][benchmark]/new Date(Date.UTC(year,month,0)).getUTCDate();
}

function AmountBar({label,value,color,min,max,gutter,onMeasure}){
  const [width,setWidth]=useState(0);
  const [labelWidth,setLabelWidth]=useState(0);
  const drawable=Math.max(0,width-gutter);
  const scale=drawable/(max-min || 1);
  const zero=-min*scale;
  const end=zero+value*scale;
  const barWidth=Math.abs(end-zero);
  const inside=labelWidth>0 && barWidth>=labelWidth+16;
  const right=Math.max(zero,end);
  const amount=money(value);
  return <View accessible accessibilityLabel={label+", "+amount} style={{gap:5}}>
    <Text style={{color:p.limestone,fontSize:13}}>{label}</Text>
    <View onLayout={e=>setWidth(e.nativeEvent.layout.width)} style={{height:29,justifyContent:"center"}}>
      <View style={{position:"absolute",left:Math.min(zero,end),width:barWidth,height:27,
        backgroundColor:color,borderRadius:4}}/>
      <View style={{position:"absolute",left:zero,width:1,top:0,bottom:0,backgroundColor:p.muted}}/>
      <Text onLayout={e=>{const w=e.nativeEvent.layout.width;setLabelWidth(w);onMeasure(w);}}
        style={{position:"absolute",left:inside?right-labelWidth-8:right+6,
          color:inside?p.charcoal:color,fontSize:13,fontWeight:"700",fontVariant:["tabular-nums"],opacity:width&&labelWidth?1:0}}>
        {amount}
      </Text>
    </View>
  </View>;
}

function Accumulation({days,through,finished}){
  const [widest,setWidest]=useState(0);
  const recorded=(days||[]).filter(r=>r.day<=through && r.covered>0 && Number.isFinite(r.actual));
  const matched=recorded.filter(r=>(r.day<through || finished) && r.covered>=1440-1/60);
  const actual=matched.reduce((sum,r)=>sum+r.actual,0);
  const predicted=matched.reduce((sum,r)=>sum+dayBudget(r.day),0);
  const previous=matched.reduce((sum,r)=>sum+dayBudget(r.day,"previous"),0);
  const total=recorded.reduce((sum,r)=>sum+r.actual,0);
  const min=Math.min(0,actual,predicted,previous), max=Math.max(0,actual,predicted,previous);
  const measure=w=>setWidest(last=>Math.max(last,w));
  return <View style={{gap:12,borderTopWidth:1,borderColor:p.line,paddingTop:18}}>
    <Text style={heading}>Cumulative expenditure</Text>
    {!recorded.length?<Text style={muted}>{days?"No recorded cost through "+through+".":"Accumulated costs unavailable."}</Text>:<>
      <Text style={muted}>{recorded[0].day} — {through} · Perth</Text>
      <View style={row}><Text style={muted}>Total recorded cost</Text><Text style={heading}>{money(total)}</Text></View>
      {!!matched.length && <View style={{gap:12,padding:14,backgroundColor:p.surface,borderColor:p.line,borderWidth:1,borderRadius:12}}>
        {[["Cumulative cost",actual,p.terracotta],["Predicted cumulative cost",predicted,p.amber],
          ["Previous year cumulative cost",previous,p.olive]].map(([label,value,color])=>
          <AmountBar key={label} label={label} value={value} color={color} min={min} max={max}
            gutter={min<0?widest+8:0} onMeasure={measure}/>)}
      </View>}
      <Text style={muted}>{matched.length
        ? "Based on "+matched.length+" complete "+(matched.length===1?"day":"days")+". Prediction and previous-year costs use monthly benchmarks."
        : "The cumulative comparison starts with the first complete Perth day."} The recorded total includes partial days.</Text>
    </>}
  </View>;
}

const series=[
  {key:"previous",label:"Previous expenditure",color:p.amber},
  {key:"current",label:"Current expenditure",color:p.terracotta},
  {key:"saving",label:"Difference saved",color:p.olive},
];

function ReturnTrend(){
  const [width,resize]=useState(340),[selection,pick]=useState(null);
  const plotRef=useChartDismiss(selection!=null,pick);
  const periods=Array.from({length:12},(_,i)=>{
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
    <Text style={{color:p.olive,fontSize:24,fontWeight:"700"}}>{money(active.saving)} <Text style={muted}>cumulative savings</Text></Text>
    <Text style={muted}>April 2025 – March 2026 · Modelled cumulative electricity costs. Savings are the difference between the previous and current setups.</Text>
    <View ref={plotRef} onLayout={e=>resize(e.nativeEvent.layout.width)} onStartShouldSetResponder={()=>true} onResponderGrant={scrub}
      onResponderMove={scrub} style={{touchAction:"none"}}>
      <View pointerEvents="none"><Svg width="100%" height={176} accessibilityLabel="Cumulative previous expenditure, current expenditure and savings in Australian dollars">
        <ChartAxes axes={chart} formatX={v=>points[Math.round(v*last/100)].label}/>
        {selection!=null && <Line x1={axes.x(position(index))} x2={axes.x(position(index))} y1={axes.top} y2={axes.bottom} stroke={p.muted} strokeDasharray="3 4"/>}
        {series.map(s=><React.Fragment key={s.key}>
          <Path d={points.map((pt,i)=>(i?"L":"M")+axes.x(position(i))+" "+axes.y(pt[s.key])).join(" ")} fill="none" stroke={s.color} strokeWidth={2}/>
          {selection!=null && <Circle cx={axes.x(position(index))} cy={axes.y(active[s.key])} r={3} fill={s.color}/>}
        </React.Fragment>)}
      </Svg></View>
    </View>
    <Text style={muted}>Through {active.label} · Drag to inspect</Text>
    {series.map(s=><View key={s.key} style={row}><Text style={{color:s.color}}>{s.label}</Text><Text style={heading}>{money(active[s.key])}</Text></View>)}
  </View>;
}

export function RoiReport({day,actual,covered=0,finished,demo=false,costDays}){
  const budget=dayBudget(day);
  const observed=Number.isFinite(actual)&&covered>0;
  const complete=observed&&finished&&covered>=1440-1/60;
  const diff=actual-budget, cents=Math.round(diff*100);
  return <View style={{gap:18}}>
    <View style={{gap:6}}><Text style={heading}>Daily expenditure</Text>
      {complete?<><Text style={{color:cents>0?p.terracotta:p.olive,fontSize:26,fontWeight:"700"}}>
        {cents===0?"On prediction":money(Math.abs(diff))+(cents>0?" over prediction":" under prediction")}
      </Text><Text style={muted}>Actual − predicted · {diff>=0?"+":"−"}{Math.abs(100*diff/budget).toFixed(1)}%{demo?" · Demo readings":""}</Text></>
      :<Text style={muted}>{observed?"Partial day · "+Math.floor(covered)+" of 1,440 minutes covered.":"No measured cost available for this date."} Daily variance requires a complete Perth day.</Text>}
    </View>
    <Accumulation days={costDays} through={day} finished={finished}/>
    <YearOutlook key={day} days={costDays} day={day} finished={finished} budgetForDay={dayBudget} money={money}/>
    <ReturnTrend/>
  </View>;
}
