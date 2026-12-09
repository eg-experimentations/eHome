export const roomSchedules = {
  "Living room": [[420,1260]],
  "Bedroom 1": [[420,600],[1080,1260]],
  "Bedroom 2": [[420,1260]],
  "Bedroom 3": [[420,1260]],
  "Big room": [[420,1260]],
  Study: [[420,1260]],
  Hall: [[420,1380]],
  Gym: [],
};

export function scheduled(windows, minute) {
  return windows.some(([start,end]) => start < end
    ? start <= minute && minute < end : minute >= start || minute < end);
}

function timeLabel(minute) {
  return String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0");
}

export function formatWindows(windows) {
  return windows.map(([start,end]) => timeLabel(start)+"–"+timeLabel(end)).join(", ");
}

export function parseWindows(text) {
  if (!text.trim()) return [];
  const windows = [];
  for (const part of text.split(",")) {
    const match = part.trim().match(/^(\d{1,2}):([0-5]\d)\s*[-–]\s*(\d{1,2}):([0-5]\d)$/);
    if (!match) return null;
    const start = Number(match[1])*60 + Number(match[2]);
    const end = Number(match[3])*60 + Number(match[4]);
    if (start >= 1440 || end > 1440 || start === end) return null;
    windows.push([start,end]);
  }
  return windows;
}
