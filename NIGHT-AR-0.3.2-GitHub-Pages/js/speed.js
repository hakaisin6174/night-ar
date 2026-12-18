import {locate,validPoint} from "./geometry.js";

export const defaults={enabled:false,limit:40,gap:2,sound:true,visual:true,volume:50,repeat:5,clean:"warning",estimate:false};
export const expiry=5000;
export function validate(s){
  const integer=(x,a,b)=>Number.isInteger(x)&&x>=a&&x<=b;
  if(!s || !["enabled","sound","visual","estimate"].every(k=>typeof s[k]==="boolean") ||
    !integer(s.limit,10,120)||!integer(s.gap,0,s.limit)||!integer(s.volume,0,100)||
    !integer(s.repeat,1,60)||!["always","warning","hidden"].includes(s.clean))
    throw Error("速度設定を確認してください。解除幅は警告速度以下です。");
  return s;
}

export function transition(previous,value,s){
  if(!s.enabled)return "DISABLED";
  if(!Number.isFinite(value)||value<0)return "UNAVAILABLE";
  const threshold=previous==="WARNING"?s.limit-s.gap:s.limit;
  return value>threshold?"WARNING":"NORMAL";
}

// Endpoint displacement avoids accumulating stationary GPS jitter as travel.
export function estimate(points){
  if(points.length<3)return null;
  const a=points[0],b=points.at(-1),dt=(b.timestamp-a.timestamp)/1000;
  if(dt<2 || dt>8)return null;
  const d=locate(a,b).distance;
  if(d<Math.max(5,2*Math.hypot(a.accuracy,b.accuracy)) || d/dt>90)return null;
  let path=0;
  for(let i=1;i<points.length;i++){
    const step=locate(points[i-1],points[i]).distance;
    const seconds=(points[i].timestamp-points[i-1].timestamp)/1000;
    if(seconds<=0 || seconds>=5 || step>90*seconds+points[i].accuracy+points[i-1].accuracy)return null;
    path+=step;
  }
  return path<=1.35*d?d/dt*3.6:null;
}

export function meter(){
  let points=[],ticks=[],latest={},state="DISABLED",lastTime=null;
  function reset(reason){
    points=[];ticks=[];latest={reason};state="DISABLED";lastTime=null;
  }
  function sample(p,now){
    const {timestamp,accuracy,speed}=p;
    if(!Number.isFinite(timestamp)||timestamp>now||now-timestamp>=expiry||timestamp<lastTime){
      reset("測位時刻が無効または古い");return;
    }
    if(timestamp===lastTime){
      if(speed!==latest.rawMps && !(speed==null && latest.rawMps===null))reset("同時刻の速度が不一致");
      return;
    }
    if(lastTime!==null && timestamp-lastTime>=expiry)reset("更新停止");
    const elapsed=timestamp-lastTime;
    lastTime=timestamp;
    ticks=ticks.filter(t=>now-t<5000);

    const good=validPoint(p)&&Number.isFinite(accuracy)&&accuracy>=0&&accuracy<=25;
    if(!good)points=[];
    else {
      points=points.filter(x=>timestamp-x.timestamp<=8000);
      if(points.length && locate(points.at(-1),p).distance>90*elapsed/1000+accuracy+points.at(-1).accuracy)points=[];
      points.push(p);
      points=points.slice(-64);
    }
    const estimatedKmh=estimate(points);
    const directKmh=Number.isFinite(speed)&&speed>=0&&speed<=100?speed*3.6:null;
    const missing=speed==null && !p.invalidSpeed;
    const value=directKmh??(missing?estimatedKmh:null);
    if(value!==null)ticks.push(now);
    const source=directKmh!==null?"GPS":value!==null?"座標推定":"取得不可";
    const alpha=1-Math.exp(-elapsed/400);
    const filteredKmh=value===null?null:latest.source!==source||Math.abs(value-latest.filteredKmh)>4||value===0?
      value:latest.filteredKmh+alpha*(value-latest.filteredKmh);
    latest={timestamp,receivedAt:now,accuracy,rawMps:Number.isFinite(speed)?speed:null,directKmh,estimatedKmh,
      filteredKmh,displayKmh:filteredKmh===null?null:Math.round(filteredKmh),source,
      reason:value!==null?null:missing?"直接速度なし・推定材料不足":"速度異常"};
  }
  function read(now,s){
    const ageMs=latest.timestamp==null?null:now-latest.timestamp;
    const stale=ageMs!==null&&(ageMs<0||ageMs>=expiry);
    if(stale){points=[];state="UNAVAILABLE";}
    const valid=!stale && latest.filteredKmh!=null;
    const decisionKmh=valid?(latest.directKmh??(s.estimate?latest.estimatedKmh:null)):null;
    state=transition(state,decisionKmh,s);
    return {...latest,ageMs,valid,decisionKmh,state,limit:s.limit,release:s.limit-s.gap,
      displayKmh:valid?latest.displayKmh:null,hz:ticks.filter(t=>now-t<5000).length/5,
      reason:stale?"速度更新停止":latest.reason??(valid&&decisionKmh===null?"推定値は警告対象外":valid?null:"測位待ち")};
  }
  return {reset,sample,read};
}
