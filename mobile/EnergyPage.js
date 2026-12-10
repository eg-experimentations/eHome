import {CombinedEnergy,CombinedToggle} from "./CombinedEnergy";
import {EnergyTooltip} from "./EnergyTooltip";
import {chartAxes,ChartAxes,useEnergyChartHeight} from "./ChartAxes";
import React, { useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";
import { clock, dailyReport, sample } from "./demo";
import { palette, powerColors } from "./palette";

const components = {
  Solar: ["pv", "Solar generation", powerColors.solar],
  Home: ["load", "Household demand", powerColors.home],
  Battery: ["battery", "Battery power", powerColors.battery],
  Grid: ["grid", "Grid exchange", powerColors.grid],
  Charge: ["soc", "Battery state of charge", powerColors.charge],
  EV: ["ev", "EV charging power", powerColors.ev],
};
const ink = { color: palette.limestone };
const muted = { color: palette.muted, fontSize: 13 };
const kwh = value => value.toFixed(2) + " kWh";

export function EnergyPage({ now, DayPick }) {
  const [component, select] = useState("All signals");
  const [day, setDay] = useState(0);
  const [minute, inspect] = useState(null);
  const [width, size] = useState(340);
  const end = day ? 1439 : now;
  const cursor = Math.min(minute ?? end, end);
  const [field, title, color] = components[component] || components.Solar;
  const percent = field === "soc";
  const unit = percent ? "%" : "kW";
  const report = React.useMemo(() => dailyReport(day, day ? 1440 : now), [day, now]);
  // The captured AlphaESS snapshot has aggregate EV power at zero and no port readings.
  const value = m => field === "ev" ? 0 : sample(m, day)[field];
  const points = [];
  for (let m = 0; m < end; m += 5) points.push(m);
  points.push(end);
  const values = points.map(value);
  const chartHeight=useEnergyChartHeight(207);
  const axes=chartAxes(points,values,width,chartHeight-29,unit);
  const {x,y,bottom,left}=axes;
  const line = points.map((m,i) => (i ? "L" : "M") + x(m) + " " + y(values[i])).join(" ");

  function pick(px) {
    const raw = axes.minuteAt(px);
    inspect(points.reduce((nearest,m) => Math.abs(m-raw) < Math.abs(nearest-raw) ? m : nearest, 0));
  }
  const webPick = e => pick(e.clientX - e.currentTarget.getBoundingClientRect().left);
  const gestures = Platform.OS === "web" ? {
    onPointerDown: e => {e.currentTarget.setPointerCapture(e.pointerId); webPick(e);},
    onPointerMove: e => {if (e.currentTarget.hasPointerCapture(e.pointerId)) webPick(e);},
    onKeyDown: e => {
      if (["ArrowLeft","ArrowRight"].includes(e.key)) {
        e.preventDefault();
        const index = points.indexOf(cursor) + (e.key === "ArrowRight" ? 1 : -1);
        inspect(points[Math.max(0, Math.min(points.length-1, index))]);
      }
    },
  } : {
    onStartShouldSetResponder: () => true,
    onResponderGrant: e => pick(e.nativeEvent.locationX),
    onResponderMove: e => pick(e.nativeEvent.locationX),
    onResponderTerminationRequest: () => false,
  };
  const v = value(cursor);
  const direction = field === "grid" ? (v < 0 ? "Exporting" : v > 0 ? "Importing" : "Idle")
    : field === "battery" ? (v < 0 ? "Charging" : v > 0 ? "Discharging" : "Idle") : "";
  const totals = {
    pv: [["Generated", kwh(report.pv)]],
    load: [["Consumed", kwh(report.load)]],
    grid: [["Imported", kwh(Object.values(report.imports).reduce((a,b)=>a+b,0))], ["Exported", kwh(report.exported)]],
    battery: [["Charged", kwh(report.charged)], ["Discharged", kwh(report.discharged)]],
    soc: [["Lowest", Math.min(...values)+"%"], ["Highest", Math.max(...values)+"%"]],
    ev: [["Charged", kwh(0)], ["Individual ports", "No readings"]],
  };
  return <View style={{gap:18}}>
    <CombinedToggle selected={component==="All signals"} onPress={()=>select("All signals")}/>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:15}}>
      {Object.keys(components).map(name => <Pressable key={name} accessibilityRole="button"
        accessibilityLabel={"Show "+components[name][1]} accessibilityState={{selected:component===name}}
        onPress={()=>select(name)} style={{minHeight:44,justifyContent:"center",borderBottomWidth:2,borderColor:component===name?color:"transparent"}}>
        <Text style={{color:components[name][2],fontWeight:component===name?"700":"500"}}>{name}</Text>
      </Pressable>)}
    </ScrollView>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
      <Text style={{...ink,fontSize:20,fontWeight:"700"}}>{component==="All signals"?"Energy trends":title}</Text>
      <DayPick day={day} setDay={d=>{setDay(d);inspect(null);}}/>
    </View>
    {component==="All signals"?<CombinedEnergy key={day} start={0} rows={points.map(m=>({at:m*60,power:{...sample(m,day),ev:0}}))}/>:<>
    <View accessible focusable accessibilityRole="adjustable" accessibilityLabel="Inspect energy trend"
      accessibilityValue={{min:0,max:end,now:cursor,text:clock(cursor)+" AWST, "+title+", "+v.toFixed(percent?0:2)+" "+unit}}
      onLayout={e=>size(e.nativeEvent.layout.width)} {...gestures} style={{touchAction:"none"}}>
      <View pointerEvents="none"><Svg width="100%" height={chartHeight}>
        <ChartAxes axes={axes}/>
        <Path d={line+" L"+x(end)+" "+bottom+" L"+left+" "+bottom+" Z"} fill={color} opacity={0.12}/>
        <Path d={line} stroke={color} strokeWidth={2} fill="none"/>
        <Line x1={x(cursor)} x2={x(cursor)} y1={12} y2={bottom} stroke={palette.muted} strokeDasharray="3 4"/>
        <Circle cx={x(cursor)} cy={y(v)} r={4} fill={color}/>
        {minute!=null && <EnergyTooltip axes={axes} cursor={x(cursor)} pointY={y(v)} time={clock(cursor)}
          metric={direction?component+" · "+direction:title} reading={v.toFixed(percent?0:2)+" "+unit} color={color}/>}
      </Svg></View>
    </View>
    <Text style={muted}>Drag across the trend to inspect a reading.</Text>
    <Text style={{...ink,fontWeight:"700"}}>{day ? "Day totals" : "Today so far"}</Text>
    {totals[field].map(([label, amount])=><View key={label} style={{flexDirection:"row",justifyContent:"space-between"}}>
      <Text style={muted}>{label}</Text><Text style={{color}}>{amount}</Text></View>)}
    </>}
  </View>;
}
