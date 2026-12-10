import {useChartDismiss} from "./useChartDismiss";
import {chartAxes,ChartAxes} from "./ChartAxes";
import React from "react";
import { palette, powerColors } from "./palette";
import {
  View,
  Text,
  Pressable,
  Image,
} from "react-native";
import Svg, {
  Path,
  Rect,
  Circle,
  Line,
  Defs,
  LinearGradient,
  Stop,
  G,
} from "react-native-svg";
import { sample, tempAt, rooms } from "./demo";

const pine = "#f0f6ff",
  mint = "#bca4ff";
export function Mark({ size = 33 }) {
  return (
    <Image
      source={require("./assets/ehome-logo.png")}
      resizeMode="contain"
      accessible={false}
      style={{ width: size, height: size, borderRadius: size / 5 }}
    />
  );
}
export function House() {
  return (
    <Image source={require("./assets/house-isometric.png")} resizeMode="contain"
      accessibilityLabel="Isometric view of the two-storey Perth house with its twin garage and arched balcony"
      style={{width:"100%", height:"100%"}} />
  );
}
export function Gauge({ soc }) {
  const r = 43,
    len = 2 * Math.PI * r;
  return (
    <View
      style={{
        width: 106,
        height: 106,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Svg width={106} height={106} style={{ position: "absolute" }}>
        <Circle
          cx="53"
          cy="53"
          r={r}
          stroke="#2a394d"
          strokeWidth="8"
          fill="none"
        />
        <Circle
          cx="53"
          cy="53"
          r={r}
          fill="none"
          stroke="#6ce4ce"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={len + " " + len}
          strokeDashoffset={len * (1 - soc / 100)}
          rotation="-90"
          origin="53,53"
        />
      </Svg>
      <Text style={{ fontSize: 27, fontWeight: "700", color: pine }}>
        {soc}%
      </Text>
    </View>
  );
}
export const seriesColors = {
  pv: powerColors.solar,
  load: powerColors.home,
  soc: powerColors.charge,
  temperature: palette.limestone,
};
export function Chart({
  kind = "power",
  day = 0,
  now = 820,
  cursor,
  setCursor,
  room = 0,
  band = rooms[room].slice(2,4),
  disabled = [],
  planned = true,
}) {
  const plotRef=useChartDismiss(cursor!=null,setCursor);
  const [width, W] = React.useState(600);
  const w = Math.max(250, width),
    h = 173,
    y1 = h - 21;
  const keys = (
    kind === "power"
      ? ["pv", "load"]
      : kind === "soc"
        ? ["soc"]
        : ["temperature"]
  ).filter((k) => !disabled.includes(k));
  const val = (m, k) =>
    k === "temperature" ? tempAt(m, day, room) : sample(m, day)[k];
  const end = day ? 1440 : now;
  const until=planned ? 1440 : end;
  const values=kind==="temperature" ? [...band] : [];
  for(const key of keys) {
    for(let m=0;m<end;m+=15) values.push(val(m,key));
    for(let m=end;m<until;m+=15) values.push(val(m,key));
    values.push(val(end,key),val(until,key));
  }
  const axes=chartAxes([0,until],values,w,y1,kind==="temperature"?"°C":kind==="soc"?"%":"kW");
  const {x,y,left:x0,right:x1,top:y0}=axes;
  const draw = (a, b, k) => {
    let arr = [];
    for (let m = a; m < b; m += 15) arr.push(m);
    arr.push(b);
    return arr
      .map(
        (m, i) =>
          (i ? "L" : "M") + x(m).toFixed(1) + " " + y(val(m, k)).toFixed(1),
      )
      .join(" ");
  };
  function pick(e) {
    let px = e.nativeEvent.locationX ?? e.nativeEvent.offsetX;
    if (Number.isFinite(px) && setCursor)
      setCursor(
        Math.max(
          0,
          Math.min(1439, Math.round(axes.minuteAt(px) / 5) * 5),
        ),
      );
  }
  return (
    <View ref={plotRef} onLayout={(e) => W(e.nativeEvent.layout.width)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Inspect chart time"
        onPress={pick}
      >
        <View pointerEvents="none">
          <Svg width="100%" height={h}>
            <Defs><LinearGradient id={"area-"+kind} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={seriesColors[keys[0]] || mint} stopOpacity=".18" />
              <Stop offset="1" stopColor={seriesColors[keys[0]] || mint} stopOpacity="0" />
            </LinearGradient></Defs>
            <Rect
              x={x(Math.min(900,until))}
              y={y0}
              width={x(Math.min(1260,until)) - x(Math.min(900,until))}
              height={y1 - y0}
              fill="#2b241f"
            />
            {kind === "temperature" && (
              <Rect
                x={x0}
                y={y(band[1])}
                width={x1 - x0}
                height={y(band[0]) - y(band[1])}
                fill="#343b27"
                opacity=".65"
              />
            )}
            <ChartAxes axes={axes}/>
            {keys.length > 0 && <Path d={draw(0,end,keys[0])+" L"+x(end)+" "+y1+" L"+x0+" "+y1+" Z"} fill={"url(#area-"+kind+")"}/>}
            {keys.map((k) => (
              <G key={k}>
                <Path
                  d={draw(0, end, k)}
                  fill="none"
                  stroke={seriesColors[k]}
                  strokeWidth="2.5"
                />
                {!day && planned && (
                  <Path
                    d={draw(now, 1440, k)}
                    fill="none"
                    stroke={seriesColors[k]}
                    strokeWidth="2"
                    strokeDasharray="5 5"
                  />
                )}
              </G>
            ))}
            {cursor!=null && <Line
              x1={x(cursor)}
              x2={x(cursor)}
              y1={y0}
              y2={y1}
              stroke={palette.stone}
              strokeDasharray="3 3"
            />}
            {cursor!=null && keys.map((k) => (
              <Circle
                key={k}
                cx={x(cursor)}
                cy={y(val(cursor, k))}
                r="3"
                fill={seriesColors[k]}
                stroke="white"
              />
            ))}
          </Svg>
        </View>
      </Pressable>
    </View>
  );
}
