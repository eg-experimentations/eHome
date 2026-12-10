import {useChartDismiss} from "./useChartDismiss";
import {EnergyTooltip,energyPointAt} from "./EnergyTooltip";
import {chartAxes,ChartAxes} from "./ChartAxes";
import React,{useState} from "react";
import {View,Text} from "react-native";
import Svg,{Path,Line,Circle} from "react-native-svg";
import {palette,powerColors} from "./palette";

export function MeasuredPowerChart({rows,snapshot,start,field="pv",height=168,inPlotReading=false}) {
  const [width,resize]=useState(340), [selection,pick]=useState(null);
  const plotRef=useChartDismiss(selection!=null,pick);
  const now=Date.now()/1000, end=start+86400;
  const measured=rows.map(r=>({at:r.at,kw:r.power[field]})).filter(p=>
    Number.isFinite(p.kw) && p.at>=start && p.at<=now && p.at<end);
  const latest={at:Date.parse(snapshot?.updated)/1000,kw:snapshot?.power?.[field]};
  if(Number.isFinite(latest.kw) && latest.at>=start && latest.at<end && latest.at<=now &&
      (!measured.length || latest.at>measured[measured.length-1].at)) measured.push(latest);

  if(!measured.length) return null;
  const axes=chartAxes(measured.map(p=>(p.at-start)/60),measured.map(p=>p.kw),width,height-26,"kW");
  const x=at=>axes.x((at-start)/60);
  const {y}=axes;
  const label=field==="load"?"Household demand":"Measured solar";
  const color=field==="load"?powerColors.home:powerColors.solar;
  const clock=at=>new Date((at+8*3600)*1000).toISOString().slice(11,16);
  const solid=measured.map((p,i)=>(i && p.at-measured[i-1].at<=360?"L":"M")+x(p.at)+" "+y(p.kw)).join(" ");
  const point=selection==null?null:
    inPlotReading ? energyPointAt(measured,selection) : measured.reduce((best,p)=>Math.abs(p.at-selection)<=360 && (!best || Math.abs(p.at-selection)<Math.abs(best.at-selection))?p:best,null);
  const cursor = selection == null ? null : x(point?.at ?? selection);
  function scrub(e){
    const px=e.nativeEvent.locationX??e.nativeEvent.offsetX;
    if(Number.isFinite(px)) pick(start+axes.minuteAt(px)*60);
  }
  return <View style={{gap:7}}>
    <Text style={{color:palette.muted}}>{label} (kW)</Text>
    <View ref={plotRef} onLayout={e=>resize(e.nativeEvent.layout.width)} onStartShouldSetResponder={()=>true}
      onResponderTerminationRequest={()=>false} onResponderGrant={scrub} onResponderMove={scrub} style={{touchAction:"none"}}>
      <View pointerEvents="none"><Svg width="100%" height={height} accessibilityLabel={label+" in kilowatts"}>
        <ChartAxes axes={axes}/>
        {solid!=="" && <Path d={solid} fill="none" stroke={color} strokeWidth={2}/>}
        {measured.map((p,i)=> (!i || p.at-measured[i-1].at>360) && (!measured[i+1] || measured[i+1].at-p.at>360) ?
          <Circle key={p.at} cx={x(p.at)} cy={y(p.kw)} r={2} fill={color}/> : null)}
        {cursor != null && <React.Fragment>
          <Line x1={cursor} x2={cursor} y1={6} y2={axes.bottom} stroke={palette.limestone} strokeWidth={1.5}/>
          <Circle cx={cursor} cy={6} r={3} fill={palette.limestone}/>
          {point && <Circle cx={cursor} cy={y(point.kw)} r={4} fill={color} stroke={palette.charcoal} strokeWidth={1.5}/>}
          {inPlotReading && <EnergyTooltip axes={axes} cursor={cursor} pointY={point?y(point.kw):null}
            time={clock(point?.at??selection)} metric={label} reading={point?point.kw.toFixed(2)+" kW":"No reading"} color={color}/>}
        </React.Fragment>}
      </Svg></View>
    </View>
    <Text style={{color:palette.muted}}>{selection!=null && !inPlotReading
      ? clock(point?.at??selection)+" AWST · Measured · "+(point?point.kw.toFixed(2)+" kW":"Unavailable")
      : "Perth time · Drag to inspect"}</Text>
  </View>;
}
