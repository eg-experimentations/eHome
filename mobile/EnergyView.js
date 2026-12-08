import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, View, Text } from "react-native";
import Svg, { Circle, Defs, G, Image as SceneImage, Line, LinearGradient, Path, Stop, Text as Label } from "react-native-svg";
import { sample } from "./demo";

import { palette, powerColors as tones } from "./palette";
const Pulse = Animated.createAnimatedComponent(Path);
const routes = [
  { key: "solar", x: 15, y: 20, d: "M19 44 V65 L151 108" },
  { key: "home", x: 278, y: 20, d: "M278 44 V67 L232 125" },
  { key: "battery", x: 15, y: 280, d: "M19 258 V239 L110 186" },
  { key: "grid", x: 278, y: 280, d: "M278 258 V237 L236 207" },
];

export function PowerScene({ power, live }) {
  const phase = useRef(new Animated.Value(0)).current;
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled().then(value => mounted && setReduced(value)).catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => { mounted = false; sub.remove(); };
  }, []);
  useEffect(() => {
    if (reduced || !live) return;
    const loop = Animated.loop(Animated.timing(phase, {
      toValue: 1, duration: 1700, easing: Easing.linear, useNativeDriver: false, isInteraction: false,
    }));
    loop.start();
    return () => loop.stop();
  }, [phase, reduced, live]);
  // Paths start at the label. Positive values travel towards the house.
  const watts = { solar: power.pv, home: -power.load, battery: power.battery, grid: power.grid };
  const names = {solar:"SOLAR",home:"HOME",battery:power.battery<0?"CHARGING":"DISCHARGING",grid:power.grid<0?"GRID EXPORT":"GRID IMPORT"};
  return <View style={{width:"100%",maxWidth:500,alignSelf:"center",aspectRatio:360/308}}>
    <Svg width="100%" height="100%" viewBox="0 0 360 308"
      accessibilityLabel={routes.map(({key}) => names[key]+" "+Math.abs(watts[key]).toFixed(2)+" kilowatts").join(", ")}>
      <SceneImage x={12} y={47} width={336} height={212} preserveAspectRatio="xMidYMid meet"
        href={require("./assets/house-isometric.png")} />
      {routes.map(({key,x,y,d}) => {
        const amount=watts[key], color=tones[key];
        return <G key={key}>
          <Path d={d} fill="none" stroke={palette.stone} strokeWidth="1.5" opacity=".55" />
          {Math.abs(amount)>.005 && <Pulse d={d} fill="none" stroke={color} strokeLinecap="round"
            strokeWidth="2.4" strokeDasharray="5 33"
            strokeDashoffset={phase.interpolate({inputRange:[0,1],outputRange:[0,amount>0?-38:38]})} />}
          <Label fontFamily="sans-serif" x={x} y={y} fill={color} fontSize="16" fontWeight="600">{Math.abs(amount).toFixed(2)} kW</Label>
          <Label fontFamily="sans-serif" x={x} y={y+15} fill={color} fontSize="10" letterSpacing=".8">{names[key]}</Label>
        </G>;
      })}
    </Svg>
  </View>;
}

function suppliedLoad(minute) {
  const p=sample(minute);
  const solar=Math.min(p.pv,p.load);
  const battery=Math.min(Math.max(0,p.battery),p.load-solar);
  return [solar,battery,Math.max(0,p.load-solar-battery)];
}

export function EnergyToday({ now }) {
  const [width,setWidth]=useState(350);
  const points=[];
  let kwh=0;
  for(let m=0; m<now; m+=5) points.push(m);
  points.push(now);
  const values=points.map(suppliedLoad);
  const sum = (v, n) => v.slice(0,n).reduce((a,b)=>a+b,0);
  for(let i=1;i<points.length;i++) kwh+=(points[i]-points[i-1])/120*(sum(values[i-1],3)+sum(values[i],3));
  const x=m=>4+(width-8)*m/1440;
  const baseline=143;
  const scale=Math.max(4,Math.ceil(Math.max(...values.map(v=>sum(v,3)))));
  const y=v=>baseline-126*v/scale;
  const trace=n=>points.map((m,i)=>x(m).toFixed(2)+" "+y(sum(values[i],n)).toFixed(2));
  const colors=[tones.solar,tones.battery,tones.grid];
  return <View onLayout={e=>setWidth(e.nativeEvent.layout.width)} style={{gap:8}}>
    <Text style={{color:palette.muted,fontSize:13}}>Total used today</Text>
    <Text style={{color:tones.home,fontSize:30,fontWeight:"600"}}>{kwh.toFixed(1)} <Text style={{fontSize:16,color:palette.muted}}>kWh</Text></Text>
    <Svg width="100%" height={173} accessibilityLabel={"Today's house consumption by energy source, "+kwh.toFixed(1)+" kilowatt-hours"}>
      <Defs>{colors.map((c,i)=><LinearGradient key={c} id={"supply"+i} x1="0%" y1="0%" x2="0%" y2="100%">
        <Stop offset="0" stopColor={c} stopOpacity=".55"/><Stop offset="1" stopColor={c} stopOpacity=".22"/>
      </LinearGradient>)}</Defs>
      {[1,2,3,4].map(i=><Line key={i} x1="4" x2={width-4} y1={y(scale*i/4)} y2={y(scale*i/4)} stroke="#ffffff" opacity=".06"/>)}
      {colors.map((c,i)=>{
        const top=trace(i+1), bottom=trace(i).reverse();
        return <G key={c}><Path d={"M"+top.join(" L")+" L"+bottom.join(" L")+" Z"} fill={"url(#supply"+i+")"}/>
          <Path d={points.map((_,j)=>(values[j][i]>.004 && j && values[j-1][i]>.004?"L":"M")+top[j]).join(" ")} fill="none" stroke={c} strokeWidth="1.5"/></G>;
      })}
      <Line x1="4" x2={width-4} y1={baseline} y2={baseline} stroke="#72777c"/>
      {[360,720,1080].map((m,i)=><Label fontFamily="sans-serif" key={m} x={x(m)} y="166" textAnchor="middle" fill={palette.muted} fontSize="11">{["6 AM","12 PM","6 PM"][i]}</Label>)}
    </Svg>
    <View style={{flexDirection:"row",gap:18}}>{["Solar","Battery","Grid"].map((n,i)=>
      <Text key={n} style={{color:colors[i],fontSize:12}}>● {n}</Text>)}</View>
  </View>;
}
