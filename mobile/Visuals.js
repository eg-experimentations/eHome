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
  Text as ST,
  Defs,
  LinearGradient,
  Stop,
  G,
} from "react-native-svg";
import { sample, tempAt, clock, rooms } from "./demo";

const pine = "#f0f6ff",
  mint = "#bca4ff";
export function Mark({ size = 33 }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36">
      <Rect width="36" height="36" rx="10" fill={palette.terracotta} />
      <Path
        d="M6 23 L15 10 L19 10 L12 23 Z M15 26 L24 13 L29 13 L20 26 Z"
        fill={palette.charcoal}
      />
    </Svg>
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
  const [width, W] = React.useState(600);
  const w = Math.max(250, width),
    h = 154,
    x0 = 32,
    x1 = w - 10,
    y1 = h - 21,
    y0 = 10;
  const x = (m) => x0 + ((x1 - x0) * m) / 1440;
  const min = kind === "temperature" ? Math.min(17,band[0]) : 0,
    max = kind === "temperature" ? Math.max(28,band[1]) : kind === "soc" ? 100 : 8;
  const y = (v) => y1 - ((v - min) / (max - min)) * (y1 - y0);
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
  const ticks =
    kind === "temperature"
      ? [18, 21, 24, 27]
      : kind === "soc"
        ? [0, 25, 50, 75, 100]
        : [0, 2, 4, 6, 8];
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
          Math.min(1439, Math.round((((px - x0) / (x1 - x0)) * 1440) / 5) * 5),
        ),
      );
  }
  return (
    <View onLayout={(e) => W(e.nativeEvent.layout.width)}>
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
              x={x(900)}
              y={y0}
              width={x(1260) - x(900)}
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
            {ticks.map((v) => (
              <G key={v}>
                <Line
                  x1={x0}
                  y1={y(v)}
                  x2={x1}
                  y2={y(v)}
                  stroke={palette.line}
                  strokeDasharray="3 4"
                />
                <ST fontFamily="sans-serif"
                  x={x0 - 7}
                  y={y(v) + 3}
                  textAnchor="end"
                  fontSize="10"
                  fill={palette.muted}
                >
                  {v}
                </ST>
              </G>
            ))}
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
            {[0, 360, 720, 1080, 1440].map((v) => (
              <ST fontFamily="sans-serif"
                key={v}
                x={x(v)}
                y={h - 3}
                textAnchor={v === 1440 ? "end" : v === 0 ? "start" : "middle"}
                fontSize="10"
                fill={palette.muted}
              >
                {v === 1440 ? "24:00" : clock(v)}
              </ST>
            ))}
            <Line
              x1={x(cursor)}
              x2={x(cursor)}
              y1={y0}
              y2={y1}
              stroke={palette.stone}
              strokeDasharray="3 3"
            />
            {keys.map((k) => (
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
