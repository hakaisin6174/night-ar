import {speedPanel} from "./speed-ui.js";
import {manage} from "./manage.js";
import {cleanMode,defaults} from "./clean.js";
import {filterFix,locate,delta,blocked,assess,project,cameraSpace,lens,smooth,livePose,validPoint} from "./geometry.js";
import {types,signKey,makeSign,validate,saveSigns,downloadSigns,signArt} from "./signs.js";

const el=id=>document.getElementById(id);
const options={...defaults,radius:100,horizontal:48,vertical:62,correction:0,warn:5,coarse:10,cutoff:20,strength:0.5,cameraHeight:1.5,rear:false};
const controls=[
  ["horizontal","横画角 °",10,160],["vertical","縦画角 °",10,160],["correction","方角補正 °",-180,180],
  ["warn","警告開始 m",0,100],["coarse","方向のみ m",0,100],["cutoff","周辺情報のみ m",0,100],
  ["strength","平滑化 0〜1",0,1],["cameraHeight","カメラ地上高 m",0,10]
];
const signFields=[["latitude","緯度",-90,90],["longitude","経度",-180,180],["heightAboveGround","地上高 m",0,100,null],
  ["altitude","中心の楕円体高 m",-1000,10000,null],["facingDirection","正面方位 °",0,360,null],
  ["positionAccuracy","座標精度 m",0,100000,null]];
const simulated=[
  ["yaw","方角 °",0,360,0],["pitch","ピッチ °",-89,89,0],["roll","ロール °",-180,180,0],
  ["accuracy","GPS精度 m",0,100,3],["compassAccuracy","方角精度 °",0,90,5],
  ["age","GPS経過秒",0,3600,0],["poseAge","姿勢経過秒",0,3600,0],
  ["latitude","端末緯度",-90,90,35],["longitude","端末経度",-180,180,135],["altitude","端末高度 m",-1000,10000,10],
  ["lat","標識緯度",-90,90,35.00045],["lon","標識経度",-180,180,135],["height","標識地上高 m",0,100,2.5]
];
function fields(list,defaults={}) {
  return list.map(([key,label,min,max,value])=>`<label>${label}<input type="number" step="any" name="${key}" min="${min}" max="${max}" value="${defaults[key]??value??""}" ${value===null?"":"required"}></label>`).join("");
}
function values(form,list) {
  return Object.fromEntries(list.map(([key])=>{
    const input=form.elements.namedItem(key);
    return [key,input.value===""?null:input.valueAsNumber];
  }));
}
const select='<label>標識の種類<select name="type">'+Object.entries(types).map(([k,v])=>`<option value="${k}">${v}</option>`).join("")+'</select></label>';
const storageKey="night-ar.options.v2";
function checkSettings(s) {
  if (!s || ![25,50,100,200,300].includes(s.radius) || typeof s.rear!=="boolean" ||
    !controls.every(([k,,min,max])=>Number.isFinite(s[k]) && s[k]>=min && s[k]<=max) ||
    !(s.warn<s.coarse && s.coarse<s.cutoff)) throw Error("設定を確認してください。警告 < 方向のみ < 周辺情報のみの順です");
  for(const [key,initial] of Object.entries(defaults)){
    if(s[key]!==undefined && typeof s[key]!==typeof initial)throw Error("シンプルAR設定が不正です");
  }
  for(const [key,min,max] of [["scale",50,180],["opacity",10,100],["seconds",1,60]]){
    if(s[key]!==undefined && (!Number.isInteger(s[key]) || s[key]<min || s[key]>max))throw Error("シンプルAR設定が範囲外です");
  }
  return s;
}

