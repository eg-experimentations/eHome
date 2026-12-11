import {rooms, tempAt, sample, tariff, importRates, exportRate} from "./demo";

export const demoToday = "2026-12-08";
const dayMs = 86400000;
export const shiftDay = (day, n) => new Date(Date.parse(day) + n*dayMs).toISOString().slice(0,10);

export function demoCost(day, now) {
  const offset = Math.round((Date.parse(demoToday)-Date.parse(day))/dayMs);
  const shape = offset < 7 ? offset : Math.round(3 + 2*Math.sin(offset*.48) + Math.cos(offset*.12));
  const until = offset === 0 ? now : 1440;
  const periods = {}, intervals = [], temperatures = {};
  let importCost = 0, exportCredit = 0;
  for (let start=0; start<until; start+=5) {
    const end=Math.min(until,start+5), hours=(end-start)/60;
    const band=tariff(start), rate=importRates[band];
    const a=sample(start,shape).grid, b=sample(end,shape).grid;
    const kwh=(Math.max(0,a)+Math.max(0,b))*hours/2;
    const credit=(Math.max(0,-a)+Math.max(0,-b))*hours*exportRate/2;
    const bucket=periods[band] ||= {kwh:0,cost:0};
    if (band==="Peak") bucket.windows ||= [[900,1260]];
    bucket.kwh+=kwh; bucket.cost+=kwh*rate;
    importCost+=kwh*rate; exportCredit+=credit;
    intervals.push({start,end,grid:(a+b)/2,rate,feed:exportRate,band,delta:kwh*rate-credit,running:importCost-exportCredit});
  }
  rooms.forEach(([name],i)=>{
    if(until) temperatures[name]={mean:intervals.reduce((s,r)=>s+tempAt((r.start+r.end)/2,shape,i)*(r.end-r.start),0)/until,minutes:until};
  });
  return {day,periods,intervals,temperatures,cost:{importCost,exportCredit,netCost:importCost-exportCredit,coveredMinutes:until}};
}
export function demoYear(year,now) {
  const days=[];
  for(let day=year+"-01-01";day<=demoToday && day.startsWith(String(year));day=shiftDay(day,1)){
    const {cost,temperatures}=demoCost(day,now);
    days.push({day,actual:cost.netCost,covered:cost.coveredMinutes,temperatures});
  }
  return {days};
}
