import test from "node:test";
import assert from "node:assert/strict";
import {roomStatus} from "./roomStatus.mjs";

test("live assignment and main follow the physical session, saved selection returns when off",()=>{
  const input={mode:"cool",activity:"cooling",zone:{known:true,open:true,referenceOption:"HALL"},reference:"HALL",selected:false,savedMain:false};
  assert.deepEqual(roomStatus(input),{mark:"✓",label:"Cooling · outside saved selection",main:true,tone:"running"});
  assert.equal(roomStatus({...input,zone:{...input.zone,open:false},selected:true}).mark,"−");
  assert.equal(roomStatus({...input,activity:"idle"}).tone,"standby");
  assert.deepEqual(roomStatus({...input,mode:"off",selected:true,savedMain:true}),{mark:"−",label:"Selected · AC off",main:true,tone:"standby"});
  assert.equal(roomStatus({...input,mode:"off"}).mark,"");
  assert.equal(roomStatus({...input,reference:null,savedMain:true}).main,false);
  assert.equal(roomStatus({...input,mode:"unavailable"}).label,"Zone status unavailable");
});
