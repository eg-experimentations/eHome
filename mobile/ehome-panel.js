class EHomePanel extends HTMLElement {
  connectedCallback() {
    if (!this.frame) {
      this.frame=document.createElement("iframe");
      this.frame.src="/local/ehome/index.html?history=shared";
      this.frame.title="eHome";
      this.frame.style.cssText="border:0;width:100%;height:100%";
      this.style.cssText="display:block;height:100%";
      this.append(this.frame);
    }
    window.addEventListener("message",this.onMessage);
  }
  disconnectedCallback() {window.removeEventListener("message",this.onMessage);}
  roomState() {
    const states=this.hass.states;
    const config=states["sensor.perth_household_advice"]?.attributes.room_controls;
    if (!config) throw new Error("Update or connect the household controller to use room controls.");
    const system=states[config.system];
    const rooms=Object.entries(config.rooms).map(([name,room])=>{
      const zone=states[room.entity];
      const raw=zone?.attributes.current_temperature;
      const temp=Number.isFinite(raw) ? (config.unit==="°F" ? (raw-32)*5/9 : raw) : null;
      return {name,band:room.band,temp,open:zone?.state==="heat_cool",mapped:!!zone,
        known:["off","heat_cool"].includes(zone?.state),allowed:!room.enabled || states[room.enabled]?.state==="on"};
    });
    return {system:config.system,state:system?.state??"unavailable",modes:system?.attributes.hvac_modes??[],rooms};
  }
  async roomCommand(data) {
    const before=this.roomState();
    if (data.action==="read") return before;
    let confirmed;
    if (data.action==="band") {
      await this.hass.callService("perth_adviser","set_room_band",{room:data.room,low:data.low,high:data.high});
      confirmed=s=>s.rooms.some(r=>r.name===data.room && r.band[0]===data.low && r.band[1]===data.high);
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
