import {useChartDismiss} from "./useChartDismiss";
import React,{useEffect,useRef,useState} from "react";

export default function ReportPlot({name,maxX,ticks,series,bands=[],selected,onSelect,tip,unit,includeZero=false,decimal=1,marker}) {
  const ref=useChartDismiss(selected!=null,onSelect),pointer=useRef(null);
  const [width,setWidth]=useState(320);
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(Math.max(180,entry.contentRect.width)));
    observer.observe(ref.current);
    return ()=>observer.disconnect();
  },[]);
  const left=38,right=width-11,top=28,base=157;
  const values=series.flatMap(s=>s.points.map(p=>p.y)).filter(Number.isFinite);
  let lo=values.length?Math.min(...values):0,hi=values.length?Math.max(...values):1;
  if(includeZero){lo=Math.min(0,lo);hi=Math.max(0,hi);}
  const raw=Math.max(hi-lo,0.2)/3,order=10**Math.floor(Math.log10(raw));
  const step=([1,2,2.5,5,10].find(n=>n*order>=raw)||10)*order;
  lo=Math.floor(lo/step)*step;hi=Math.ceil(hi/step)*step;
  if(hi<=lo) hi=lo+step;
  const x=v=>left+(right-left)*v/maxX,y=v=>base-(base-top)*(v-lo)/(hi-lo);
  const select=e=>{
    const px=e.clientX-ref.current.getBoundingClientRect().left;
    onSelect(Math.max(0,Math.min(maxX,Math.round((px-left)*maxX/(right-left)))));
  };
  const grid=[];
  for(let i=0;i<=Math.round((hi-lo)/step);i++){
    const v=lo+i*step;
    grid.push(<g key={i}><line x1={left} x2={right} y1={y(v)} y2={y(v)} stroke={Math.abs(v)<1e-8?'#716253':'#403932'}/><text x={left-5} y={y(v)+3} textAnchor="end">{Number(v.toFixed(decimal))}</text></g>);
  }
  const interaction=onSelect ? {
    role:'slider', tabIndex:0, 'aria-valuemin':0, 'aria-valuemax':maxX, 'aria-valuenow':selected??0,
    onKeyDown:e=>{
      if(['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();
        onSelect(Math.max(0,Math.min(maxX,(selected??0)+(e.key==='ArrowRight'?1:-1))));
      }
    },
    onPointerDown:e=>{pointer.current=e.pointerId;e.currentTarget.setPointerCapture(e.pointerId);select(e);},
    onPointerMove:e=>{if(pointer.current===e.pointerId)select(e);},
    onPointerUp:()=>{pointer.current=null;}, onPointerCancel:()=>{pointer.current=null;}
  } : {role:'img'};
  return <div className="plot" ref={ref}>
    <svg height="183" aria-label={name} {...interaction}
      style={{fontSize:10,fill:'#c2b5a5',touchAction:'pan-y'}}>
      <text x={left} y={15}>{unit}</text>
      {bands.map((b,i)=><rect key={i} x={x(b.start)} y={top} width={x(b.end)-x(b.start)} height={base-top} fill={b.color} opacity=".085"/>)}
      {grid}
      {ticks.map(([v,label],i)=><text key={v} x={x(v)} y={base+18} textAnchor={i===0?'start':i===ticks.length-1?'end':'middle'}>{label}</text>)}
      {series.map(({points,color,dash},i)=>{
        let path='',prev=null;
        const dots=[];
        for(let j=0;j<points.length;j++){
          const p=points[j];
          if(!Number.isFinite(p.y)){prev=null;continue;}
          path+=(prev&&!p.break?'L':'M')+x(p.x).toFixed(2)+' '+y(p.y).toFixed(2)+' ';
          if(p.partial||(!prev||p.break)&&(!points[j+1]||points[j+1].break||!Number.isFinite(points[j+1].y)))dots.push(<circle key={j} cx={x(p.x)} cy={y(p.y)} r={3} fill={p.partial?'#1d1a18':color} stroke={color}/>);
          prev=p;
        }
        return <g key={i}><path d={path} fill="none" stroke={color} strokeWidth="1.8" strokeDasharray={dash}/>{dots}</g>;
      })}
      {marker&&<circle cx={x(marker.x)} cy={y(marker.y)} r="3.5" fill="#efbe69" stroke="#1d1a18"/>}
      {selected!=null&&<line x1={x(selected)} x2={x(selected)} y1={top} y2={base} stroke="#f1e5d4" strokeDasharray="3 3"/>}
    </svg>
    {selected!=null&&tip&&<div className="tip" style={selected>maxX*.52?{left:38}:{right:8}}>{tip}</div>}
  </div>;
}
