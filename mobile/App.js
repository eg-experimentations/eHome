import { palette, powerColors } from "./palette";
import React, { useEffect, useState } from "react";
import {
  View,
  StatusBar,
  Text,
  Pressable,
  ScrollView,
  Modal,
  SafeAreaView,
  useWindowDimensions,
  Platform,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  LayoutDashboard,
  Layers,
  ChartNoAxesCombined,
  FileText,
  House as HomeIcon,
  ChevronDown,
  ArrowUpRight,
  ArrowRight,
  Sun,
  BatteryCharging,
  PlugZap,
  Clock3,
  MapPin,
  SlidersHorizontal,
  Check,
  X,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  Pause,
  Play,
  Wind,
  Sofa,
  BedDouble,
  BedSingle,
  Monitor,
  Armchair,
  DoorOpen,
  Dumbbell,
  Power,
  Zap,
  Radio,
  History,
  Info,
} from "lucide-react-native";
import { ControllerStatus } from "./ControllerStatus";
import { EnergyPage } from "./EnergyPage";
import { EnergyToday, PowerScene } from "./EnergyView";
import { House, Mark, Chart, seriesColors } from "./Visuals";
import {
  sample,
  tempAt,
  rooms,
  incidents,
  clock,
  tariff,
  dailyReport,
  importRates,
  exportRate,
  dateName,
  eligible,
} from "./demo";

const C = {
  ink: palette.limestone,
  muted: palette.muted,
  line: palette.line,
  bg: palette.charcoal,
  card: palette.surface,
  dark: "#593c31",
  lime: palette.terracotta,
};
const row = { flexDirection: "row", alignItems: "center" },
  between = { ...row, justifyContent: "space-between" },
  card = {
    paddingVertical: 10,
    gap: 12,
  };
