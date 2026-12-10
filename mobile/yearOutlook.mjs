// Report dates are Perth calendar dates. UTC arithmetic keeps day indices integral.
const DAY=86400000;
export const requiredDays=7;
export function yearOutlook(rows,through,finished,budgetForDay){
  const year=Number(through.slice(0,4));
  const first=Date.UTC(year,0,1);
  const length=(Date.UTC(year+1,0,1)-first)/DAY;
  const last=Math.round((Date.parse(through)-first)/DAY)-(finished?0:1);
  const complete=new Map();
  for(const r of rows||[]){
    const i=(Date.parse(r.day)-first)/DAY;
    if(i<=last && r.covered>=1440-1/60 && Number.isFinite(r.actual)) complete.set(i,r.actual);
  }
  const date=i=>new Date(first+i*DAY).toISOString().slice(0,10);
  let count=0,spent=0,expected=0;
  for(let i=last-27;i<=last;i++){
    if(!complete.has(i))continue;
    count++;spent+=complete.get(i);expected+=budgetForDay(date(i));
  }
  const ready=count>=requiredDays;
  let cutoff=last;
  while(cutoff>=0 && !complete.has(cutoff))cutoff--;
  // Restart both cumulative series after a gap so neither implies unobserved spending.
  let start=cutoff+1;
  while(start>0 && complete.has(start-1))start--;
  if(!ready)start=0;
  const points=[];
  let cost=0,budget=0,remaining=0,remainingBudget=0;
  for(let i=0;i<length;i++){
    if(i<start){points.push({day:date(i),cost:null,budget:null});continue;}
    const daily=budgetForDay(date(i));
    budget+=daily;
    if(i<=cutoff)cost+=complete.get(i)??0;
    else if(ready){const estimate=daily*spent/expected;cost+=estimate;remaining+=estimate;remainingBudget+=daily;}
    points.push({day:date(i),budget,cost:ready?cost:null});
  }
  return {ready,count,start,cutoff,points,fullYear:start===0,remaining,remainingBudget};
}
