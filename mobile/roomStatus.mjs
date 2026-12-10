// Saved eligibility is editable even when eZone is running a different set of rooms.
export function roomStatus({mode, activity, zone, reference, selected, savedMain}) {
  const session = mode === "heat" || mode === "cool";
  const main = session ? Boolean(reference && zone.referenceOption === reference) : mode === "off" && savedMain;
  const assigned = session && zone.known && zone.open;
  const running = assigned && (activity === "cooling" || activity === "heating");
  let label;
  if (!zone.known || (!session && mode !== "off")) label = "Zone status unavailable";
  else if (running) label = activity === "cooling" ? "Cooling" : "Heating";
  else if (assigned) label = activity === "idle" || activity === "off" ? "Zone open · AC idle" : "Zone open · "+mode+" mode";
  else if (selected) label = mode === "off" ? "Selected · AC off" : "Selected · zone closed";
  else label = "Not selected";
  if (assigned && !selected) label += " · outside saved selection";
  const tone = running ? "running" : assigned || selected ? "standby" : "neutral";
  // A solid tick follows an active zone. A dash retains the user's standby selection.
  return {main, tone, mark: assigned ? "✓" : selected ? "−" : "", label};
}
