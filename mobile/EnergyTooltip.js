import React from "react";
import {Rect, Text as Label} from "react-native-svg";
import {palette} from "./palette";

// Snap within a continuous run of readings. Never jump across a missing interval.
export function energyPointAt(points, at) {
  let previous;
  for (const point of points) {
    if (point.at === at) return point;
    if (point.at > at) {
      if (!previous) return point.at-at<=1 ? point : null;
      if (point.at-previous.at>360) {
        if (at-previous.at<=1) return previous;
        return point.at-at<=1 ? point : null;
      }
      return at-previous.at<=point.at-at ? previous : point;
    }
    previous=point;
  }
  return previous && at-previous.at<=1 ? previous : null;
}

export function EnergyTooltip({axes,cursor,pointY,time,metric,reading,color}) {
  const width=Math.min(152,axes.right-axes.left), height=59;
  const left=Math.max(axes.left,Math.min(axes.right-width,
    cursor+10+width<=axes.right ? cursor+10 : cursor-width-10));
  const top=Math.max(axes.top,Math.min(axes.bottom-height,
    pointY==null ? axes.top+4 : pointY-height-10>=axes.top ? pointY-height-10 : pointY+10));
  return <>
    <Rect x={left} y={top} width={width} height={height} rx={7} fill={palette.surface} stroke={palette.line}/>
    <Label x={left+9} y={top+15} fontSize={11} fill={palette.muted}>{time+" AWST"}</Label>
    <Label x={left+9} y={top+32} fontSize={12} fill={palette.limestone}>{metric}</Label>
    <Label x={left+9} y={top+50} fontSize={14} fontWeight="bold" fill={color}>{reading}</Label>
  </>;
}
