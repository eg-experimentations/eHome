import React, {useState} from "react";
import {Pressable, Text, View} from "react-native";
import {Check, ChevronDown, ChevronUp} from "lucide-react-native";
import Svg, {Rect} from "react-native-svg";
import {palette} from "./palette";

const tone = {cool:palette.olive, heat:palette.terracotta, planned:palette.amber};
export function Activity({names, intervals}) {
  const [selected,select] = useState(null);
  const [open,setOpen] = useState(false);
  const current = names.includes(selected) ? selected : null;
  const Arrow = open ? ChevronUp : ChevronDown;
  const visible = names.includes(selected) ? [selected] : names;
  return <View style={{gap:9}}>
    <Text style={{color:palette.limestone,fontSize:18,fontWeight:"700"}}>AC activity</Text>
    <View style={{width:"100%"}}>
      <Pressable accessibilityRole="button" accessibilityLabel={"Choose AC activity rooms: "+(current??"All rooms")}
        accessibilityState={{expanded:open}} onPress={()=>setOpen(value=>!value)}
        style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",minHeight:44,paddingHorizontal:12,
          borderWidth:1,borderColor:palette.line,borderRadius:8}}>
        <Text style={{color:palette.limestone}}>{current??"All rooms"}</Text>
        <Arrow size={17} color={palette.muted}/>
      </Pressable>
      {open && <View style={{paddingHorizontal:12}}>
        {[null,...names].map(name=><Pressable key={name??"all"} accessibilityRole="button"
          accessibilityLabel={"AC activity: "+(name??"All rooms")} accessibilityState={{selected:name===current}}
          onPress={()=>{select(name);setOpen(false);}}
          style={{minHeight:44,flexDirection:"row",justifyContent:"space-between",alignItems:"center"}}>
          <Text style={{color:palette.limestone}}>{name??"All rooms"}</Text>
          {name===current && <Check size={16} color={palette.terracotta}/>}
        </Pressable>)}
      </View>}
    </View>
    {visible.map(name=>{
      const runs=intervals[name]||[];
      return <View key={name}><Text style={{color:palette.muted,fontSize:12}}>{name}</Text>
        <Svg width="100%" height={13} viewBox="0 0 1440 13" preserveAspectRatio="none"
          accessibilityLabel={name+" activity: "+runs.filter(r=>r[2]!=="off").length+" recorded intervals"}>
          {runs.map(([a,b,mode],i)=><Rect key={i} x={a} y={2} width={Math.max(0,b-a)} height={9}
            fill={mode==="off"?palette.line:mode==="planned"?"none":tone[mode]}
            stroke={mode==="planned"?tone.planned:"none"} strokeDasharray="6 4"/>)}
        </Svg></View>;
    })}
    <View style={{flexDirection:"row",justifyContent:"space-between"}}>{["00:00","06:00","12:00","18:00","24:00"].map(t=><Text key={t} style={{color:palette.muted,fontSize:10}}>{t}</Text>)}</View>
    <Text style={{color:palette.muted,fontSize:12}}>Olive cooling · Terracotta heating · Grey off · Dashed planned · Gaps unobserved</Text>
  </View>;
}
