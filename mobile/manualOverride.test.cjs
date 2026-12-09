const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const vm=require("node:vm");
let Panel;
vm.runInNewContext(readFileSync(__dirname+"/ehome-panel.js","utf8"),{
  HTMLElement:class {},customElements:{define:(_,cls)=>Panel=cls},setTimeout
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
