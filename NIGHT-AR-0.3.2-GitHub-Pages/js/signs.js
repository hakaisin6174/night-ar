import { validPoint } from "./geometry.js";

export const types = { stop:"一時停止", speed20:"最高速度20 km/h", speed30:"最高速度30 km/h",
  speed40:"最高速度40 km/h", speed50:"最高速度50 km/h", speed60:"最高速度60 km/h",
  entry:"車両進入禁止", oneWay:"一方通行", slow:"徐行", crossing:"横断歩道", closed:"通行止め" };
export const signKey = "night-ar.signs.v1";
export function makeSign(values) {
  return { id:crypto.randomUUID(), altitude:null, facingDirection:null, positionAccuracy:null,
    description:"",updatedAt:new Date().toISOString(),source:"端末で手動登録",verified:false,isTest:true,
    schemaVersion:2,createdAt:new Date().toISOString(),...values,name:values.name?.trim() || types[values.type], speedLimit:values.type.startsWith("speed") ? Number(values.type.slice(5)) : null };
}

export function validate(rows) {
  if (!Array.isArray(rows)) throw Error("標識のJSON配列を選択してください");
  const ids = new Set();
  const number = (v,min,max) => Number.isFinite(v) && v>=min && v<=max;
  const optional = (v,min,max) => v===null || number(v,min,max);
  for (const s of rows) {
    if (!validPoint(s) || !Object.hasOwn(types,s.type) || typeof s.id!=="string" || !s.id.trim() ||
      ids.has(s.id) || typeof s.type!=="string" || typeof s.name!=="string" || !s.name.trim() ||
      (s.schemaVersion!==undefined && s.schemaVersion!==2) ||
      (s.createdAt!=null && (typeof s.createdAt!=="string" || !Number.isFinite(Date.parse(s.createdAt)))) || typeof s.description!=="string" || typeof s.source!=="string" ||
      !optional(s.heightAboveGround,0,100) || !optional(s.altitude,-1000,10000) ||
      !optional(s.positionAccuracy,0,100000) || !optional(s.facingDirection,0,360) ||
      typeof s.verified!=="boolean" || typeof s.isTest!=="boolean" || typeof s.updatedAt!=="string" ||
      !Number.isFinite(Date.parse(s.updatedAt)) ||
      s.speedLimit!==(s.type.startsWith("speed") ? Number(s.type.slice(5)) : null)) {
      throw Error("標識データに不正な値、欠落、またはIDの重複があります");
    }
    ids.add(s.id);
  }
  return rows;
}

export function saveSigns(rows) {
  localStorage.setItem(signKey,JSON.stringify(validate(rows)));
  return rows;
}

export function downloadSigns(rows) {
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:"application/json"}));
  link.download="night-ar-signs.json";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}

export function signArt(type) {
  const red="#d82032", blue="#064498";
  const ring='<circle cx="50" cy="50" r="44" fill="white" stroke="'+red+'" stroke-width="10"/>';
  const text=(label,y,size,color)=>'<text x="50" y="'+y+'" text-anchor="middle" font-family="sans-serif" font-weight="bold" font-size="'+size+'" fill="'+color+'">'+label+'</text>';
  const shapes={
    closed:ring+'<path d="M21 21L79 79M21 79L79 21" stroke="'+red+'" stroke-width="9"/>',
    entry:'<circle cx="50" cy="50" r="48" fill="'+red+'"/><path stroke="white" stroke-width="15" d="M14 50H86"/>',
    oneWay:'<rect x="2" y="20" width="96" height="60" rx="4" fill="'+blue+'" stroke="white" stroke-width="3"/><path fill="white" d="M10 43H60V30L92 50L60 70V57H10Z"/>',
    crossing:'<path fill="'+blue+'" stroke="white" stroke-width="3" d="M50 3L96 38V96H4V38Z"/><path fill="white" d="M50 18L86 82H14Z"/><g fill="'+blue+'"><circle cx="52" cy="39" r="5"/><path d="M52 45L46 58L58 65L63 76M47 58L36 76M51 47L60 55M50 47L39 51L36 58" stroke="'+blue+'" stroke-width="5" fill="none"/><path d="M25 76H75V79H25Z"/></g>'
  };
  let body=shapes[type];
  if (type.startsWith("speed")) body=ring+text(type.slice(5),66,46,blue);
  if (type==="stop" || type==="slow") {
    const stop=type==="stop", ink=stop?"white":blue;
    body='<path d="M6 11H94L50 90Z" stroke-linejoin="round" stroke="'+red+'" stroke-width="9" fill="'+(stop?red:"white")+'"/>'+
      text(stop?"止まれ":"徐行",39,18,ink)+text(stop?"STOP":"SLOW",53,11,ink);
  }
  return '<svg viewBox="0 0 100 100" aria-hidden="true">'+body+'</svg>';
}
