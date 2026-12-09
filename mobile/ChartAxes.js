import React from "react";
import {useWindowDimensions} from "react-native";

export function useEnergyChartHeight(desktopHeight) {
  const {width,height}=useWindowDimensions();
  return Math.min(width,height)<=600 ? Math.round(height*0.60) : desktopHeight;
}
import {Line, Text as Label} from "react-native-svg";
import {palette} from "./palette";

export function timeRange(minutes, width) {
  let first = minutes.length ? Math.max(0, Math.floor(Math.min(...minutes))) : 0;
  let last = minutes.length ? Math.min(1440, Math.ceil(Math.max(...minutes))) : 1440;
  if (first === last) {
    first = Math.max(0, first - 1);
    last = Math.min(1440, last + 1);
  }
  const intervals = Math.min(last-first, Math.max(2, Math.min(6, Math.floor(width/85))));
  const ticks = Array.from({length: intervals+1}, (_, i) => Math.round(first+(last-first)*i/intervals));
  return {first, last, ticks};
}

export function timeLabel(minute) {
  return String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0");
}

export function chartAxes(minutes, values, width, bottom, unit) {
  const time = timeRange(minutes, width-62);
  let low = values.length ? Math.min(...values) : 0;
  let high = values.length ? Math.max(...values) : 1;
  if (low === high) {
    const margin = unit==="%" ? 1 : Math.max(0.1, Math.abs(low)*0.02);
    high += margin;
    low -= margin;
    if (values[0]===0) low=0;
  }
  const rough = Math.max((high-low)/4, 0.001);
  const magnitude = 10**Math.floor(Math.log10(rough));
  const step = ([1,2,2.5,5,10].find(n=>n*magnitude>=rough)??10)*magnitude;
  const minTick = Math.floor(low/step);
  const maxTick = Math.ceil(high/step);
  const ticks = Array.from({length:maxTick-minTick+1}, (_,i)=>Number(((minTick+i)*step).toPrecision(9)))
    .filter(v=>unit!=="%" || (v>=0 && v<=100));
  if (unit==="%") {
    if (ticks[0]>low || !ticks.length) ticks.unshift(0);
    if (ticks[ticks.length-1]<high && ticks[ticks.length-1]<100) ticks.push(100);
  }
  const left=47, right=Math.max(left+1,width-12), top=18;
  const x=m=>left+(m-time.first)/(time.last-time.first)*(right-left);
  const minuteAt=px=>time.first+Math.min(1,Math.max(0,(px-left)/(right-left)))*(time.last-time.first);
  const y=v=>bottom-(v-ticks[0])/(ticks[ticks.length-1]-ticks[0] || 1)*(bottom-top);
  return {time,ticks,unit,left,right,top,bottom,x,y,minuteAt};
}

export function ChartAxes({axes,formatX=timeLabel}) {
  const {time,ticks,unit,left,right,top,bottom,x,y}=axes;
  const label={fontSize:10, fill:palette.muted};
  return <>
    <Label {...label} x={left-6} y={10} textAnchor="end">{unit}</Label>
    {ticks.map(t=><React.Fragment key={t}>
      <Line x1={left} x2={right} y1={y(t)} y2={y(t)} stroke={palette.line}/>
      <Label {...label} x={left-6} y={y(t)+3} textAnchor="end">{String(t)}</Label>
    </React.Fragment>)}
    <Line x1={left} x2={left} y1={top} y2={bottom} stroke={palette.muted}/>
    <Line x1={left} x2={right} y1={bottom} y2={bottom} stroke={palette.muted}/>
    {time.ticks.map(t=><React.Fragment key={t}>
      <Line x1={x(t)} x2={x(t)} y1={bottom} y2={bottom+4} stroke={palette.muted}/>
      <Label {...label} x={x(t)} y={bottom+17} textAnchor={t===time.first?"start":t===time.last?"end":"middle"}>{formatX(t)}</Label>
    </React.Fragment>)}
  </>;
}
