import React,{useState} from "react";
import {Pressable,Text,View} from "react-native";
import Svg,{Circle,Line,Path,Text as Label} from "react-native-svg";
import {ChartNoAxesCombined} from "lucide-react-native";
import {chartAxes,ChartAxes,timeLabel,useEnergyChartHeight} from "./ChartAxes";
import {energyPointAt} from "./EnergyTooltip";
import {palette as p,powerColors} from "./palette";

const signals=[
  ["pv","Solar",powerColors.solar],["load","Home",powerColors.home],
  ["grid","Grid",powerColors.grid],["battery","Battery",powerColors.battery],
  ["ev","EV",powerColors.ev],["soc","Charge",powerColors.charge],
];

export function CombinedToggle({selected,onPress}){
  return <Pressable accessibilityRole="button" accessibilityState={{selected}} onPress={onPress}
    style={{alignSelf:"flex-start",flexDirection:"row",alignItems:"center",gap:8,minHeight:44,
      paddingHorizontal:14,borderRadius:12,borderWidth:1,borderColor:selected?p.terracotta:p.line,
      backgroundColor:selected?p.clayShade:p.surface}}>
    <ChartNoAxesCombined size={18} color={p.terracotta}/>
    <Text style={{color:p.limestone,fontWeight:"700"}}>All signals</Text>
  </Pressable>;
}

export function CombinedEnergy({rows,start,snapshot}){
  const [width,resize]=useState(340),[selected,pick]=useState(null);
  const height=useEnergyChartHeight(290);
  const samples=rows.filter(r=>r.at>=start && r.at<start+86400);
  const at=Date.parse(snapshot?.updated)/1000;
  if(snapshot?.power && at>=start && at<start+86400 && (!samples.length || at>samples[samples.length-1].at)){
    samples.push({at,power:snapshot.power});
  }
  const minutes=samples.map(r=>(r.at-start)/60);
  const values=samples.flatMap(r=>signals.filter(([k])=>k!=="soc").map(([k])=>r.power?.[k]).filter(Number.isFinite));
  if(!values.length && !samples.some(r=>Number.isFinite(r.power?.soc))) return null;
  const axes=chartAxes(minutes,[0,...values],width-28,height-26,"kW");
  const y=(key,v)=>key==="soc"?axes.bottom-v/100*(axes.bottom-axes.top):axes.y(v);
  const inspect=e=>{
    const px=e.nativeEvent.locationX??e.nativeEvent.offsetX;
    if(Number.isFinite(px)) pick(start+axes.minuteAt(px)*60);
  };
  const point=selected===null?null:energyPointAt(samples,selected);
  const cursor=selected===null?null:axes.x(((point?.at??selected)-start)/60);
  return <View style={{gap:8}}>
    <View style={{flexDirection:"row",gap:12,flexWrap:"wrap"}}>
      {signals.map(([key,label,color])=><View key={key} style={{flexDirection:"row",alignItems:"center",gap:4}}>
        <View style={{width:12,borderTopWidth:2,borderColor:color,borderStyle:key==="soc"?"dashed":"solid"}}/>
        <Text style={{color:p.muted,fontSize:12}}>{label}{key==="soc"?" (%)":""}</Text>
      </View>)}
    </View>
    <View onLayout={e=>resize(e.nativeEvent.layout.width)} onStartShouldSetResponder={()=>true}
      onResponderTerminationRequest={()=>false} onResponderGrant={inspect} onResponderMove={inspect} style={{touchAction:"none"}}>
      <View pointerEvents="none"><Svg width="100%" height={height} accessibilityLabel="Combined energy trends in kilowatts and battery charge in percent">
        <ChartAxes axes={axes}/>
        <Label x={axes.right+5} y={10} fill={powerColors.charge} fontSize={10}>%</Label>
        {[0,25,50,75,100].map(v=><Label key={v} x={axes.right+5} y={y("soc",v)+3} fill={powerColors.charge} fontSize={10}>{v}</Label>)}
        {signals.map(([key,,color])=>{
          let previous=null;
          const dots=[];
          const path=samples.map((r,i)=>{
            const v=r.power?.[key];
            if(!Number.isFinite(v)){previous=null;return "";}
            const connected=previous!==null && r.at-previous<=360;
            const next=samples[i+1];
            const x=axes.x(minutes[i]),py=y(key,v);
            if(!connected && (!Number.isFinite(next?.power?.[key]) || next.at-r.at>360))
              dots.push(<Circle key={r.at} cx={x} cy={py} r={2} fill={color}/>);
            previous=r.at;
            return (connected?"L":"M")+x+" "+py;
          }).join(" ");
          return <React.Fragment key={key}><Path d={path} fill="none" stroke={color} strokeWidth={2} strokeDasharray={key==="soc"?"5 3":undefined}/>{dots}</React.Fragment>;
        })}
        {cursor!==null && <Line x1={cursor} x2={cursor} y1={axes.top} y2={axes.bottom} stroke={p.limestone}/>}
      </Svg></View>
      {cursor!==null && <View pointerEvents="none" style={{position:"absolute",top:22,
        left:cursor>width/2?axes.left:Math.max(axes.left,axes.right-132),width:132,padding:9,
        borderRadius:8,backgroundColor:p.surface,borderWidth:1,borderColor:p.line}}>
        <Text style={{color:p.limestone,fontSize:12,fontWeight:"700"}}>{timeLabel(Math.round(((point?.at??selected)-start)/60))} AWST</Text>
        {signals.map(([key,label,color])=><Text key={key} style={{color,fontSize:12}}>
          {label} · {Number.isFinite(point?.power?.[key])?point.power[key].toFixed(key==="soc"?1:2)+(key==="soc"?"%":" kW"):"—"}
        </Text>)}
      </View>}
    </View>
    <Text style={{color:p.muted,fontSize:13}}>Perth time (AWST) · Drag to inspect</Text>
  </View>;
}
