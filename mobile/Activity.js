import {useChartDismiss} from "./useChartDismiss";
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
const trackHeight = 34;
const stateLabels = {cool:"Cooling",heat:"Heating",off:"Off / idle",planned:"Planned",cool_mode:"Cool mode",heat_mode:"Heat mode",gap:"No data"};
const modes = [["cool","Cooling"],["heat","Heating"],["off","Off / idle"],["planned","Planned"],["gap","No data"]];

export function Activity({names, intervals}) {
  const [selected,select] = useState(null);
  const [open,setOpen] = useState(false);
  const current = names.includes(selected) ? selected : null;
  const Arrow = open ? ChevronUp : ChevronDown;
  const visible = current ? [current] : names;
  const [cursor,setCursor]=useState(null);
  const plotRef=useChartDismiss(cursor!=null,setCursor);
  const [width,resize]=useState(300);
  const {first,last,ticks}=timeRange([0,1440],width);
  const position=t=>100*(t-first)/(last-first)+"%";
  const index=cursor ? visible.indexOf(cursor.name) : -1;
  const active=index>=0;
  const runs=active?(intervals[cursor.name]||[]):[];
  // Later entries are drawn on top, including exact transitions from Recorder.
  const hit=active && runs.slice().reverse().find(([a,b])=>a<=cursor.minute && cursor.minute<b);
  const state=hit?.[2]??"gap";
  const accent=state==="off" || state==="gap"?palette.muted:tone[state];
  const height=visible.length*trackHeight;
  const plotX=active?width*cursor.minute/1440:0;
  const tipWidth=Math.min(160,width+labelWidth);
  const anchorX=labelWidth+plotX;
  const tipLeft=Math.max(0,Math.min(labelWidth+width-tipWidth,
    anchorX>=(width+labelWidth)/2?anchorX-tipWidth-9:anchorX+9));
  function inspect(event){
    const {locationX,locationY}=event.nativeEvent;
    if(!Number.isFinite(locationX)||!Number.isFinite(locationY)||!visible.length||width<=0)return;
    const minute=Math.max(0,Math.min(1439,Math.floor(locationX/width*1440)));
    const track=Math.max(0,Math.min(visible.length-1,Math.floor(locationY/trackHeight)));
    setCursor({name:visible[track],minute});
  }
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
          onPress={()=>{select(name);setCursor(null);setOpen(false);}}
          style={{...row,minHeight:44,paddingHorizontal:14,justifyContent:"space-between",backgroundColor:name===current?palette.oliveShade:"transparent"}}>
          <Text style={{color:palette.limestone}}>{name??"All rooms"}</Text>
          {name===current && <Check size={16} color={palette.olive}/>}
        </Pressable>)}
      </View>}
    </View>
    <View ref={plotRef}>
      <View style={{...row,marginBottom:5}}>
        <Text style={{...labelStyle,width:labelWidth}}>Room</Text>
        <View onLayout={e=>resize(e.nativeEvent.layout.width)} style={{flex:1}}>
          <Svg width="100%" height={20}>{ticks.map(t=><Label key={t} x={position(t)} y={14}
            textAnchor={t===first?"start":t===last?"end":"middle"} fontSize={10} fill={palette.muted}>{timeLabel(t)}</Label>)}</Svg>
        </View>
      </View>
      <View style={{minHeight:visible.length===1?56:undefined}}>
      {visible.map(name=>{
        const runs=intervals[name]||[];
        return <View key={name} style={{...row,height:trackHeight}}>
          <Text style={{width:labelWidth,paddingRight:8,fontSize:12,color:palette.limestone}}>{name}</Text>
          <View style={{flex:1,justifyContent:"center",height:trackHeight}}>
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
      {!!visible.length && <View testID="activity-scrubber" style={{position:"absolute",left:labelWidth,right:0,top:0,height,touchAction:"none"}}
        onStartShouldSetResponder={()=>true} onResponderTerminationRequest={()=>false}
        onResponderGrant={inspect} onResponderMove={inspect}/>}
      {active && <View pointerEvents="none" style={{position:"absolute",left:0,right:0,top:0,bottom:0}}>
        <View style={{position:"absolute",left:anchorX,top:0,bottom:0,width:1,backgroundColor:palette.limestone,opacity:.8}}/>
        <View style={{position:"absolute",left:anchorX-4,top:(index+.5)*trackHeight-4,width:9,height:9,
          borderRadius:5,backgroundColor:accent,borderWidth:2,borderColor:palette.limestone}}/>
        <View style={{position:"absolute",left:tipLeft,width:tipWidth,top:Math.max(0,Math.min(height-55,index*trackHeight-11)),
          paddingHorizontal:10,paddingVertical:6,borderRadius:8,backgroundColor:palette.surface,
          borderWidth:1,borderColor:palette.line}}>
          <Text style={{color:palette.limestone,fontSize:12,fontWeight:"600",fontVariant:["tabular-nums"]}}>{timeLabel(cursor.minute)} AWST</Text>
          <Text style={{color:palette.muted,fontSize:12}}>{cursor.name} · <Text style={{color:accent,fontWeight:"700"}}>{stateLabels[state]}</Text></Text>
        </View>
      </View>}
      </View>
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
