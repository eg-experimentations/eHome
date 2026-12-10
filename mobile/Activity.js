import {timeRange,timeLabel} from "./ChartAxes";
import React, {useState} from "react";
import {Pressable, Text, View} from "react-native";
import {Check, ChevronDown, ChevronUp, Layers} from "lucide-react-native";
import Svg, {Rect,Text as Label} from "react-native-svg";
import {palette} from "./palette";

const tone = {cool:palette.olive, heat:palette.terracotta, cool_mode:"#75854c", heat_mode:"#ad715a", planned:palette.amber, off:"#706357"};
const labelStyle = {color:palette.muted,fontSize:11};
const row = {flexDirection:"row",alignItems:"center"};
const labelWidth = 98;
const modes = [["cool","Cooling"],["heat","Heating"],["off","Off / idle"],["planned","Planned"],["gap","No data"]];

export function Activity({names, intervals}) {
  const [selected,select] = useState(null);
  const [open,setOpen] = useState(false);
  const current = names.includes(selected) ? selected : null;
  const Arrow = open ? ChevronUp : ChevronDown;
  const visible = current ? [current] : names;
  const [width,resize]=useState(300);
  const {first,last,ticks}=timeRange([0,1440],width);
  const position=t=>100*(t-first)/(last-first)+"%";
  return <View style={{gap:14,paddingVertical:8}}>
    <Text style={{color:palette.limestone,fontSize:20,fontWeight:"700"}}>AC activity</Text>
    <View style={{backgroundColor:palette.clayShade,borderRadius:10,overflow:"hidden"}}>
      <Pressable accessibilityRole="button" accessibilityLabel={"Choose AC activity rooms: "+(current??"All rooms")}
        accessibilityState={{expanded:open}} onPress={()=>setOpen(value=>!value)}
        style={{...row,gap:10,minHeight:48,paddingHorizontal:14}}>
        <Layers size={17} color={palette.terracotta}/>
        <Text style={{color:palette.limestone,fontWeight:"600",flex:1}}>{current??"All rooms"}</Text>
        <Arrow size={17} color={palette.terracotta}/>
      </Pressable>
      {open && <View style={{backgroundColor:palette.surface}}>
        {[null,...names].map(name=><Pressable key={name??"all"} accessibilityRole="button"
          accessibilityLabel={"AC activity: "+(name??"All rooms")} accessibilityState={{selected:name===current}}
          onPress={()=>{select(name);setOpen(false);}}
          style={{...row,minHeight:44,paddingHorizontal:14,justifyContent:"space-between",backgroundColor:name===current?palette.oliveShade:"transparent"}}>
          <Text style={{color:palette.limestone}}>{name??"All rooms"}</Text>
          {name===current && <Check size={16} color={palette.olive}/>}
        </Pressable>)}
      </View>}
    </View>
    <View>
      <View style={{...row,marginBottom:5}}>
        <Text style={{...labelStyle,width:labelWidth}}>Room</Text>
        <View onLayout={e=>resize(e.nativeEvent.layout.width)} style={{flex:1}}>
          <Svg width="100%" height={20}>{ticks.map(t=><Label key={t} x={position(t)} y={14}
            textAnchor={t===first?"start":t===last?"end":"middle"} fontSize={10} fill={palette.muted}>{timeLabel(t)}</Label>)}</Svg>
        </View>
      </View>
      {visible.map(name=>{
        const runs=intervals[name]||[];
        return <View key={name} style={{...row,minHeight:34}}>
          <Text style={{width:labelWidth,paddingRight:8,fontSize:12,color:palette.limestone}}>{name}</Text>
          <View style={{flex:1,justifyContent:"center",height:34}}>
            {ticks.map(x=><View key={x} style={{position:"absolute",left:position(x),top:0,bottom:0,width:1,backgroundColor:palette.line,opacity:.5}}/>)}
            <View style={{backgroundColor:palette.surface,borderRadius:3,overflow:"hidden"}}>
              <Svg width="100%" height={12} viewBox={first+" 0 "+(last-first)+" 12"} preserveAspectRatio="none"
                accessibilityLabel={name+" activity: "+runs.filter(r=>r[2]!=="off").length+" recorded intervals"}>
                {runs.map(([a,b,mode],i)=><Rect key={i} x={a} y={1} width={Math.max(0,b-a)} height={10}
                  fill={tone[mode]} opacity={mode==="planned"?.28:1}
                  stroke={mode==="planned"?tone.planned:"none"}/>)}
                {runs.filter(r=>r[2]==="planned").map(([a,b],i)=><Rect key={i} x={a} y={1} width={b-a} height={10}
                  fill="none" stroke={tone.planned} strokeWidth={1.25} vectorEffect="non-scaling-stroke" strokeDasharray="3 2"/>)}
              </Svg>
            </View>
          </View>
        </View>;
      })}
    </View>
    <View style={{...row,flexWrap:"wrap",columnGap:14,rowGap:7}}>
      {[...modes,...[["cool_mode","Cool mode"],["heat_mode","Heat mode"]].filter(([m])=>visible.some(n=>intervals[n]?.some(r=>r[2]===m)))].map(([mode,title])=><View key={mode} style={{...row,gap:5}}>
        <View style={{width:13,height:7,borderRadius:2,backgroundColor:tone[mode]??palette.surface,
          borderColor:mode==="planned"?palette.amber:palette.line,borderWidth:mode==="gap"||mode==="planned"?1:0,
          borderStyle:mode==="planned"?"dashed":"solid"}}/>
        <Text style={labelStyle}>{title}</Text>
      </View>)}
    </View>
  </View>;
}
