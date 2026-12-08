export const rooms = [
  ["Living room", 24.2, 20, 25, "Sofa"],
  ["Main bedroom", 23.6, 19, 25, "BedDouble"],
  ["Study", 24.8, 20, 25, "Monitor"],
  ["Big room", 24.1, 20, 25, "Armchair"],
  ["Hall", 23.8, 19, 26, "DoorOpen"],
  ["Bedroom 2", 23.1, 19, 25, "BedSingle"],
  ["Bedroom 3", 23.3, 19, 25, "BedSingle"],
  ["Gym", 24.5, 18, 25, "Dumbbell"],
];
export const incidents = [
  {
    id: "SOC-018",
    title: "Unexpected battery reading",
    source: "AlphaESS",
    time: "10:45",
    code: "SOC_DROP_IMPLAUSIBLE",
    detail:
      "The battery reported a fall from 74% to 49% in five minutes. The 4 kW discharge limit allows roughly 3 percentage points.",
    effect:
      "Grid charging advice was withheld. A plausible reading arrived at 10:50.",
    resolved: true,
  },
  {
    id: "HVAC-012",
    title: "Study window opened",
    source: "Advantage Air + contact",
    time: "09:20",
    code: "CONTACT_OPEN_DURING_CYCLE",
    detail:
      "A study window contact opened during a 20-minute cooling cycle. The room cooled by 0.2°C.",
    effect: "The cycle was recorded and excluded from thermal learning.",
    resolved: true,
  },
];
export function clock(m) {
  return (
    String(Math.floor(m / 60) % 24).padStart(2, "0") +
    ":" +
    String(m % 60).padStart(2, "0")
  );
}
export function sample(min, day = 0) {
  const h = min / 60,
    sun = Math.max(0, Math.sin(((h - 5.5) * Math.PI) / 13));
  const pv = +(
    7.65 *
    sun *
    (1 - 0.23 * Math.exp(-((h - 10.5) ** 2) / 0.12)) *
    (1 - 0.04 * day)
  ).toFixed(2);
  const load = +(
    1.26 +
    0.37 * Math.sin(h * 1.7) ** 2 +
    0.85 * Math.exp(-((h - 13.6) ** 2) / 1.4) +
    1.8 * Math.exp(-((h - 19) ** 2) / 2) +
    0.12 * day
  ).toFixed(2);
  const battery = +(
    pv > load ? -Math.min(4.1, (pv - load) * 0.8) : Math.min(1, load - pv)
  ).toFixed(2);
  return {
    pv,
    load,
    battery,
    grid: +(load - pv - battery).toFixed(2),
    soc: Math.round(
      57 + 28 / (1 + Math.exp(-(h - 10))) - 14 / (1 + Math.exp(-(h - 19))),
    ),
  };
}
export function tempAt(m, day, ri) {
  return (
    rooms[ri][1] +
    1.35 *
      (Math.sin(((m / 60 - 8) * Math.PI) / 12) -
        Math.sin(((13.67 - 8) * Math.PI) / 12)) +
    0.15 * day
  );
}
export function eligible(mode, selected) {
  return mode === "Holiday" ? [] : selected;
}
export function tariff(m) {
  return m < 540 || m >= 1260
    ? "Off-peak"
    : m < 900
      ? "Super off-peak"
      : "Peak";
}
export function dateName(offset, long = false) {
  return new Intl.DateTimeFormat("en-AU", {
    timeZone: "UTC",
    weekday: long ? "long" : "short",
    day: "numeric",
    month: long ? "long" : "short",
    year: long ? "numeric" : undefined,
  }).format(new Date(Date.UTC(2026, 11, 8 - offset)));
}

export const importRates = { "Super off-peak": 0.09, Peak: 0.54, "Off-peak": 0.23 };
export const exportRate = 0.04;

export function dailyReport(day, until = 1440) {
  const imports = Object.fromEntries(Object.keys(importRates).map(band => [band, 0]));
  const energy = { load: 0, pv: 0, exported: 0, charged: 0, discharged: 0 };
  let previous = sample(0, day);
  for (let start = 0; start < until; start += 5) {
    const end = Math.min(start + 5, until);
    const next = sample(end, day);
    const weight = (end - start) / 120;
    for (const p of [previous, next]) {
      imports[tariff(start)] += Math.max(0, p.grid) * weight;
      energy.exported += Math.max(0, -p.grid) * weight;
      energy.load += p.load * weight;
      energy.pv += p.pv * weight;
      energy.charged += Math.max(0, -p.battery) * weight;
      energy.discharged += Math.max(0, p.battery) * weight;
    }
    previous = next;
  }
  const importCost = Object.entries(imports).reduce((total, [band, kWh]) => total + kWh * importRates[band], 0);
  const exportCredit = energy.exported * exportRate;
  return { ...energy, imports, importCost, exportCredit, netCost: importCost - exportCredit, until };
}
