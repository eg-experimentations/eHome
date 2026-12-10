import {useChartDismiss} from "./useChartDismiss";
import React,{useMemo,useState} from "react";
import {Text,View} from "react-native";
import Svg,{Path,Line,Rect,Text as Label} from "react-native-svg";
import {LockKeyhole} from "lucide-react-native";
import {chartAxes,ChartAxes} from "./ChartAxes";
import {yearOutlook,requiredDays} from "./yearOutlook.mjs";
import {palette as p} from "./palette";

const muted={color:p.muted,fontSize:13,lineHeight:19};
const formatDate=day=>new Date(day).toLocaleDateString("en-AU",{day:"numeric",month:"short",timeZone:"UTC"});

export function YearOutlook({days,day,finished,budgetForDay,money}){
  const model=useMemo(()=>yearOutlook(days,day,finished,budgetForDay),[days,day,finished,budgetForDay]);
  const {ready,count,start,cutoff,points,fullYear}=model;
  const [width,resize]=useState(320),[cursor,inspect]=useState(null);
  const plotRef=useChartDismiss(cursor!=null,inspect);
  const end=points.length-1,last=points[end];
  const estimate=fullYear?last.cost:model.remaining;
  const difference=estimate-(fullYear?last.budget:model.remainingBudget);
  const axes=chartAxes([Math.min(start,end-1),end],[0,...points.flatMap(pt=>[pt.cost,pt.budget]).filter(Number.isFinite)],width,151,"AUD");
  const ticks=[0,...[3,6,9].map(m=>points.findIndex(pt=>Number(pt.day.slice(5,7))===m+1)),end];
  const chart=start===0?{...axes,time:{...axes.time,ticks}}:axes;
  const asOf=cutoff>=0?points[cutoff].day:(Number(day.slice(0,4))-1)+"-12-31";
  const selected=points[cursor];
  const x=axes.x,y=axes.y;
  function line(field,from,to){
    const path=[];
    for(let i=Math.max(start,from);i<=to;i++){
      const v=points[i][field];
      if(Number.isFinite(v))path.push((path.length?"L":"M")+x(i)+" "+y(v));
    }
    return path.join(" ");
  }
  function scrub(e){
    const px=e.nativeEvent.locationX??e.nativeEvent.offsetX;
    if(Number.isFinite(px))inspect(Math.round(axes.minuteAt(px)));
  }
  return <View style={{gap:12,borderTopWidth:1,borderColor:p.line,paddingTop:18}}>
    <Text style={{color:p.limestone,fontSize:18,fontWeight:"700"}}>Year-end cost outlook</Text>
    {!Array.isArray(days)?<Text style={muted}>Cost history unavailable.</Text>:<>
      {ready?<View style={{gap:4}}>
        <Text style={muted}>{fullYear?"Estimated calendar-year cost":"Estimated additional cost after "+formatDate(asOf)} · through 31 Dec</Text>
        <Text style={{color:p.limestone,fontSize:26,fontWeight:"700"}}>{money(estimate)}</Text>
        <Text style={{color:difference>0?p.terracotta:p.olive}}>{Math.abs(difference)<0.005?"On budget":money(Math.abs(difference))+(difference>0?" above":" below")+" budget"} · based on {count} complete days</Text>
      </View>:<View style={{padding:16,alignItems:"center",gap:7,backgroundColor:p.surface,borderWidth:1,borderColor:p.line,borderRadius:12}}>
        <LockKeyhole size={19} color={p.amber}/>
        <Text style={{color:p.limestone,fontSize:20,fontWeight:"700"}}>{requiredDays-count} more complete {requiredDays-count===1?"day":"days"}</Text>
        <View style={{flexDirection:"row",gap:4}}>{Array.from({length:requiredDays},(_,i)=><View key={i} style={{width:16,height:4,borderRadius:2,backgroundColor:i<count?p.amber:p.line}}/>)}</View>
        <Text style={{...muted,textAlign:"center"}}>{count} of 7 complete days in the last 28. Your spending forecast unlocks at 7.</Text>
      </View>}
      <View style={{flexDirection:"row",gap:16}}>
        {ready && <Text style={{color:p.terracotta}}>● Spending trajectory</Text>}
        <Text style={{color:p.amber}}>● Controller budget</Text>
      </View>
      <View ref={plotRef} onLayout={e=>resize(e.nativeEvent.layout.width)} onStartShouldSetResponder={()=>true} onResponderGrant={scrub} onResponderMove={scrub} style={{touchAction:"none"}}>
        <View pointerEvents="none"><Svg width="100%" height={178} accessibilityLabel="Cumulative electricity cost outlook in Australian dollars">
          <ChartAxes axes={chart} formatX={i=>start>0?formatDate(points[i].day):i===end?"Dec":new Date(points[i].day).toLocaleDateString("en-AU",{month:"short",timeZone:"UTC"})}/>
          {[["budget",p.amber],...(ready?[["cost",p.terracotta]]:[])].map(([field,color])=><React.Fragment key={field}>
            <Path d={line(field,start,cutoff)} stroke={color} strokeWidth={2} fill="none"/>
            <Path d={line(field,Math.max(0,cutoff),end)} stroke={color} strokeWidth={2} strokeDasharray="2 4" strokeLinecap="round" fill="none"/>
          </React.Fragment>)}
          {cutoff>=0 && <Line x1={x(cutoff)} x2={x(cutoff)} y1={axes.top} y2={axes.bottom} stroke={p.muted} strokeDasharray="3 4"/>}
          {selected && <React.Fragment>
            <Line x1={x(cursor)} x2={x(cursor)} y1={axes.top} y2={axes.bottom} stroke={p.limestone}/>
            <Rect x={x(cursor)>width/2?axes.left+2:axes.right-166} y={20} width={164} height={75} rx={7} fill={p.surface} stroke={p.line}/>
            {[formatDate(selected.day), (cursor>cutoff?"Estimated":"Actual")+"  "+(selected.cost===null?"—":money(selected.cost)),
              "Budget  "+(selected.budget===null?"—":money(selected.budget)), "Difference  "+(selected.cost===null?"—":money(selected.cost-selected.budget))].map((t,i)=>
              <Label key={i} x={x(cursor)>width/2?axes.left+10:axes.right-158} y={35+i*15} fontSize={11} fill={p.limestone}>{t}</Label>)}
          </React.Fragment>}
        </Svg></View>
      </View>
      <Text style={muted}>{ready && !fullYear?"Coverage from "+formatDate(points[start].day)+". ":""}{cutoff>=0?"As of "+formatDate(asOf)+" · ":""}Dotted lines show the outlook through December.</Text>
    </>}
  </View>;
}
