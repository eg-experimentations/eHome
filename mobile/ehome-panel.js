class EHomePanel extends HTMLElement {
  connectedCallback() {
    if (!this.frame) {
      this.frame=document.createElement("iframe");
      this.frame.title="eHome";
      this.frame.style.cssText="display:block;border:0;width:100%;height:100%";
      this.style.cssText="display:block;height:100vh;height:100dvh;max-height:100%";
      this.append(this.frame);
    }
    this.frame.src="/local/ehome/index.html?history=shared&entry=overview-totals&v=household-overview-2";
    window.addEventListener("message",this.onMessage);
  }
  disconnectedCallback() {window.removeEventListener("message",this.onMessage);}
  roomState() {
    const states=this.hass.states;
    const adviser=states["sensor.perth_household_advice"];
    const config=adviser?.attributes.room_controls;
    if (!config) throw new Error("Update or connect the household controller to use room controls.");
    const system=states[config.system];
    const rooms=Object.entries(config.rooms).map(([name,room])=>{
      const zone=states[room.entity];
      const raw=zone?.attributes.current_temperature;
      const temp=Number.isFinite(raw) ? (config.unit==="°F" ? (raw-32)*5/9 : raw) : null;
      const a=zone?.attributes??{};
      const unit=a.temperature_unit??config.unit??"°C";
      const target=Number.isFinite(a.temperature)?a.temperature:null;
      const step=a.target_temp_step;
      const editableTarget=["off","heat_cool"].includes(zone?.state) && (a.supported_features & 1)!==0 &&
        target!==null && Number.isFinite(a.min_temp) && Number.isFinite(a.max_temp) &&
        Number.isFinite(step) && step>0;
      return {name,target,unit,editableTarget,min:a.min_temp,max:a.max_temp,step,entity:room.entity,windows:room.windows,band:room.band,temp,open:zone?.state==="heat_cool",mapped:!!zone,
        known:["off","heat_cool"].includes(zone?.state),
        allowed:room.windows?.length!==0 && (!room.enabled || states[room.enabled]?.state==="on")};
    });
    const controls=adviser.attributes.observed_controls;
    const observed=Array.isArray(controls) ? controls[3] : null;
    const zoneReported=!["unknown","unavailable"].includes(adviser.state) &&
      typeof observed==="string" && observed.trim() && !["unknown","unavailable","inactive"].includes(observed.toLowerCase());
    return {eZoneReference:zoneReported ? observed : null, referenceCheckedAt:adviser.attributes.time,
      preferences:config.preferences,system:config.system,state:system?.state??"unavailable",modes:system?.attributes.hvac_modes??[],rooms};
  }
  dailyTotals() {
    const prefix="sensor.al7021026012270_";
    const counters={load:"total_load",pv:"daily_pv_generation",discharged:"daily_battery_discharge",
      charged:"daily_battery_charge",exported:"daily_feed_in",imported:"daily_grid_consumption"};
    const totals={};
    for (const [metric,suffix] of Object.entries(counters)) {
      const sensor=this.hass.states[prefix+suffix];
      const raw=sensor?.state;
      const value=typeof raw==="string" && raw.trim()!=="" ? Number(raw) : NaN;
      totals[metric]=sensor?.attributes.unit_of_measurement==="kWh" && Number.isFinite(value) && value>=0 ? value : null;
    }
    return totals;
  }
  async roomCommand(data) {
    if (data.action==="overview") {
      const sensor=this.hass?.states?.["sensor.perth_household_advice"];
      if (!sensor?.attributes.telemetry || ["unknown","unavailable"].includes(sensor.state))
        throw new Error("Household adviser readings are unavailable.");
      const {telemetry,time,reason,battery_limits,battery,battery_reason,aircon_status}=sensor.attributes;
      return {limits:battery_limits,projected:battery?.projected_kwh,gridCharge:battery?.grid_kwh,
        assessment:battery_reason,controller:aircon_status,power:telemetry,solarForecast:sensor.attributes.solar_forecast,updated:time || sensor.last_updated,reason,dailyTotals:this.dailyTotals()};
    }
    const before=this.roomState();
    if (data.action==="read") return before;
    let confirmed;
    if (data.action==="target") {
      const room=before.rooms.find(r=>r.name===data.room);
      const value=data.temperature;
      if (!room?.editableTarget || !Number.isFinite(value) || value<room.min || value>room.max)
        throw new Error("Target temperature is unavailable or outside the room’s limits.");
      const steps=(value-room.min)/room.step;
      if (Math.abs(steps-Math.round(steps))>0.00001)
        throw new Error("Choose a supported temperature increment.");
      await this.hass.callService("climate","set_temperature",{entity_id:room.entity,temperature:value});
      confirmed=s=>s.rooms.some(r=>r.entity===room.entity && r.known && r.target===value);
    } else if (data.action==="band") {
      await this.hass.callService("perth_adviser","set_room_band",{room:data.room,low:data.low,high:data.high});
      confirmed=s=>s.rooms.some(r=>r.name===data.room && r.band[0]===data.low && r.band[1]===data.high);
    } else if (data.action==="preferences") {
      const {selected,main,previous}=data;
      await this.hass.callService("perth_adviser","set_room_preferences",{selected,main,previous});
      confirmed=s=>s.preferences?.main===main && s.preferences.selected.length===selected.length &&
        selected.every(n=>s.preferences.selected.includes(n));
    } else if (data.action==="schedule") {
      await this.hass.callService("perth_adviser","set_room_schedule",{room:data.room,windows:data.windows});
      confirmed=s=>s.rooms.some(r=>r.name===data.room && JSON.stringify(r.windows)===JSON.stringify(data.windows));
    } else if (data.action==="power") {
      const mode=data.mode;
      if (!["off","heat","cool"].includes(mode) || !["off","heat","cool"].includes(before.state))
        throw new Error("Aircon state unavailable.");
      if (mode!=="off" && (before.state!=="off" || !before.modes.includes(mode) ||
          !before.rooms.some(r=>r.open && r.allowed) || before.rooms.some(r=>!r.known || (r.open && !r.allowed))))
        throw new Error("Check the active zones and supported mode on Advantage Air before starting.");
      await this.hass.callService("climate","set_hvac_mode",{entity_id:before.system,hvac_mode:mode});
      confirmed=s=>s.state===mode;
    } else throw new Error("Unknown room action.");
    for(let i=0;i<40;i++){
      const latest=this.roomState();
      if(confirmed(latest)) return latest;
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    throw new Error("Command sent. Home Assistant has not confirmed the change.");
  }
  onMessage = async event => {
    const data=event.data;
    if (event.origin!==location.origin || event.source!==this.frame.contentWindow) return;
    if (data?.type==="ehome-room-controls") {
      try {
        const state=await this.roomCommand(data);
        event.source.postMessage({id:data.id,state},event.origin);
      } catch(error) {
        event.source.postMessage({id:data.id,error:error.message || "Room control unavailable"},event.origin);
      }
      return;
    }
    if (data?.type!=="ehome-history" || !/^\d{4}-\d{2}-\d{2}$/.test(data.day)) return;
    try {
      const report=await this.hass.callApi("GET","ehome/history/"+data.day+(data.totals===true?"?totals=1":""));
      event.source.postMessage({id:data.id,report},event.origin);
    } catch {
      event.source.postMessage({id:data.id,error:"Household history unavailable"},event.origin);
    }
  };
}
customElements.define("ehome-panel",EHomePanel);