export function setupAR(stop) {
  let rows=[],problem="",sim=false,live=null,filtered=null,last=0,fps=0,frames=0,since=0;
  let debug={},cache=null,previousFix=null;
  try { rows=validate(JSON.parse(localStorage.getItem(signKey)??"[]")); }
  catch { problem="保存標識を読めません。登録画面からJSONを復元してください"; }
  try { Object.assign(options,checkSettings(JSON.parse(localStorage.getItem(storageKey)??"null")??options)); }
  catch { el("configNotice").textContent="設定を初期値に戻しました"; }
  const form=el("registerForm"),settings=el("settingsForm"),demo=el("demoForm");
  form.innerHTML=select+fields(signFields)+'<label>備考<input name="description" ></label><button type="button" id="copyGPS">現在地をコピー</button><label>名称<input required name="titleText"></label><label>取得元<input name="source" value="端末で手動登録"></label><label>現地確認済み<input type="checkbox" name="verified"></label><label>TEST<input type="checkbox" name="isTest" checked></label><label>正面（真北0°）<input id="bearing" type="range" min="0" max="359"><output id="directionLabel"></output></label><p>速度は種類で設定。正面は標識の表面が向く方向です。高さ等は不明なら空欄。</p><button class="primary">標識を保存</button>';
  settings.innerHTML='<label>半径<select name="radius">'+[25,50,100,200,300].map(n=>`<option value="${n}">${n} m</option>`).join("")+'</select></label>'+
    fields(controls,options)+'<label>背後の矢印<input type="checkbox" name="rear"></label><button class="primary">設定を保存</button>';
  settings.elements.radius.value=options.radius;
  settings.elements.rear.checked=options.rear;
  demo.innerHTML=fields(simulated)+select;
  for(const key of ["yaw","pitch","roll"]) {
    const input=demo.elements[key];
    const slider=document.createElement("input");
    slider.type="range";
    slider.min=input.min;
    slider.max=input.max;
    slider.value=input.value;
    slider.setAttribute("aria-label",input.parentElement.textContent);
    slider.oninput=()=>{input.value=slider.value;};
    input.oninput=()=>{slider.value=input.value;};
    input.parentElement.append(slider);
  }
  const layer=el("overlay");
  const status=el("arStatus");
  const clean=cleanMode(settings,options);
  const speed=speedPanel(settings,options.speed);
  function gps(){
    const p=live?.position;
    return !sim && live?.running && !live.gpsProblem && validPoint(p) && p.timestamp<=Date.now()+1000 && Date.now()-p.timestamp<15000?p:null;
  }
  const manager=manage({rows:()=>rows,error:()=>problem,gps,radius:()=>options.radius,
    heading:()=>live?.heading?.angle==null?null:live.heading.angle+options.correction,
    persist(next){
      try {rows=saveSigns(next);}
      catch(e){alert("保存失敗 · "+e.message);return false;}
      problem="";
      cache=null;
      manager.refresh();
      return true;
    }
  },form,()=>({...values(form,signFields),type:form.elements.type.value,description:form.elements.description.value}));
  el("configure").onclick=()=>el("settings").showModal();
  for(const b of document.querySelectorAll("dialog .close")) b.onclick=()=>b.closest("dialog").close();
  el("copyGPS").onclick=()=>{
    const p=live?.position;
    if(sim || !validPoint(p) || live.gpsProblem || !Number.isFinite(p.timestamp) || Date.now()-p.timestamp>=15000) {
      el("saveNotice").textContent="最新の実測GPSが必要です";return;
    }
    for(const k of ["latitude","longitude"]) form.elements[k].value=p[k];
    form.elements.positionAccuracy.value=p.accuracy??"";
    el("saveNotice").textContent="現在地と水平精度をコピーしました";
  };
  settings.onsubmit=e=>{
    e.preventDefault();
    try {
      const next=checkSettings({speed:speed.readSettings(),...clean.read(),...values(settings,controls),radius:Number(settings.elements.radius.value),rear:settings.elements.rear.checked});
      localStorage.setItem(storageKey,JSON.stringify(next));
      Object.assign(options,next);
      speed.apply(next.speed);
      fix=filtered=cache=null;
      el("configNotice").textContent="";
      el("settings").close();
    } catch(err){el("configNotice").textContent=err.message;}
  };
  function mode(enabled) {
    sim=enabled;
    fix=filtered=cache=null;
    debug={};
    el("simulation").hidden=!enabled;
    document.body.classList.toggle("sim",enabled);
    el("register").disabled=enabled;
    el("debug-panel").hidden=true;
    el("debug-toggle").setAttribute("aria-expanded","false");
    el("simulate").textContent=enabled?"模擬を終了":"シミュレーション";
    el("settings").close();
    if(enabled)stop();
    speed.setMode(enabled?"demo":"idle");
    previousFix=null;
    if(enabled && frame===null)frame=requestAnimationFrame(tick);
    draw(performance.now());
    if(!enabled)reset(problem);
  }
  el("simulate").onclick=()=>mode(!sim);
  el("exitDemo").onclick=()=>mode(false);
  demo.onsubmit=e=>e.preventDefault();
  function report(message){
    if(status.textContent!==message)status.textContent=message;
  }
  const vicinity=el("vicinity");
  let fix=null,cardKey="";
  function renderCards(cards){
    const key=JSON.stringify(cards);
    if(cardKey===key)return;
    cardKey=key;
    vicinity.hidden=!cards.length;
    vicinity.replaceChildren(...cards.map(({text,type,icon})=>{
      const card=document.createElement("article");
      if(icon)card.innerHTML=signArt(type);
      card.append(document.createTextNode(text));
      return card;
    }));
  }
  function reset(reason) {
    renderCards([]);
    fix=null;
    filtered=cache=null;
    if(layer.childElementCount)layer.replaceChildren();
    report((sim?"模擬 · ":"")+(reason?"AR停止 · "+reason:"カメラ停止中 · 通常へ戻り開始"));
    if(!clean.active && el("nearby").textContent!=="周辺 —")el("nearby").textContent="周辺 —";
    if(!clean.active)debug={...debug,displayMode:"AR停止",reason,shown:0,targets:[]};
  }
  function draw(time) {
    if(manager.busy)return;
    const compact=clean.active;
    const now=Date.now();
    frames++;
    if(time-since>=1000){fps=Math.round(frames*1000/(time-since));frames=0;since=time;}
    const dt=time-last;
    last=time;
    const video=el("camera");
    let raw,signs=rows;
    const w=layer.clientWidth,h=layer.clientHeight;
    let vw=video.videoWidth,vh=video.videoHeight;
    if(!compact)debug={mode:sim?"simulation":"live",fps,settings:{...options}};
    if(sim) {
      if(!demo.checkValidity())return reset("模擬入力を確認");
      const v=values(demo,simulated);
      raw={...v,timestamp:now-v.age*1000,poseTime:now-v.poseAge*1000};
      signs=[{id:"demo",type:demo.elements.type.value,name:types[demo.elements.type.value],latitude:v.lat,longitude:v.lon,
        altitude:null,heightAboveGround:v.height,positionAccuracy:1,isTest:true}];
      [vw,vh]=w>h?[4,3]:[3,4];
      if(!compact)el("simHeading").textContent="模擬 "+v.yaw+"° · GPS ±"+v.accuracy+" m";
    } else {
      if(!live?.running)return reset(problem);
      if(problem)return reset(problem);
      const {heading,pose,rotation,position,metadata}=live;
      const attitude=pose && livePose(pose,heading,rotation);
      raw={...position,...attitude,poseTime:pose?.receivedAt,compassAccuracy:heading?.accuracy};
      if(attitude)raw.yaw+=options.correction;
      if(!compact){debug.raw=raw;debug.gpsAgeMs=Number.isFinite(raw.timestamp)?now-raw.timestamp:null;}
      if(!live.cameraLive || video.paused || video.ended || !vw || !vh || metadata?.facingMode==="user")return reset("カメラ停止・背面映像を確認");
      if(live.gpsProblem)return reset("GPS再取得中");
      if(!attitude || pose.receivedAt!==heading.receivedAt)return reset("方角・姿勢の同期待ち");
    }
    if(!compact){debug.raw=raw;debug.gpsAgeMs=Number.isFinite(raw.timestamp)?now-raw.timestamp:null;}
    const reason=blocked(raw,now,options);
    if(reason)return reset(reason);
    if(!sim && previousFix && raw.timestamp!==previousFix.timestamp) {
      const seconds=(raw.timestamp-previousFix.timestamp)/1000;
      const movement=locate(previousFix,{...raw,heightAboveGround:0}).distance;
      if(seconds<0 || movement>Math.max(25,3*(raw.accuracy+previousFix.accuracy)+10*seconds)) {
        reset("GPS急変・次の測位を待機");
        if(seconds>=0)previousFix={...raw,rejected:true};
        return;
      }
    }
    if(!sim && previousFix?.rejected && previousFix.timestamp===raw.timestamp)return reset("GPS急変・次の測位を待機");
    if(!sim)previousFix=raw;
    if(filtered && Math.abs(delta(raw.yaw,filtered.yaw))>100 && dt<80 && !sim && !cache?.jump) {
      cache={jump:true};
      renderCards([]);
      layer.replaceChildren();
      status.textContent="方角の急変を再確認中";
      debug.reason=status.textContent;
      return;
    }
    if(cache?.jump)filtered=cache=null;
    fix=filterFix(sim?null:fix,raw,options.strength);
    filtered={...smooth(filtered,raw,options.strength,dt),...fix,accuracy:raw.accuracy};
    const p=filtered;
    const view=lens(w,h,vw,vh,options);
    if(!cache || sim || time-cache.time>250 || cache.timestamp!==p.timestamp) {
      const near=[];
      let outside=0;
      for(const sign of signs) {
        if(Math.abs(sign.latitude-p.latitude)>0.005){outside++;continue;}
        const loc=locate(p,sign,options.cameraHeight);
        if(loc.distance<=options.radius+1e-6)near.push({sign,...loc});else outside++;
      }
      cache={time,outside,timestamp:p.timestamp,near:near.sort((a,b)=>a.distance-b.distance)};
    }
    const targets=[],placed=[],cards=[];
    let invalid=false,approx=false,caution=false,rough=false;
    for(const loc of cache.near.slice(0,80)) {
      const {sign,distance,bearing,enu}=loc;
      const relative=delta(bearing,p.yaw);
      const camera=cameraSpace(enu,p);
      const screen=project(camera,view);
      const quality=assess(p,sign,loc,options);
      const item=compact?{}:{...loc,relative,camera,screen,...quality,display:"範囲外"};
      if(!compact)targets.push(item);
      const badge=(sign.isTest?"TEST ":"")+(sign.verified?"":"未確認 ");
      const distanceText=compact && !options.distance?"":"約"+distance.toFixed(1)+" m";
      const card=(direction,reason)=>{
        const text=[direction,badge+(compact && !options.names && options.icons?"":sign.name),distanceText].filter(Boolean).join("\n");
        cards.push({text,type:sign.type,icon:!compact || options.icons});
        item.display=direction;
        item.reason=reason;
      };
      if(quality.coarse){
        rough=true;
        const sector=["前方","右前","右","右後方","後方","左後方","左","左前"][(Math.round(relative/45)+8)%8];
        const point=quality.mode==="概略方向" && (options.rear || Math.abs(relative)<90);
        card(point?"概略 · "+sector:"周辺 · 方向不明",quality.reasons.join(" / "));
        continue;
      }
      if(!screen && !options.rear){item.display="背後・背後表示OFF";continue;}
      if(placed.length>=4){item.display="件数制限";continue;}
      const marginY=sim && !compact && h>w ? Math.min(h*.32,h/2-35) : 42;
      const arrow=!screen?.inside || screen.x<48 || screen.x>w-48 ||
        screen.y<46 || screen.y>h-marginY-54;
      if(compact && arrow && !options.arrows){item.display="視野外・シンプル矢印OFF";continue;}
      let x=screen?.x,y=screen?.y;
      let angle=Math.atan2(camera[0]*view.fx,camera[1]*view.fy)*180/Math.PI;
      if(!screen) angle=relative<0?-135:135;
      if(arrow) {
        const dx=Math.sin(angle*Math.PI/180),dy=-Math.cos(angle*Math.PI/180);
        const scale=Math.min((w/2-49)/Math.max(.001,Math.abs(dx)),(h/2-(dy>0?marginY+32:42))/Math.max(.001,Math.abs(dy)));
        x=w/2+dx*scale;y=h/2+dy*scale;
      }
      if(![x,y].every(Number.isFinite)){invalid=true;item.display="計算不可";continue;}
      if(placed.some(a=>Math.abs(a.x-x)<104 && Math.abs(a.y-y)<105)){item.display="重なり";continue;}
      const size=Math.max(42,Math.min(82,88-distance*.55));
      const label=(sign.isTest?"TEST ":"")+(sign.verified?"":"未確認 ")+(compact && !options.names?"":sign.name);
      const detail=compact?"":"GPS ±"+p.accuracy.toFixed(1)+" m · 登録 "+(sign.positionAccuracy===null?"不明":"±"+sign.positionAccuracy+" m");
      placed.push({x,y,size,caution:quality.caution,uncertainty:Math.ceil(quality.error),angle,arrow,type:sign.type,label,distanceText,detail,behind:!screen});
      approx ||= loc.height===null;
      caution ||= quality.caution;
      item.display=arrow?"視野外・矢印":quality.mode;
    }
    renderCards(cards);
    const count="周辺 "+cache.near.length+" 件";
    if(!compact && el("nearby").textContent!==count)el("nearby").textContent=count;
    const notes=["近似投影",sim?"模擬":live.heading.basis==="unknown"?"北基準不明":options.correction?"磁北＋補正":"磁北・未補正"];
    if(approx)notes.push("高さは概算");
    if(p.accuracy>options.cutoff)notes.push("GPS精度不足・周辺情報のみ");
    else if(rough || p.accuracy>options.coarse)notes.push("精度低下・方向は概略または不明");
    else if(caution || p.accuracy>options.warn)notes.push("精度注意");
    if(!sim && !live.metadata?.facingMode)notes.push("レンズ未確認");
    if(!cache.near.length)notes.push("範囲内の登録 0 件");
    if(compact){
      notes.splice(0,2,sim?"模擬 · 推定":"推定");
      if(!cache.near.length)notes.pop();
      if(!sim && live.heading.basis==="unknown")notes.push("北基準不明");
    }
    if(p.compassAccuracy==null || p.compassAccuracy>20)notes.push("方角精度注意");
    if(invalid)notes.push("位置推定失敗");
    report(notes.join(" · "));
    if(!compact)debug={...debug,filtered:p,view,targets,nearby:cache.near.length,outsideRadius:cache.outside,overLimit:Math.max(0,cache.near.length-80),shown:placed.length+cards.length,displayMode:[...new Set(targets.map(t=>t.display))],reason:placed.length+cards.length?null:targets[0]?.display??"設定半径内に登録なし"};
    while(layer.children.length>placed.length)layer.lastChild.remove();
    placed.forEach((a,i)=>{
      let node=layer.children[i];
      if(!node){node=document.createElement("div");layer.append(node);}
      node.classList.toggle("uncertain",a.caution && !a.arrow);
      const key=[a.caution,a.uncertainty,compact,options.icons,a.type,a.arrow,a.label,a.distanceText,a.detail,a.behind].join("|");
      if(node.dataset.key!==key) {
        node.dataset.key=key;
        node.innerHTML=(a.arrow?"<i>↑</i>":compact && !options.icons?"<span></span>":signArt(a.type))+"<b></b><small></small>";
        node.querySelector("b").textContent=(a.behind?"背後 ":"")+a.distanceText+(a.caution && !a.arrow?" 目安±"+a.uncertainty+"°":"");
        node.querySelector("small").textContent=a.label+(a.arrow || compact?"":" · "+a.detail);
      }
      node.style.left=a.x+"px";node.style.top=a.y+"px";
      node.style.setProperty("--size",a.size*(compact?options.scale/100:1)+"px");
      node.style.setProperty("--alpha",compact?options.opacity/100:1);
      if(a.arrow)node.firstChild.style.transform="rotate("+a.angle+"deg)";
    });
  }
  let frame=null;
  function tick(time) {
    frame=null;
    draw(time);
    if(!manager.busy && (sim || live?.running)) frame=requestAnimationFrame(tick);
  }
  function update(data) {
    live=data;
    if(manager.busy){
      renderCards([]);
      fix=cache=filtered=null;
      if(layer.childElementCount)layer.replaceChildren();
      if(!data.running)previousFix=null;
      return;
    }
    if(!sim && !data.running) {previousFix=null;reset(problem);return;}
    if(frame===null)frame=requestAnimationFrame(tick);
  }
  return {speed,update,get sim(){return sim;},get debug(){return debug;},exit(){if(sim)mode(false);}};
}
