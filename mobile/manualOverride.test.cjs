const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const vm=require("node:vm");
let Panel;
vm.runInNewContext(readFileSync(__dirname+"/ehome-panel.js","utf8"),{
  HTMLElement:class {},customElements:{define:(_,cls)=>Panel=cls},URLSearchParams,setTimeout
});

function fixture(){
  const panel=new Panel();
  const preferences={selected:["Living","Study"],main:"Study"};
  const rooms={}, states={}, calls=[];
  for(const [name,value] of [["Living",23],["Study",21.5],["Hall",19]]){
    const entity="climate."+name.toLowerCase();
    rooms[name]={entity,reference_option:name};
    states[entity]={state:name==="Living"?"off":"heat_cool",attributes:{temperature:value}};
  }
  states["climate.master"]={state:"off",attributes:{hvac_modes:["cool","heat","off"]}};
  states["select.reference"]={state:"Hall",attributes:{options:Object.keys(rooms)}};
  states["sensor.perth_household_advice"]={state:"ready",attributes:{
    room_controls:{rooms,preferences,reference_entity:"select.reference",system:"climate.master"}}};
  panel.hass={states,async callService(domain,service,fields){
    calls.push(service);
    const target=states[fields.entity_id];
    if(service==="turn_on"){target.state="heat_cool";target.attributes.temperature=25;}
    if(service==="turn_off")target.state="off";
    if(service==="set_temperature")target.attributes.temperature=fields.temperature;
    if(service==="select_option")target.state=fields.option;
    if(service==="set_hvac_mode")target.state=fields.hvac_mode;
  }};
  const command={action:"power",mode:"cool",preferences,targets:{Living:23,Study:21.5}};
  return {panel,states,calls,command};
}
for(const mode of ["cool","heat"])test("manual "+mode+" confirms main, exact rooms and targets before starting",async()=>{
  const {panel,calls,command,states}=fixture();
  const result=await panel.roomCommand({...command,mode});
  assert.deepEqual(calls,["turn_on","select_option","turn_off","set_temperature","set_hvac_mode"]);
  assert.equal(states["select.reference"].state,"Study");
  assert.equal(result.state,mode);
  assert.deepEqual(Array.from(result.rooms,r=>[r.name,r.open,r.target]),[["Living",true,23],["Study",true,21.5],["Hall",false,19]]);
});
for(const issue of ["reference","selection","target"])test("rejects invalid "+issue+" before sending commands",async()=>{
  const {panel,calls,command,states}=fixture();
  if(issue==="reference")delete states["select.reference"];
  if(issue==="selection")command.preferences={selected:["Living"],main:"Living"};
  if(issue==="target")command.targets.Study=24;
  await assert.rejects(panel.roomCommand(command));
  assert.deepEqual(calls,[]);
});
test("a rejected reference change prevents starting the system",async()=>{
  const {panel,command,calls}=fixture();
  const service=panel.hass.callService;
  panel.hass.callService=(domain,name,fields)=>{
    if(name==="select_option")throw Error("device rejected option");
    return service(domain,name,fields);
  };
  await assert.rejects(panel.roomCommand(command),/device rejected/);
  assert.ok(!calls.includes("set_hvac_mode"));
});
test("manual off works with missing reference",async()=>{
  const {panel,command,calls,states}=fixture();
  states["climate.master"].state="cool";
  delete states["select.reference"];
  await panel.roomCommand({...command,mode:"off"});
  assert.deepEqual(calls,["set_hvac_mode"]);
});

test("room state follows MyZone and AC activity independently of saved preferences",()=>{
  const {panel,states}=fixture();
  states["climate.master"].state="cool";
  states["climate.master"].attributes.hvac_action="cooling";
  const s=panel.roomState();
  assert.equal(s.activity,"cooling");
  assert.equal(s.eZoneReference,"Hall");
  assert.equal(s.preferences.main,"Study");
  states["select.reference"].state="Inactive";
  assert.equal(panel.roomState().eZoneReference,null);
});

test("historical zones follow actual mode and damper transitions across the day",async()=>{
  const {panel}=fixture();
  const day="2026-01-01",start=Date.parse(day+"T00:00:00+08:00");
  function sample(entity_id,min,state,action){
    return {entity_id,last_updated:new Date(start+min*60000).toISOString(),state,attributes:{hvac_action:action}};
  }
  const system="climate.master",zone="climate.living";
  panel.hass.callApi=async(method,path)=>{
    assert.equal(method,"GET");
    assert.match(path,/history\/period\//);
    return [[sample(system,-5,"off"),sample(system,420,"cool","cooling"),sample(system,440,"cool","idle"),
      sample(system,450,"heat"),sample(system,455,"off")],
      [sample(zone,0,"off"),sample(zone,422,"heat_cool"),sample(zone,454,"off")]];
  };
  assert.deepEqual(Array.from((await panel.recordedActivity(day)).Living,r=>Array.from(r)),
    [[0,422,"off"],[422,440,"cool"],[440,450,"off"],[450,454,"heat_mode"],[454,1440,"off"]]);
});
