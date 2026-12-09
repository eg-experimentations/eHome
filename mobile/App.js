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
import {roomSchedules,scheduled,formatWindows} from "./roomSchedules";
import {HouseholdOverview} from "./HouseholdOverview";
import {AutomationType, TargetEditor, ScheduleEditor, HouseholdRooms, livePanel, ManualControl, RangeEditor} from "./RoomControls";
import {RoiReport} from "./RoiReport";
import { Activity } from "./Activity";
import { sharedEnabled, SharedHistory } from "./SharedHistory";
import { EnergyPage } from "./EnergyPage";
import { EnergyToday, PowerScene } from "./EnergyView";
import { House, Mark, Chart, seriesColors } from "./Visuals";
import {
  sample,
  tempAt,
  rooms as defaultRooms,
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
const tabLabel = name => name === "History & plan" ? "Plan" : name;
const hints = {
  Overview: "Live energy, room comfort and the next controller decision.",
  Energy: "AlphaESS · Synthetic readings",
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
function DemoEnergyTotals({now}) {
  const totals=React.useMemo(()=>dailyReport(0,now),[now]);
  const imported=Object.values(totals.imports).reduce((sum,value)=>sum+value,0);
  return <EnergyTotals totals={{...totals,imported}}/>;
}
function EnergyTotals({totals={}}) {
  const columns=[
    ["Household",["Consumed",totals.load,powerColors.home],["Generated",totals.pv,powerColors.solar]],
    ["Battery",["Discharged",totals.discharged,powerColors.battery],["Charged",totals.charged,powerColors.charge]],
    ["Grid",["Exported",totals.exported,powerColors.grid],["Imported",totals.imported,powerColors.grid]],
  ];
  return <View style={{gap:12}}>
    <Head title="Today’s energy totals"/>
    <View style={{flexDirection:"row",gap:8}}>
      {columns.map(([heading,...metrics])=><View key={heading} style={{flex:1,gap:12}}>
        <Label>{heading.toUpperCase()}</Label>
        {metrics.map(([label,value,color])=><View key={label} style={{gap:2}}>
          <T size={12} color={C.muted}>{label}</T>
          <T size={18} bold color={color}>{Number.isFinite(value) ? <>{value.toFixed(1)} <T size={11} color={C.muted}>kWh</T></> : "—"}</T>
        </View>)}
      </View>)}
    </View>
  </View>;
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
    [selected, Sel] = useState(defaultRooms.map(([name])=>name)),
    [mainZone, setMainZone] = useState("Living room"),
    [logPage, setLogPage] = useState(null),
    [reportDay, setReportDay] = useState(0),
    [roiDay,setRoiDay] = useState(1),
    [draft, D] = useState([]),
    [loaded, L] = useState(false),
    [live, Live] = useState(true),
    [now, N] = useState(820),
    [day, Day] = useState(0),
    [cursor, Cur] = useState(820),
    [room, R] = useState(0),
    [bands, setBands] = useState({}),
    [targets,setTargets] = useState({}),
    [schedules,setSchedules] = useState({}),
    [manualMode, setManualMode] = useState("off"),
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
          const migrate=name=>name==="Main bedroom" ? "Bedroom 1" : name;
          const selection=v.selected.map(migrate);
          Sel(selection);
          setMainZone(selection.includes(migrate(v.mainZone)) ? migrate(v.mainZone) : selection[0] || null);
          setBands(Object.fromEntries(Object.entries(v.bands || {}).map(([name,band])=>[migrate(name),band])));
          setTargets(v.targets || {});
          setSchedules(v.schedules || {});
          setManualMode(["heat","cool"].includes(v.manualMode) ? v.manualMode : "off");
          Acks(v.acks || []);
        }
      })
      .catch(() => {})
      .finally(() => L(true));
  }, []);
  useEffect(() => {
    if (loaded)
      AsyncStorage.setItem(key, JSON.stringify({ mode, selected, mainZone, acks, bands, targets, schedules, manualMode })).catch(
        () => {},
      );
  }, [loaded, mode, selected, mainZone, acks, bands, targets, schedules, manualMode]);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => N((m) => (m < 1439 ? m + 1 : 820)), 15000);
    return () => clearInterval(id);
  }, [live]);
  const rooms = defaultRooms.map(([name,temp,low,high,icon])=>[name,temp,...(bands[name]??[low,high]),icon]);
  const windowsFor = name => schedules[name] ?? roomSchedules[name] ?? [];
  const power = sample(now),
    allow = eligible(mode, selected).filter(name=>scheduled(windowsFor(name),now)),
    target = manualMode!=="off" ? "Manual "+(manualMode==="heat"?"heating":"cooling") : allow.length ? "Reassess room comfort" : "Comfort paused",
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
  const planned = eligible(mode,selected).filter(name=>Array.from({length:30},(_,i)=>990+i).every(minute=>scheduled(windowsFor(name),minute)));
  const planRoom = planned.includes(mainZone) ? mainZone : planned[0];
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
              <Pressable key={name} accessibilityRole="tab" accessibilityLabel={tabLabel(name)}
                accessibilityState={{selected:active}} onPress={() => go(name)}
                style={({pressed}) => ({flex:1, minHeight:61, alignItems:"center", justifyContent:"center",
                  gap:3, opacity:pressed ? 0.7 : 1})}>
                <View style={{alignItems:"center", justifyContent:"center", width:47, height:28, borderRadius:14,
                  backgroundColor:active ? "#493027" : "transparent"}}>
                  <Icon size={19} color={active ? C.lime : C.muted} />
                </View>
                <T size={11} bold={active} color={active ? C.lime : C.muted}>{tabLabel(name)}</T>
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
        band={rooms[room].slice(2,4)}
        disabled={hidden}
      />
    );
  }
  function roomsList() {
    return rooms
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
              paddingHorizontal: 10,
              borderRadius: 8,
              backgroundColor: hovered ? "#39342c" : allow.includes(name) ? palette.oliveShade : "transparent",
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
                <Icon size={18} color={allow.includes(name) ? palette.olive : palette.stone} />
              </View>
              <View>
                <T size={14} bold>
                  {name}
                </T>
                <T size={11} color={C.muted}>
                  {allow.includes(name) ? "Eligible" : "Excluded"} · {lo}–{hi}°C · Target {targets[name]??24}°C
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
          <View style={{flex:split?1:undefined}}><DemoEnergyTotals now={now}/></View>
        </View>
      </>
    );
  }
  function activityIntervals() {
    const end = day ? 1440 : now;
    return Object.fromEntries(rooms.map(([name],i)=>{
      const runs = i===0 ? [[565,600],[735,760]] : i===2 ? [[550,570]] : [];
      let previous=0;
      const intervals=[];
      for (const [a,b] of runs) {
        if (a>=end) break;
        intervals.push([previous,a,"off"],[a,Math.min(b,end),"cool"]);
        previous=Math.min(b,end);
      }
      if (previous<end) intervals.push([previous,end,"off"]);
      if (!day && planRoom===name) intervals.push([990,1020,"planned"]);
      return [name,intervals];
    }));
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
          </View>
        ))}
        <T size={12} color={C.muted}>
          Solid lines show observations. Dashed lines show forecasts. Amber
          shading marks the 15:00–21:00 peak.
        </T>
        <Activity names={rooms.map(r=>r[0])} intervals={activityIntervals()}/>
      </>
    );
  }
  const shared = sharedEnabled && ["Energy","History & plan","Reports"].includes(tab);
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
              <T size={15} bold>eHome</T>
              <ChevronRight size={13} color={C.muted} />
              <T bold size={13}>
                {tabLabel(tab)}
              </T>
            </View>
            <View><Pill tone="amber">{livePanel && (tab==="Rooms" || tab==="Overview" || tab==="Energy") ? "Home Assistant" : shared ? "Shared history" : "Demo data"}</Pill></View>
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
                  <Label>{shared || (livePanel && (tab==="Rooms" || tab==="Overview" || tab==="Energy")) ? "PERTH · HOUSEHOLD" : "PERTH · "+dateName(0).toUpperCase()}</Label>
                </View>
                <T size={wide ? 35 : 28} bold style={{ letterSpacing: -1.25 }}>
                  {tab === "Overview" ? "Household overview" : logPage || tabLabel(tab)}
                </T>
                {tab !== "Rooms" && <T size={13} color={tab === "Overview" ? powerColors.battery : C.muted}>
                  {tab === "Overview" && livePanel ? "Household adviser" : tab === "Overview" ? (power.battery < 0 ? "Charging" : "Discharging")+" · "+clock(now)+" AWST" : tab === "Energy" && livePanel ? "AlphaESS · Household energy" : shared ? "Household archive" : logPage ? "Reports" : hints[tab]}
                </T>}
              </View>
              {tab === "Overview" && !livePanel && <Btn onPress={edit} style={{ ...outline, padding: 10 }}>
                <SlidersHorizontal size={15} color={C.muted} />
                <T size={12} bold>
                  {mode === "Holiday" ? "Holiday mode" : mode}
                </T>
                <ChevronDown size={14} color={C.muted} />
              </Btn>}
            </View>
            {tab === "Overview" && (livePanel ? <HouseholdOverview openPlan={()=>go("History & plan")} split={split} Totals={EnergyTotals} openEnergy={()=>go("Energy")}/> : <>{overview()}<ControllerStatus/></>)}
            {tab === "Energy" && (shared || livePanel
              ? <SharedHistory page="Energy" liveEnergy={livePanel} Totals={EnergyTotals}/>
              : <EnergyPage now={now} DayPick={DayPick}/>)}
            {tab === "Rooms" && livePanel && <HouseholdRooms/>}
            {tab === "Rooms" && !livePanel && (
              <View style={card}>
                <AutomationType mode={mode} onSelect={name=>{
                  if(name==="Custom"){D([...selected]);S("select");}
                  else {M(name);if(name==="Holiday")setManualMode("off");}
                }}/>
                <View style={{...between,flexWrap:"wrap",gap:8}}>
                  <T bold size={18}>{"Rooms · " + allow.length + " eligible"}</T>
                  <Btn label="Edit selection" style={{backgroundColor:palette.clayShade,minHeight:44,paddingHorizontal:14}} onPress={()=>{D([...selected]);S("select");}}>
                    <SlidersHorizontal size={16} color={palette.terracotta}/><T bold color={palette.terracotta}>Edit selection</T>
                  </Btn>
                </View>
                <View style={{...between,gap:12,paddingVertical:10}}>
                  <View style={{gap:3}}><Label>MAIN ZONE</Label><T bold>{mainZone || "None selected"}</T></View>
                  <Btn label="Change main zone" disabled={!selected.length} style={outline} onPress={()=>S("mainZone")}>
                    <T>Change</T><ChevronDown size={14} color={C.muted}/>
                  </Btn>
                </View>
                {roomsList()}
                <ManualControl state={manualMode} modes={["cool","heat"]} canStart={allow.length>0} onPower={setManualMode}/>
              </View>
            )}
            {tab === "History & plan" && (shared ? <SharedHistory page={tab}/> : history())}
            {tab === "Reports" && (
              <View style={card}>
                {!logPage && ["Daily cost log","Incident log","ROI"].map(name=>
                  <Btn key={name} label={"Open "+name} onPress={()=>setLogPage(name)}
                    style={{...between,paddingVertical:16,paddingHorizontal:0}}>
                    <T bold>{name}</T><ChevronRight size={16} color={C.muted}/>
                  </Btn>)}
                {logPage && <Btn label="Back to Reports" onPress={()=>setLogPage(null)} style={{alignSelf:"flex-start"}}>
                  <ChevronLeft size={16} color={C.muted}/><T>Reports</T>
                </Btn>}
                {shared && logPage && <SharedHistory key={logPage} page={logPage}/>}
                {!shared && logPage==="ROI" && <View style={{gap:16}}>
                  <View style={{alignSelf:"flex-start"}}><DayPick day={roiDay} setDay={setRoiDay}/></View>
                  <RoiReport day={new Date(Date.UTC(2026,11,8-roiDay)).toISOString().slice(0,10)}
                    costDays={reports.map((r,i)=>({day:new Date(Date.UTC(2026,11,8-i)).toISOString().slice(0,10),actual:r.netCost,covered:r.until})).filter((_,i)=>i>=roiDay).reverse()}
                    actual={reports[roiDay].netCost} covered={reports[roiDay].until} finished={roiDay>0} demo/>
                </View>}
                {!shared && logPage === "Daily cost log" && <>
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
                {!shared && logPage === "Incident log" && <>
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
            {tab === "Overview" && !livePanel && (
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
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 10 }}>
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
                      if(n==="Holiday") setManualMode("off");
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
                      style={{...between,minHeight:44,backgroundColor:draft.includes(n)?palette.oliveShade:"transparent"}}
                    >
                      <T>{n}</T>
                      <T bold color={draft.includes(n)?palette.olive:C.muted}>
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
                  <TargetEditor name={rooms[room][0]} value={targets[rooms[room][0]]??24}
                    onSave={value=>setTargets(prev=>({...prev,[rooms[room][0]]:value}))}/>
                  <ScheduleEditor name={rooms[room][0]} windows={windowsFor(rooms[room][0])}
                    onSave={windows=>setSchedules(prev=>({...prev,[rooms[room][0]]:windows}))}/>
                  <RangeEditor name={rooms[room][0]} band={rooms[room].slice(2,4)}
                    onSave={band=>setBands(prev=>({...prev,[rooms[room][0]]:band}))}/>
                  <DataRow
                    label="Automatic AC"
                    value={
                      allow.includes(rooms[room][0]) ? "Eligible" : "Excluded"
                    }
                  />
                  <DataRow
                    label="Zone / activity"
                    value={manualMode!=="off" && allow.includes(rooms[room][0]) ? "Open / "+(manualMode==="cool"?"cooling":"heating") : room===0 ? "Open / idle" : "Closed / idle"}
                  />
                  <DataRow
                    label="Scheduled occupancy"
                    value={formatWindows(windowsFor(rooms[room][0])) || "Off"}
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



