import {locate,delta,blocked,assess,project,cameraSpace,lens,smooth,livePose,validPoint} from "./geometry.js";
import {types,signKey,makeSign,validate,saveSigns,downloadSigns,signArt} from "./signs.js";

const el=id=>document.getElementById(id);
const options={radius:100,horizontal:48,vertical:62,correction:0,warn:5,coarse:10,cutoff:20,strength:0.5,cameraHeight:1.5,rear:false};
const controls=[
  ["horizontal","横画角 °",10,160],["vertical","縦画角 °",10,160],["correction","方角補正 °",-180,180],
  ["warn","警告開始 m",0,100],["coarse","方向のみ m",0,100],["cutoff","停止 m",0,100],
  ["strength","平滑化 0〜1",0,1],["cameraHeight","カメラ地上高 m",0,10]
];
const signFields=[["latitude","緯度",-90,90],["longitude","経度",-180,180],["heightAboveGround","地上高 m",0,100,2.5],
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
    !(s.warn<s.coarse && s.coarse<s.cutoff)) throw Error("設定を確認してください。警告 < 方向のみ < 停止の順です");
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
  form.innerHTML=select+fields(signFields)+'<label>備考<input name="description" maxlength="300"></label><button type="button" id="copyGPS">現在地をコピー</button><button class="primary">TEST標識を保存</button>';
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
  function list() {
    el("saved").replaceChildren();
    for(const s of rows.slice(-100).reverse()) {
      const item=document.createElement("p");
      item.textContent=`${s.name} · ${s.latitude.toFixed(6)}, ${s.longitude.toFixed(6)} ${s.description}`;
      const remove=document.createElement("button");
      remove.textContent="削除";
      remove.onclick=()=>{if(confirm("この標識を削除しますか？")) persist(rows.filter(row=>row.id!==s.id));};
      item.append(remove);
      el("saved").append(item);
    }
    el("saveNotice").textContent=problem || "端末内 "+rows.length+" 件";
  }
  function persist(next) {
    try {
      rows=saveSigns(next);
      problem="";
      cache=null;
      list();
      return true;
    } catch(e) {el("saveNotice").textContent="保存失敗 "+e.message;return false;}
  }
  el("register").onclick=()=>{list();el("registry").showModal();};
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
  form.onsubmit=e=>{
    e.preventDefault();
    if(problem) return;
    const sign=makeSign({...values(form,signFields),type:form.elements.type.value,description:form.elements.description.value});
    if(persist([...rows,sign])) form.reset();
  };
  el("exportSigns").onclick=()=>downloadSigns(rows);
  el("importSigns").onchange=async e=>{
    const file=e.target.files[0];
    if(!file)return;
    e.target.value="";
    try {
      const incoming=validate(JSON.parse(await file.text()));
      if(confirm("端末の標識を読み込んだ "+incoming.length+" 件で置き換えますか？"))persist(incoming);
    } catch {el("saveNotice").textContent="読込失敗。JSONと各標識の項目を確認してください";}
  };
  settings.onsubmit=e=>{
    e.preventDefault();
    try {
      const next=checkSettings({...values(settings,controls),radius:Number(settings.elements.radius.value),rear:settings.elements.rear.checked});
      localStorage.setItem(storageKey,JSON.stringify(next));
      Object.assign(options,next);
      filtered=cache=null;
      el("configNotice").textContent="";
      el("settings").close();
    } catch(err){el("configNotice").textContent=err.message;}
  };
  function mode(enabled) {
    sim=enabled;
    filtered=cache=null;
    debug={};
    el("simulation").hidden=!enabled;
    document.body.classList.toggle("sim",enabled);
    el("register").disabled=enabled;
    el("debug-panel").hidden=true;
    el("debug-toggle").setAttribute("aria-expanded","false");
    el("simulate").textContent=enabled?"模擬を終了":"シミュレーション";
    el("settings").close();
    if(enabled)stop();
    previousFix=null;
    if(enabled && frame===null)frame=requestAnimationFrame(tick);
    draw(performance.now());
    if(!enabled)reset(problem);
  }
  el("simulate").onclick=()=>mode(!sim);
  el("exitDemo").onclick=()=>mode(false);
  demo.onsubmit=e=>e.preventDefault();
  function reset(reason) {
    filtered=cache=null;
    layer.replaceChildren();
    status.textContent=reason?"AR停止 · "+reason:"推定AR · センサー待機中";
    el("nearby").textContent="周辺 —";
    debug={...debug,reason,shown:0,targets:[]};
  }
  function draw(time) {
    const now=Date.now();
    frames++;
    if(time-since>=1000){fps=Math.round(frames*1000/(time-since));frames=0;since=time;}
    const dt=time-last;
    last=time;
    const video=el("camera");
    let raw,signs=rows;
    const w=layer.clientWidth,h=layer.clientHeight;
    let vw=video.videoWidth,vh=video.videoHeight;
    debug={mode:sim?"simulation":"live",fps,settings:{...options}};
    if(sim) {
      if(!demo.checkValidity())return reset("模擬入力を確認");
      const v=values(demo,simulated);
      raw={...v,timestamp:now-v.age*1000,poseTime:now-v.poseAge*1000};
      signs=[{id:"demo",type:demo.elements.type.value,name:types[demo.elements.type.value],latitude:v.lat,longitude:v.lon,
        altitude:null,heightAboveGround:v.height,positionAccuracy:1,isTest:true}];
      [vw,vh]=w>h?[4,3]:[3,4];
      el("simHeading").textContent="模擬 "+v.yaw+"° · GPS ±"+v.accuracy+" m";
    } else {
      if(!live?.running)return reset(problem);
      if(problem)return reset(problem);
      const {heading,pose,rotation,position,metadata}=live;
      const attitude=pose && livePose(pose,heading,rotation);
      raw={...position,...attitude,poseTime:pose?.receivedAt,compassAccuracy:heading?.accuracy};
      if(attitude)raw.yaw+=options.correction;
      debug.raw=raw;
      if(!live.cameraLive || !vw || !vh || metadata?.facingMode==="user")return reset("背面映像を確認");
      if(live.gpsProblem)return reset("GPS再取得中");
      if(!attitude || pose.receivedAt!==heading.receivedAt)return reset("方角・姿勢の同期待ち");
    }
    debug.raw=raw;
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
      layer.replaceChildren();
      status.textContent="方角の急変を再確認中";
      debug.reason=status.textContent;
      return;
    }
    if(cache?.jump)filtered=cache=null;
    filtered=smooth(filtered,raw,options.strength,dt);
    const p=filtered;
    const view=lens(w,h,vw,vh,options);
    if(!cache || sim || time-cache.time>250 || cache.timestamp!==p.timestamp) {
      const near=[];
      for(const sign of signs) {
        if(Math.abs(sign.latitude-p.latitude)>0.005)continue;
        const loc=locate(p,sign,options.cameraHeight);
        if(loc.distance<=options.radius)near.push({sign,...loc});
      }
      cache={time,timestamp:p.timestamp,near:near.sort((a,b)=>a.distance-b.distance)};
    }
    const targets=[],placed=[];
    let approx=false,caution=false,rough=false;
    for(const loc of cache.near.slice(0,80)) {
      const {sign,distance,bearing,enu}=loc;
      const relative=delta(bearing,p.yaw);
      const camera=cameraSpace(enu,p);
      const screen=project(camera,view);
      const quality=assess(p,sign,loc,options);
      const item={...loc,relative,camera,screen,...quality,display:"範囲外"};
      targets.push(item);
      if(distance<0.1){item.display="同位置・方角不明";rough=true;continue;}
      if(!screen && !options.rear){item.display="背後";continue;}
      if(placed.length>=4){item.display="件数制限";continue;}
      const marginY=sim && h>w ? Math.min(h*.32,h/2-35) : 42;
      const arrow=!screen?.inside || quality.coarse || screen.x<48 || screen.x>w-48 ||
        screen.y<46 || screen.y>h-marginY-54;
      let x=screen?.x,y=screen?.y;
      let angle=Math.atan2(camera[0]*view.fx,camera[1]*view.fy)*180/Math.PI;
      if(!screen) angle=relative<0?-135:135;
      else if(quality.coarse) angle=Math.round(relative/45)*45;
      if(arrow) {
        const dx=Math.sin(angle*Math.PI/180),dy=-Math.cos(angle*Math.PI/180);
        const scale=Math.min((w/2-49)/Math.max(.001,Math.abs(dx)),(h/2-(dy>0?marginY+32:42))/Math.max(.001,Math.abs(dy)));
        x=w/2+dx*scale;y=h/2+dy*scale;
      }
      if(![x,y].every(Number.isFinite)){item.display="計算不可";continue;}
      if(placed.some(a=>Math.abs(a.x-x)<104 && Math.abs(a.y-y)<105)){item.display="重なり";continue;}
      const size=Math.max(42,Math.min(82,88-distance*.55));
      const label=(sign.isTest?"TEST ":"")+(sign.verified?"":"未確認 ")+sign.name;
      const distanceText="約"+distance.toFixed(1)+" m";
      const detail="GPS ±"+p.accuracy.toFixed(1)+" m · 登録 "+(sign.positionAccuracy===null?"不明":"±"+sign.positionAccuracy+" m");
      placed.push({x,y,size,angle,arrow,type:sign.type,label,distanceText,detail,behind:!screen});
      approx ||= loc.height===null;
      caution ||= quality.caution;
      rough ||= quality.coarse;
      item.display=arrow?"矢印":"推定AR";
    }
    el("nearby").textContent="周辺 "+cache.near.length+" 件";
    const notes=["近似投影",sim?"模擬":live.heading.basis==="unknown"?"北基準不明":options.correction?"磁北＋補正":"磁北・未補正"];
    if(approx)notes.push("高さは平地仮定");
    if(rough || p.accuracy>options.coarse)notes.push("方向のみ・近接時は不確か");
    else if(caution || p.accuracy>options.warn)notes.push("精度注意");
    if(!sim && !live.metadata?.facingMode)notes.push("レンズ未確認");
    if(!cache.near.length)notes.push("範囲内の登録 0 件");
    status.textContent=notes.join(" · ");
    debug={...debug,filtered:p,view,targets,nearby:cache.near.length,shown:placed.length,reason:placed.length?null:"表示可能な候補なし"};
    while(layer.children.length>placed.length)layer.lastChild.remove();
    placed.forEach((a,i)=>{
      let node=layer.children[i];
      if(!node){node=document.createElement("div");layer.append(node);}
      const key=[a.type,a.arrow,a.label,a.distanceText,a.detail,a.behind].join("|");
      if(node.dataset.key!==key) {
        node.dataset.key=key;
        node.innerHTML=(a.arrow?"<i>↑</i>":signArt(a.type))+"<b></b><small></small>";
        node.querySelector("b").textContent=(a.behind?"背後 ":"")+a.distanceText;
        node.querySelector("small").textContent=a.label+(a.arrow?"":" · "+a.detail);
      }
      node.style.left=a.x+"px";node.style.top=a.y+"px";
      node.style.setProperty("--size",a.size+"px");
      if(a.arrow)node.firstChild.style.transform="rotate("+a.angle+"deg)";
    });
  }
  let frame=null;
  function tick(time) {
    frame=null;
    draw(time);
    if(sim || live?.running) frame=requestAnimationFrame(tick);
  }
  function update(data) {
    live=data;
    if(!sim && !data.running) {previousFix=null;reset(problem);return;}
    if(frame===null)frame=requestAnimationFrame(tick);
  }
  return {update,get sim(){return sim;},get debug(){return debug;},exit(){if(sim)mode(false);}};
}
