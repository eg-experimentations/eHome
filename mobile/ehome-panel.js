class EHomePanel extends HTMLElement {
  connectedCallback() {
    if (!this.frame) {
      this.frame=document.createElement("iframe");
      this.frame.title="eHome";
      this.frame.style.cssText="display:block;border:0;width:100%;height:100%";
      this.style.cssText="display:block;height:100vh;height:100dvh;max-height:100%";
      this.append(this.frame);
    }
    this.frame.src="/local/ehome/index.html?history=shared&entry=overview-totals&v=manual-zones-1";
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
      const a=zone?.attributes??{};
      const unit=a.temperature_unit??config.unit??"°C";
      const target=Number.isFinite(a.temperature)?a.temperature:null;
      const temp=Number.isFinite(raw) ? (unit==="°F" ? (raw-32)*5/9 : raw) : null;
      const step=a.target_temp_step;
      const editableTarget=["off","heat_cool"].includes(zone?.state) && (a.supported_features & 1)!==0 &&
        target!==null && Number.isFinite(a.min_temp) && Number.isFinite(a.max_temp) &&
        Number.isFinite(step) && step>0;
      return {name,referenceOption:room.reference_option,enabled:!room.enabled || states[room.enabled]?.state==="on",target,unit,editableTarget,min:a.min_temp,max:a.max_temp,step,entity:room.entity,windows:room.windows,band:room.band,temp,open:zone?.state==="heat_cool",mapped:!!zone,
        known:["off","heat_cool"].includes(zone?.state),
        allowed:room.windows?.length!==0 && (!room.enabled || states[room.enabled]?.state==="on")};
    });
    const selector=states[config.reference_entity];
    const reported=selector?.state;
    const eZoneReference=reported && !["unknown","unavailable","inactive"].includes(reported.toLowerCase()) ? reported : null;
    return {automationType:config.automation_type,referenceEntity:config.reference_entity,eZoneReference,
      referenceCheckedAt:selector?.last_updated,activity:system?.attributes.hvac_action,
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
  async recordedActivity(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Invalid activity date.");
    const start=Date.parse(day+"T00:00:00+08:00");
    const end=Math.min(Date.now(),start+86400000);
    if (!(end>start)) return {};
    const config=this.hass.states["sensor.perth_household_advice"]?.attributes.room_controls;
    if (!config?.system) throw new Error("AC mapping unavailable.");
    const entities=[config.system,...Object.values(config.rooms).map(r=>r.entity).filter(Boolean)];
    const query=new URLSearchParams({filter_entity_id:entities.join(","),end_time:new Date(end).toISOString(),significant_changes_only:"0"});
    const history=await this.hass.callApi("GET","history/period/"+new Date(start).toISOString()+"?"+query);
    const byEntity=new Map(history.filter(rows=>rows.length).map(rows=>[rows[0].entity_id,rows]));
    const master=byEntity.get(config.system);
    const intervals={};
    if (!master) return intervals;
    for (const [name,room] of Object.entries(config.rooms)) {
      const zone=byEntity.get(room.entity);
      if (!zone) continue;
      const events=[];
      for (const [kind,series] of [["system",master],["zone",zone]]) {
        for (const r of series) {
          const at=Date.parse(r.last_updated??r.last_changed);
          if (Number.isFinite(at) && at<=end) events.push({kind,at,r});
        }
      }
      events.sort((a,b)=>a.at-b.at);
      const spans=[];
      let system,opened;
      for (let i=0;i<events.length;i++) {
        const {kind,at,r}=events[i];
        if (kind==="system") system=r;
        else opened=r.state;
        const a=(Math.max(at,start)-start)/60000, b=((events[i+1]?.at??end)-start)/60000;
        if (b<=a || !system || !["heat_cool","off"].includes(opened)) continue;
        const action=system.attributes?.hvac_action;
        let mode;
        if (opened==="off" || system.state==="off") mode="off";
        else if (["heat","cool"].includes(system.state)) {
          if (action==="idle" || action==="off") mode="off";
          else if (action==="cooling") mode="cool";
          else if (action==="heating") mode="heat";
          else if (!action || ["unknown","unavailable"].includes(action)) mode=system.state+"_mode";
        }
        if (!mode) continue;
        const previous=spans[spans.length-1];
        if (previous && previous[1]===a && previous[2]===mode) previous[1]=b;
        else spans.push([a,b,mode]);
      }
      if (spans.length) intervals[name]=spans;
    }
    return intervals;
  }
  async roomCommand(data) {
    if (data.action==="recordedActivity") return this.recordedActivity(data.day);
    if (data.action==="overview") {
      const sensor=this.hass?.states?.["sensor.perth_household_advice"];
      if (!sensor?.attributes.telemetry || ["unknown","unavailable"].includes(sensor.state))
        throw new Error("Household adviser readings are unavailable.");
      const {telemetry,time,reason,battery_limits,battery,battery_reason,aircon_status}=sensor.attributes;
      const system=this.hass.states[sensor.attributes.room_controls?.system];
      const activity=system && !["off","unknown","unavailable"].includes(system.state) ? system.attributes?.hvac_action : null;
      return {activity,limits:battery_limits,projected:battery?.projected_kwh,peakEnd:battery?.expected_peak_end_kwh,gridCharge:battery?.grid_kwh,
        airconBudget:sensor.attributes.aircon_budget,budgetRisk:sensor.attributes.daily_runtime_plan?.budget_risk,provisionalAC:sensor.attributes.daily_runtime_plan?.provisional,assessment:battery_reason,controller:aircon_status,power:telemetry,solarForecast:sensor.attributes.solar_forecast,acWindows:sensor.attributes.daily_runtime_plan?.projected_windows,updated:time || sensor.last_updated,reason,dailyTotals:this.dailyTotals()};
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
    } else if (data.action==="automationType") {
      await this.hass.callService("perth_adviser","set_automation_type",{mode:data.mode,previous:data.previous});
      confirmed=s=>s.automationType===data.mode;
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
      if (mode!=="off") return this.manualStart(data);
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
  async manualStart({mode,preferences,targets}) {
    if (this.starting) throw new Error("A manual start is already in progress.");
    this.starting=true;
    const deadline=Date.now()+120000;
    const {selected=[],main}=preferences??{};
    const initial=this.roomState();
    const reference=initial.referenceEntity;
    const option=initial.rooms.find(r=>r.name===main)?.referenceOption;
    const check=(mustBeOff=true)=>{
      const s=this.roomState();
      if ((mustBeOff && s.state!=="off") || !s.modes.includes(mode))
        throw new Error("Aircon mode changed or is unavailable. Refresh the room settings.");
      if (!selected.includes(main) || selected.length!==s.preferences?.selected.length ||
          !selected.every(n=>s.preferences.selected.includes(n)) || main!==s.preferences.main)
        throw new Error("Room selection changed. Review the selected rooms and try again.");
      if (new Set([s.system,...s.rooms.map(r=>r.entity)]).size!==s.rooms.length+1 || s.rooms.some(r=>!r.known) || selected.some(n=>!s.rooms.some(r=>r.name===n && r.enabled &&
          Number.isFinite(targets?.[n]) && Number.isFinite(r.target))))
        throw new Error("Check availability, enablement and set temperatures for the selected rooms.");
      const selector=this.hass.states[reference];
      if (!reference?.startsWith("select.") || !option || !selector?.attributes.options?.includes(option) ||
          !selector.state || ["unknown","unavailable"].includes(selector.state))
        throw new Error("Confirm the eZone reference selector and main room option in the controller mapping before starting.");
      if (Date.now()>deadline) throw new Error("Manual start timed out. Check the physical zone settings.");
      return s;
    };
    const configured=s=>s.rooms.every(r=>selected.includes(r.name)?r.open && r.target===targets[r.name]:!r.open) &&
      this.hass.states[reference]?.state===option;
    const apply=async(domain,service,fields,matches)=>{
      if(matches(check())) return;
      await this.hass.callService(domain,service,fields);
      const until=Date.now()+10000;
      while(!matches(check())){
        if(Date.now()>=until) throw new Error("eZone did not confirm "+service+". Check the zone settings before retrying.");
        await new Promise(resolve=>setTimeout(resolve,250));
      }
    };
    try {
      const s=check();
      if (s.rooms.some(r=>selected.includes(r.name)&&r.target!==targets[r.name]))
        throw new Error("A room temperature changed. Review the current targets and try again.");
      for (const r of s.rooms.filter(r=>selected.includes(r.name)))
        await apply("climate","turn_on",{entity_id:r.entity},v=>v.rooms.find(z=>z.name===r.name).open);
      await apply("select","select_option",{entity_id:reference,option},()=>this.hass.states[reference].state===option);
      for (const r of s.rooms.filter(r=>!selected.includes(r.name)))
        await apply("climate","turn_off",{entity_id:r.entity},v=>!v.rooms.find(z=>z.name===r.name).open);
      for (const r of s.rooms.filter(r=>selected.includes(r.name)))
        await apply("climate","set_temperature",{entity_id:r.entity,temperature:targets[r.name]},v=>v.rooms.find(z=>z.name===r.name).target===targets[r.name]);
      if (!configured(check())) throw new Error("Zone settings changed before start. Review the rooms and retry.");
      await this.hass.callService("climate","set_hvac_mode",{entity_id:s.system,hvac_mode:mode});
      const until=Date.now()+10000;
      while(true){
        const current=check(false);
        if(current.state===mode && configured(current)) return current;
        if(Date.now()>=until) throw new Error("Start requested. Check the actual mode and zones in eZone.");
        await new Promise(resolve=>setTimeout(resolve,250));
      }
    } finally {this.starting=false;}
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
      const report=await this.hass.callApi("GET","ehome/history/"+data.day+(data.totals==="trends"?"?trends=1":data.totals===true?"?totals=1":""));
      event.source.postMessage({id:data.id,report},event.origin);
    } catch {
      event.source.postMessage({id:data.id,error:"Household history unavailable"},event.origin);
    }
  };
}
customElements.define("ehome-panel",EHomePanel);
