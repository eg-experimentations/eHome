export async function readHouseholdHistory(day, signal, totals) {
  if (window.parent!==window && location.pathname.startsWith("/local/ehome/")) {
    // Parent validates the frame and forwards just the dated request via HA authentication.
    return new Promise((resolve,reject)=>{
      const id=Math.random().toString(36).slice(2);
      const stop=()=>{clearTimeout(timer);window.removeEventListener("message",receive);signal.removeEventListener("abort",cancel);};
      const cancel=()=>{stop();reject(new Error("History request ended"));};
      const receive=e=>{
        if(e.source!==parent || e.origin!==location.origin || e.data?.id!==id) return;
        stop();e.data.error?reject(new Error(e.data.error)):resolve(e.data.report);
      };
      const timer=setTimeout(cancel,totals==="trends"?120000:24000);
      window.addEventListener("message",receive);
      signal.addEventListener("abort",cancel,{once:true});
      parent.postMessage({type:"ehome-history",day,id,totals},location.origin);
    });
  }
  const response=await fetch("/api/ehome/history/"+day+(totals==="trends"?"?trends=1":totals?"?totals=1":""),{signal,cache:"no-store"});
  if(!response.ok) throw new Error("Household history unavailable");
  return response.json();
}