const icons = {
  Sofa,
  BedDouble,
  BedSingle,
  Monitor,
  Armchair,
  DoorOpen,
  Dumbbell,
};
const nav = [
  ["Overview", LayoutDashboard],
  ["Energy", Zap],
  ["Rooms", Layers],
  ["History & plan", ChartNoAxesCombined],
  ["Reports", FileText],
];
const hints = {
  Overview: "Live energy, room comfort and the next controller decision.",
  Energy: "AlphaESS · Synthetic readings",
  Rooms: "Room temperatures, occupancy and automatic cooling eligibility.",
  "History & plan": "Compare observed readings with the plan for each day.",
  Reports: "Daily costs, energy use and controller incidents.",
};
const key = "current-demo-preferences-v1";
function T({ children, size = 14, bold = false, color = C.ink, style = {} }) {
  return (
    <Text
      style={[
        {
          fontSize: size,
          color,
          fontWeight: bold ? "700" : "400",
          lineHeight: Math.round(size * 1.35),
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
function Btn({ children, onPress, style = {}, label, disabled = false }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }) => [
        {
          ...row,
          gap: 7,
          borderRadius: 9,
          paddingHorizontal: 10,
          paddingVertical: 7,
          backgroundColor: hovered ? "#302923" : "transparent",
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
        },
        style,
      ]}
    >
      {children}
    </Pressable>
  );
}
function Pill({ children, tone = "green" }) {
  const amber = tone === "amber";
  return (
    <View
      style={{
        ...row,
        alignSelf: "flex-start",
        gap: 5,
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 16,
        backgroundColor: amber ? "#382d1d" : "#303523",
      }}
    >
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 4,
          backgroundColor: amber ? "#ffc16e" : palette.olive,
        }}
      />
      <T size={11} bold color={amber ? "#ffd18b" : palette.olive}>
        {children}
      </T>
    </View>
  );
}
function Label({ children }) {
  return (
    <T size={10} bold color={C.muted} style={{ letterSpacing: 1.25 }}>
      {children}
    </T>
  );
}
function Head({ title, link, onPress }) {
  return (
    <View style={between}>
      <T size={18} bold>
        {title}
      </T>
      {link && (
        <Btn onPress={onPress}>
          <T size={12} bold>
            {link}
          </T>
          <ArrowUpRight size={14} color={C.ink} />
        </Btn>
      )}
    </View>
  );
}
function DataRow({ label, value, color = C.ink }) {
  return (
    <View
      style={{
        ...between,
        gap: 10,
        paddingVertical: 7,
        borderBottomWidth: 1,
        borderColor: "#39322b",
      }}
    >
      <T size={13} color={C.muted}>
        {label}
      </T>
      <T size={13} bold color={color}>
        {value}
      </T>
    </View>
  );
}
function DayPick({ day, setDay }) {
  return (
    <View
      style={{
        ...row,
        gap: 1,
        borderColor: C.line,
        borderWidth: 1,
        backgroundColor: C.card,
        borderRadius: 10,
      }}
    >
      <Btn
        label="Previous day"
        disabled={day >= 6}
        onPress={() => setDay(day + 1)}
      >
        <ChevronLeft size={16} color={C.muted} />
      </Btn>
      <CalendarDays size={14} color={C.muted} />
      <T size={12}>{day ? dateName(day) : "Today"}</T>
      <Btn label="Next day" disabled={!day} onPress={() => setDay(day - 1)}>
        <ChevronRight size={16} color={C.muted} />
      </Btn>
    </View>
  );
}
export default function App() {
  const { width } = useWindowDimensions(),
    wide = width >= 970,
    split = width >= 740;
  const [tab, setTab] = useState("Overview"),
    [sheet, S] = useState(""),
    [mode, M] = useState("Default"),
    [selected, Sel] = useState(["Living room", "Main bedroom", "Study"]),
    [mainZone, setMainZone] = useState("Living room"),
    [logPage, setLogPage] = useState(null),
    [reportDay, setReportDay] = useState(0),
    [draft, D] = useState([]),
    [loaded, L] = useState(false),
    [live, Live] = useState(true),
    [now, N] = useState(820),
    [day, Day] = useState(0),
    [cursor, Cur] = useState(820),
    [room, R] = useState(0),
    [issue, I] = useState(0),
    [acks, Acks] = useState([]),
    [hidden, H] = useState([]),
    [issueFilter, F] = useState("All");
  useEffect(() => {
    AsyncStorage.getItem(key)
      .then((s) => {
        if (s) {
          let v = JSON.parse(s);
          M(({ Normal: "Default", "Selected rooms": "Custom" })[v.mode] || v.mode || "Default");
          Sel(v.selected);
          setMainZone(v.selected.includes(v.mainZone) ? v.mainZone : v.selected[0] || null);
          Acks(v.acks || []);
        }
      })
      .catch(() => {})
      .finally(() => L(true));
  }, []);
  useEffect(() => {
    if (loaded)
      AsyncStorage.setItem(key, JSON.stringify({ mode, selected, mainZone, acks })).catch(
        () => {},
      );
  }, [loaded, mode, selected, mainZone, acks]);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => N((m) => (m < 1439 ? m + 1 : 820)), 15000);
    return () => clearInterval(id);
  }, [live]);
  const power = sample(now),
    allow = eligible(mode, selected),
    target = allow.length ? "Reassess room comfort" : "Comfort paused",
    next = Math.floor(now / 15 + 1) * 15;
  const go = (t) => {
      setTab(t);
      setLogPage(null);
      S("");
    },
    edit = () => {
      D([...selected]);
      S("mode");
    },
    openRoom = (i) => {
      R(i);
      S("room");
    };
  const planRoom = allow.includes(mainZone) ? mainZone : allow[0];
  const reports = React.useMemo(() => tab === "Reports"
    ? Array.from({length:7}, (_, i) => dailyReport(i, i ? 1440 : now)) : [], [tab, now]);
  const report = reports[reportDay];
  const money = value => new Intl.NumberFormat("en-AU",{style:"currency",currency:"AUD"}).format(value);
  const outline = {
      borderWidth: 1,
      borderColor: C.line,
      backgroundColor: palette.surface,
    },
    primary = {
      backgroundColor: C.dark,
      paddingVertical: 11,
      paddingHorizontal: 16,
      justifyContent: "center",
    };
  function tabBar() {
    return (
      <View style={{backgroundColor:palette.charcoal, borderTopWidth:1, borderColor:C.line,
        paddingBottom:Platform.OS==="web" ? "env(safe-area-inset-bottom, 0px)" : 0}}>
        <View accessibilityRole="tablist" style={{...row, width:"100%", maxWidth:600, alignSelf:"center"}}>
          {nav.map(([name, Icon]) => {
            const active = tab === name;
            return (
              <Pressable key={name} accessibilityRole="tab" accessibilityLabel={name}
                accessibilityState={{selected:active}} onPress={() => go(name)}
                style={({pressed}) => ({flex:1, minHeight:61, alignItems:"center", justifyContent:"center",
                  gap:3, opacity:pressed ? 0.7 : 1})}>
                <View style={{alignItems:"center", justifyContent:"center", width:47, height:28, borderRadius:14,
                  backgroundColor:active ? "#493027" : "transparent"}}>
                  <Icon size={19} color={active ? C.lime : C.muted} />
                </View>
                <T size={11} bold={active} color={active ? C.lime : C.muted}>{name}</T>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  function chartBlock(kind) {
    return (
      <Chart
        kind={kind}
        day={day}
        now={now}
        cursor={cursor}
        setCursor={Cur}
        room={room}
        disabled={hidden}
      />
    );
  }
  function roomsList(compact) {
    return rooms
      .slice(0, compact ? 3 : 8)
      .map(([name, temp, lo, hi, icon], i) => {
        const Icon = icons[icon];
        return (
          <Pressable
            key={name}
            accessibilityRole="button"
            onPress={() => openRoom(i)}
            style={({ hovered }) => ({
              ...between,
              gap: 7,
              paddingVertical: 10,
              paddingHorizontal: 3,
              backgroundColor: hovered ? "#322923" : "transparent",
              borderBottomWidth: 1,
              borderColor: "#39322b",
            })}
          >
            <View style={{ ...row, gap: 10 }}>
              <View
                style={{
                  padding: 9,
                  backgroundColor: "#322b24",
                  borderRadius: 10,
                }}
              >
                <Icon size={18} color={palette.stone} />
              </View>
              <View>
                <T size={14} bold>
                  {name}
                </T>
                <T size={11} color={C.muted}>
                  {allow.includes(name) ? "Eligible" : "Excluded"} · {lo}–{hi}°C
                </T>
              </View>
            </View>
            <View style={{ ...row, gap: 7 }}>
              <T bold>{tempAt(now, 0, i).toFixed(1)}°</T>
              <ChevronRight size={14} color={C.muted} />
            </View>
          </Pressable>
        );
      });
  }
  function overview() {
    return (
      <>
        <View style={{flexDirection:split?"row":"column",gap:split?42:22,alignItems:split?"center":"stretch"}}>
          <View style={{flex:split?1:undefined}}>
            <Pressable accessibilityRole="button" accessibilityLabel="Open Energy from house" onPress={()=>go("Energy")}>
              <PowerScene power={power} live={live}/>
            </Pressable>
            <Btn label="Inspect energy readings" onPress={()=>S("energy")} style={{alignSelf:"flex-start",paddingHorizontal:0}}>
              <T size={13} color={C.muted}>Energy readings</T><ArrowUpRight size={14} color={C.muted}/>
            </Btn>
          </View>
          <View style={{flex:split?1:undefined,gap:8}}>
            <Head title="Energy today" link="Energy" onPress={()=>go("Energy")}/>
            <EnergyToday now={now}/>
          </View>
        </View>
        <View style={{...between,flexWrap:"wrap",gap:10,paddingVertical:12}}>
          <View style={{gap:4}}><Label>NEXT DECISION · {clock(next)}</Label><T bold>{target}</T></View>
          <Btn onPress={()=>go("History & plan")}><T>View plan</T><ArrowRight size={14} color={C.muted}/></Btn>
        </View>
        <View style={{flexDirection:split?"row":"column",gap:split?42:22}}>
          <View style={{flex:split?1:undefined,gap:7}}>
            <Head title="Battery reserve"/>
            <T size={26} bold color={powerColors.charge}>{power.soc}% <T size={14} color={C.muted}>· {(power.soc*.12).toFixed(1)} of 12 kWh</T></T>
            <DataRow label="Backup reserve" value="1.5 kWh"/><DataRow label="15:00 projection" value="96%"/>
          </View>
          <View style={{flex:split?1:undefined,gap:5}}><Head title="Room comfort" link="All" onPress={()=>go("Rooms")}/>{roomsList(true)}</View>
        </View>
      </>
    );
  }
  function history() {
    const point = sample(cursor, day);
    return (
      <>
        <View style={{ ...between, flexWrap: "wrap", gap: 8 }}>
          <DayPick day={day} setDay={Day} />
          <T size={12} color={C.muted}>
            Perth time · tap a chart to inspect
          </T>
        </View>
        {!day && (
          <View style={card}>
            <Head title="Today's plan" />
            <DataRow label="Midday grid charging" value="None proposed" />
            <DataRow
              label="Charging deadline"
              value="14:55 planned · 15:00 cutoff"
            />
            <DataRow
              label="Proposed cooling"
              value={
                planRoom ? planRoom + " · 16:30–17:00" : mode === "Holiday" ? "Paused for Holiday" : "No eligible rooms"
              }
            />
          </View>
        )}
        {["power", "soc", "temperature"].map((k, i) => (
          <View key={k} style={card}>
            <Head
              title={["Energy flows", "Battery charge", "Room temperature"][i]}
            />
            {k === "temperature" && (
              <Btn
                onPress={() => S("roompick")}
                style={{ ...outline, alignSelf: "flex-start" }}
              >
                <T size={12}>{rooms[room][0]}</T>
                <ChevronDown size={13} color={C.muted} />
              </Btn>
            )}
            {chartBlock(k)}
            <View style={{ ...between, flexWrap: "wrap", gap: 6 }}>
              <T size={12} color={C.muted}>
                {clock(cursor)} ·{" "}
                {!day && cursor > now ? "Forecast" : "Observed"} ·{" "}
                {k === "soc"
                  ? point.soc + "%"
                  : k === "temperature"
                    ? tempAt(cursor, day, room).toFixed(1) + "°C"
                    : point.pv.toFixed(2) +
                      " kW solar / " +
                      point.load.toFixed(2) +
                      " kW load"}
              </T>
              <View style={row}>
                {k === "power" &&
                  ["pv", "load"].map((n) => (
                    <Btn
                      key={n}
                      onPress={() =>
                        H(
                          hidden.includes(n)
                            ? hidden.filter((x) => x !== n)
                            : [...hidden, n],
                        )
                      }
                    >
                      <T
                        size={11}
                        color={hidden.includes(n) ? C.muted : seriesColors[n]}
                      >
                        {hidden.includes(n) ? "○" : "●"}{" "}
                        {n === "pv" ? "Solar" : "Load"}
                      </T>
                    </Btn>
                  ))}
              </View>
            </View>
            {k === "temperature" && (
              <View style={{ gap: 5 }}>
                <Label>AC ACTIVITY · {rooms[room][0].toUpperCase()}</Label>
                <View
                  style={{
                    height: 12,
                    borderRadius: 4,
                    backgroundColor: "#373026",
                  }}
                >
                  {(room === 0
                    ? [
                        [565, 600],
                        [735, 760],
                      ]
                    : room === 2
                      ? [[550, 570]]
                      : []
                  ).map(([a, b]) => (
                    <View
                      key={a}
                      style={{
                        position: "absolute",
                        left: a / 14.4 + "%",
                        width: (b - a) / 14.4 + "%",
                        height: 12,
                        backgroundColor: palette.olive,
                      }}
                    />
                  ))}
                  {!day && planRoom === rooms[room][0] && (
                    <View
                      style={{
                        position: "absolute",
                        left: "68.75%",
                        width: "2.08%",
                        height: 12,
                        borderWidth: 1,
                        borderStyle: "dashed",
                        borderColor: palette.terracotta,
                      }}
                    />
                  )}
                </View>
                <T size={12} color={C.muted}>
                  {room === 0
                    ? "Observed cooling 09:25–10:00 and 12:15–12:40."
                    : room === 2
                      ? "Observed cooling 09:10–09:30."
                      : "No observed cooling cycles."}{" "}
                  {!day && planRoom === rooms[room][0]
                    ? "Proposed 16:30–17:00."
                    : ""}
                </T>
              </View>
            )}
          </View>
        ))}
        <T size={12} color={C.muted}>
          Solid lines show observations. Dashed lines show forecasts. Amber
          shading marks the 15:00–21:00 peak.
        </T>
      </>
    );
  }
  const incident = incidents[issue];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      <View style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View
            style={{
              ...between,
              paddingHorizontal: wide ? 30 : 16,
              height: 57,
              borderBottomWidth: 1,
              borderColor: C.line,
              backgroundColor: C.bg,
            }}
          >
            <View style={{ ...row, gap: 8 }}>
              <Mark size={26} />
              <T size={15} bold>E Home</T>
              <ChevronRight size={13} color={C.muted} />
              <T bold size={13}>
                {tab}
              </T>
            </View>
            <View><Pill tone="amber">Demo data</Pill></View>
          </View>
          <ScrollView
            key={logPage || tab}
            style={{ flex: 1 }}
            contentContainerStyle={{
              width: "100%",
              maxWidth: 1120,
              alignSelf: "center",
              padding: wide ? 29 : 16,
              gap: 16,
              paddingBottom: 40,
            }}
          >
            <View
              style={{ ...between, flexWrap: "wrap", gap: 12, marginBottom: 4 }}
            >
              <View style={{ gap: 3 }}>
                <View style={{ ...row, gap: 5 }}>
                  <MapPin size={12} color={C.muted} />
                  <Label>PERTH · {dateName(0).toUpperCase()}</Label>
                </View>
                <T size={wide ? 35 : 28} bold style={{ letterSpacing: -1.25 }}>
                  {tab === "Overview" ? "Household overview" : logPage || tab}
                </T>
                <T size={13} color={tab === "Overview" ? powerColors.battery : C.muted}>
                  {tab === "Overview" ? (power.battery < 0 ? "Charging" : "Discharging")+" · "+clock(now)+" AWST" : logPage ? "Reports" : hints[tab]}
                </T>
              </View>
              {tab === "Overview" && <Btn onPress={edit} style={{ ...outline, padding: 10 }}>
                <SlidersHorizontal size={15} color={C.muted} />
                <T size={12} bold>
                  {mode === "Holiday" ? "Holiday mode" : mode}
                </T>
                <ChevronDown size={14} color={C.muted} />
              </Btn>}
            </View>
            {tab === "Overview" && <>{overview()}<ControllerStatus/></>}
            {tab === "Energy" && <EnergyPage now={now} DayPick={DayPick}/>}
            {tab === "Rooms" && (
              <View style={card}>
                <Head
                  title={"Rooms · " + allow.length + " eligible"}
                  link="Edit selection"
                  onPress={() => {
                    D([...selected]);
                    S("select");
                  }}
                />
                <View style={{...between,gap:12,paddingVertical:10}}>
                  <View style={{gap:3}}><Label>MAIN ZONE</Label><T bold>{mainZone || "None selected"}</T></View>
                  <Btn label="Change main zone" disabled={!selected.length} style={outline} onPress={()=>S("mainZone")}>
                    <T>Change</T><ChevronDown size={14} color={C.muted}/>
                  </Btn>
                </View>
                {roomsList(false)}
              </View>
            )}
            {tab === "History & plan" && history()}
            {tab === "Reports" && (
              <View style={card}>
                {!logPage && ["Daily cost log","Incident log"].map(name=>
                  <Btn key={name} label={"Open "+name} onPress={()=>setLogPage(name)}
                    style={{...between,paddingVertical:16,paddingHorizontal:0}}>
                    <T bold>{name}</T><ChevronRight size={16} color={C.muted}/>
                  </Btn>)}
                {logPage && <Btn label="Back to Reports" onPress={()=>setLogPage(null)} style={{alignSelf:"flex-start"}}>
                  <ChevronLeft size={16} color={C.muted}/><T>Reports</T>
                </Btn>}
                {logPage === "Daily cost log" && <>
                <T size={13} color={C.muted}>Grid imports less export credits · AUD · excludes daily supply charges</T>
                {reports.map((r,i) => (
                  <Btn key={i} label={"Open cost report for "+dateName(i)} onPress={()=>{setReportDay(i);S("dailyReport");}}
                    style={{...between,paddingVertical:12,paddingHorizontal:0,borderBottomWidth:1,borderColor:C.line,borderRadius:0}}>
                    <View style={{gap:3}}><T bold>{dateName(i)}</T>
                      <T size={12} color={C.muted}>{i ? "Full day" : "Today through "+clock(now)} · {r.load.toFixed(1)} kWh used</T></View>
                    <View style={row}><T bold>{money(r.netCost)}</T><ChevronRight size={16} color={C.muted}/></View>
                  </Btn>
                ))}
                </>}
                {logPage === "Incident log" && <>
                <View style={row}>
                  {["All", "Unacknowledged", "Acknowledged"].map((n) => (
                    <Btn
                      key={n}
                      style={{
                        backgroundColor:
                          issueFilter === n ? "#46332a" : "transparent",
                      }}
                      onPress={() => F(n)}
                    >
                      <T size={12}>{n}</T>
                    </Btn>
                  ))}
                </View>
                {incidents.map((v, i) =>
                  (issueFilter === "Acknowledged" && !acks.includes(v.id)) ||
                  (issueFilter === "Unacknowledged" &&
                    acks.includes(v.id)) ? null : (
                    <Pressable
                      key={v.id}
                      onPress={() => {
                        I(i);
                        S("issue");
                      }}
                      style={{
                        ...between,
                        paddingVertical: 13,
                        borderTopWidth: 1,
                        borderColor: C.line,
                      }}
                    >
                      <View style={{ gap: 3, flex: 1 }}>
                        <T bold>{v.title}</T>
                        <T size={12} color={C.muted}>
                          {v.source} · {v.time} AWST ·{" "}
                          {acks.includes(v.id) ? "Acknowledged" : "Resolved"}
                        </T>
                      </View>
                      <ChevronRight size={16} color={C.muted} />
                    </Pressable>
                  ),
                )}
                {((issueFilter === "Acknowledged" && !acks.length) ||
                  (issueFilter === "Unacknowledged" &&
                    acks.length === incidents.length)) && (
                  <T color={C.muted}>No matching incidents.</T>
                )}</>}
              </View>
            )}
            {tab === "Overview" && (
              <View style={{ ...between, flexWrap: "wrap", gap: 9 }}>
                <View style={{ ...row, gap: 6 }}>
                  <Radio size={14} color={C.muted} />
                  <T size={12} color={C.muted}>
                    {tariff(now)} · {clock(now)} AWST
                  </T>
                </View>
                <Btn onPress={() => Live(!live)}>
                  {live ? <Pause size={13} color={C.muted} /> : <Play size={13} color={C.muted} />}
                  <T size={12}>
                    {live ? "Pause demo clock" : "Resume demo clock"}
                  </T>
                </Btn>
              </View>
            )}
          </ScrollView>
          {tabBar()}
        </View>
      </View>
      <Modal
        visible={!!sheet}
        transparent
        animationType="fade"
        onRequestClose={() => S("")}
      >
        <View
          style={{
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            padding: 18,
            backgroundColor: "#100b09cb",
          }}
        >
          <View
            style={{ ...card, backgroundColor:"#26211e",borderRadius:16,padding:20,width: "100%", maxWidth: 460, maxHeight: "88%" }}
          >
            <View style={between}>
              <T bold size={20}>
                {
                  {
                    mode: "Household mode",
                    select: "Select eligible rooms",
                    energy: "Energy readings",
                    room: rooms[room][0],
                    roompick: "Choose a room",
                    mainZone: "Choose main zone",
                    dailyReport: dateName(reportDay,true),
                    issue: incident.title,
                  }[sheet]
                }
              </T>
              <Btn label="Close dialog" onPress={() => S("")}>
                <X size={18} color={C.muted} />
              </Btn>
            </View>
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              {sheet === "mainZone" && selected.map(name=>(
                <Btn key={name} label={"Use "+name+" as main zone"} style={{...between,paddingVertical:13}}
                  onPress={()=>{setMainZone(name);S("");}}>
                  <T>{name}</T>{mainZone===name && <Check color={C.lime} size={18}/>}
                </Btn>
              ))}
              {sheet === "dailyReport" && report && <>
                <Label>{reportDay ? "FULL DAY" : "TODAY THROUGH "+clock(now)} · AWST</Label>
                <DataRow label="Net electricity cost" value={money(report.netCost)}/>
                {Object.entries(report.imports).map(([band,kWh])=>
                  <DataRow key={band} label={band+" · "+Math.round(importRates[band]*100)+"¢/kWh"}
                    value={kWh.toFixed(2)+" kWh · "+money(kWh*importRates[band])}/>)}
                <DataRow label="Grid import cost" value={money(report.importCost)}/>
                <DataRow label={"Export credit · "+exportRate*100+"¢/kWh"} value={money(report.exportCredit)}/>
                {[["Household consumption",report.load],["Solar generation",report.pv],["Grid export",report.exported],
                  ["Battery charge",report.charged],["Battery discharge",report.discharged]].map(([label,kWh])=>
                    <DataRow key={label} label={label} value={kWh.toFixed(2)+" kWh"}/>)}
                <Btn style={primary} onPress={()=>{Day(reportDay);Cur(reportDay ? 720 : now);go("History & plan");}}>
                  <T bold>View readings and temperature history</T></Btn>
              </>}
              {sheet === "mode" &&
                ["Default", "Custom", "Holiday"].map((n, i) => (
                  <Btn
                    key={n}
                    style={{
                      ...outline,
                      padding: 12,
                      justifyContent: "space-between",
                    }}
                    onPress={() => {
                      if (i === 1) {
                        S("select");
                        return;
                      }
                      M(n);
                      S("");
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <T bold>{n}</T>
                      <T size={12} color={C.muted}>
                        {
                          [
                            "Use the saved rooms with their schedules.",
                            "Choose which rooms can receive automatic comfort.",
                            "Pause automatic comfort until you return.",
                          ][i]
                        }
                      </T>
                    </View>
                    {mode === n ? (
                      <Check size={16} />
                    ) : (
                      <ChevronRight size={16} color={C.muted} />
                    )}
                  </Btn>
                ))}
              {sheet === "select" && (
                <>
                  {rooms.map(([n]) => (
                    <Btn
                      key={n}
                      onPress={() =>
                        D(
                          draft.includes(n)
                            ? draft.filter((x) => x !== n)
                            : [...draft, n],
                        )
                      }
                      style={{ ...between, ...outline }}
                    >
                      <T>{n}</T>
                      <T bold color={palette.olive}>
                        {draft.includes(n) ? "✓ Eligible" : "Excluded"}
                      </T>
                    </Btn>
                  ))}
                  <Btn
                    style={primary}
                    onPress={() => {
                      Sel(draft);
                      if (!draft.includes(mainZone)) setMainZone(draft[0] || null);
                      M("Custom");
                      S("");
                    }}
                  >
                    <T bold color="white">
                      Save {draft.length} eligible rooms
                    </T>
                  </Btn>
                </>
              )}
              {sheet === "energy" && (
                <>
                  <View style={{height:185}}><House /></View>
                  <DataRow
                    label="Solar generation"
                    color={powerColors.solar}
                    value={power.pv.toFixed(2) + " kW"}
                  />
                  <DataRow
                    label="House load"
                    color={powerColors.home}
                    value={power.load.toFixed(2) + " kW"}
                  />
                  <DataRow
                    label="Battery (+ discharge)"
                    color={powerColors.battery}
                    value={power.battery.toFixed(2) + " kW"}
                  />
                  <DataRow
                    label="Grid (+ import)"
                    color={powerColors.grid}
                    value={power.grid.toFixed(2) + " kW"}
                  />
                  <DataRow label="State of charge" color={powerColors.charge} value={power.soc + "%"} />
                  <DataRow label="Forecast issue time" value="13:00 AWST" />
                  <T size={12} color={C.muted}>
                    Synthetic AlphaESS sample · {clock(now)} AWST
                  </T>
                </>
              )}
              {sheet === "room" && (
                <>
                  <DataRow
                    label="Room temperature"
                    value={tempAt(now, 0, room).toFixed(1) + "°C"}
                  />
                  <DataRow
                    label="Comfort band"
                    value={rooms[room][2] + "–" + rooms[room][3] + "°C"}
                  />
                  <DataRow
                    label="Automatic AC"
                    value={
                      allow.includes(rooms[room][0]) ? "Eligible" : "Excluded"
                    }
                  />
                  <DataRow
                    label="Zone / activity"
                    value={room === 0 ? "Open / idle" : "Closed / idle"}
                  />
                  <DataRow
                    label="Scheduled occupancy"
                    value={room === 0 || room === 2 ? "Occupied" : "Unoccupied"}
                  />
                  <DataRow label="MyZone / fan" value="Inactive / auto" />
                  <T size={12} color={C.muted}>
                    Synthetic Advantage Air sample · {clock(now)} AWST
                  </T>
                  <Btn style={primary} onPress={() => go("History & plan")}>
                    <T color="white" bold>
                      View temperature history
                    </T>
                  </Btn>
                </>
              )}
              {sheet === "roompick" &&
                rooms.map(([n], i) => (
                  <Btn
                    key={n}
                    onPress={() => {
                      R(i);
                      S("");
                    }}
                  >
                    <T>{n}</T>
                  </Btn>
                ))}
              {sheet === "issue" && (
                <>
                  <Pill>Resolved</Pill>
                  <T size={12} color={C.muted}>
                    {incident.id} · {incident.time} AWST
                  </T>
                  <T bold>{incident.code}</T>
                  <T>{incident.detail}</T>
                  <T color={C.muted}>{incident.effect}</T>
                  <Btn
                    style={primary}
                    onPress={() => {
                      Acks([...new Set([...acks, incident.id])]);
                      S("");
                    }}
                  >
                    <T color="white" bold>
                      {acks.includes(incident.id)
                        ? "Close"
                        : "Acknowledge incident"}
                    </T>
                  </Btn>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}



