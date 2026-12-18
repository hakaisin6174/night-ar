import {meter,defaults,validate} from "./speed.js";
import {audioAlert} from "./audio-alert.js";

const el=id=>document.getElementById(id);
const flags={enabled:"速度警告",sound:"警告音",visual:"赤色で強調",estimate:"座標推定でも警告"};
const numbers={limit:["警告速度 km/h",10,120],gap:["解除幅 km/h",0,120],volume:["音量 %",0,100],repeat:["再通知 秒",1,60]};

export function speedPanel(form,saved){
  const sensor=meter(),audio=audioAlert(),test=audioAlert();
  let settings=defaults,mode="idle",started=0,lastDemo=0,ramp=0,generation=0;
  try{if(saved!==undefined)settings=validate(saved);}
  catch{el("configNotice").textContent="速度設定が不正なため初期値に戻しました";}
  const box=document.createElement("fieldset");
  box.innerHTML="<legend>速度通知 · 停止中に設定</legend>"+
    Object.entries(flags).map(([k,label])=>'<label>'+label+'<input type="checkbox" name="v'+k+'"></label>').join("")+
    Object.entries(numbers).map(([k,[label,min,max]])=>'<label>'+label+'<input type="number" required step="1" min="'+min+'" max="'+max+'" name="v'+k+'"></label>').join("")+
    '<label>シンプルAR<select name="vclean"><option value="warning">超過時のみ</option><option value="always">常時表示</option><option value="hidden">数値を隠す</option></select></label>'+
    '<button type="button" id="testTone">警告音を試す</button><p id="toneResult" role="status"></p><p>設定値は法定・指定速度と無関係です。車載速度計・現地の標識を優先。推定速度には誤差と遅れがあります。</p>';
  form.lastElementChild.before(box);
  const field=k=>form.elements.namedItem("v"+k);
  function populate(){
    for(const k in flags)field(k).checked=settings[k];
    for(const k in numbers)field(k).value=settings[k];
    field("clean").value=settings.clean;
  }
  populate();
  function readSettings(){
    const s={clean:field("clean").value};
    for(const k in flags)s[k]=field(k).checked;
    for(const k in numbers)s[k]=field(k).valueAsNumber;
    validate(s);
    if(s.enabled&&!settings.enabled&&!confirm("設定速度は道路の制限速度と無関係です。車載速度計と現地標識を優先し、運転中は操作・注視しないでください。速度警告を有効にしますか？"))throw Error("速度警告の有効化を取り消しました");
    return s;
  }
  el("testTone").onclick=async()=>{
    const volume=field("volume").valueAsNumber;
    if(!field("volume").checkValidity()||volume===0){el("toneResult").textContent="音量を1〜100%に設定してください";return;}
    const token=++generation;
    test.stop();
    el("toneResult").textContent="音声を準備中";
    const ok=await test.unlock();
    if(token!==generation || document.hidden)return;
    el("toneResult").textContent=ok&&test.play(volume)?"テスト再生 · 音量を確認してください":"警告音を利用できません";
  };
  el("settings").addEventListener("close",()=>{generation++;test.stop();populate();el("toneResult").textContent="";});

  const controls=document.createElement("div");
  controls.id="velocityDemo";
  controls.innerHTML='<label>模擬速度 km/h<input id="demoSpeed" type="number" min="0" max="250" step="any" value="0"></label>'+
    '<input id="speedSlider" aria-label="速度調整" type="range" min="0" max="250" step=".1" value="0">'+
    '<select id="speedCase" aria-label="模擬測位"><option value="ok">正常</option><option value="missing">速度なし</option><option value="bad">異常値</option><option value="freeze">速度更新停止</option></select>'+
    '<button id="faster">加速</button><button id="steady">一定</button><button id="slower">減速</button>';
  el("demoForm").before(controls);
  const input=el("demoSpeed"),slider=el("speedSlider"),scenario=el("speedCase");
  input.oninput=()=>{slider.value=input.value;ramp=0;lastDemo=0;tick();};
  slider.oninput=()=>{input.value=slider.value;input.oninput();};
  scenario.onchange=()=>{lastDemo=0;tick();};
  el("faster").onclick=()=>ramp=1;
  el("slower").onclick=()=>ramp=-1;
  el("steady").onclick=()=>ramp=0;
  function simulate(now){
    if(scenario.value==="freeze"||now-lastDemo<250)return;
    lastDemo=now;
    if(ramp)input.value=slider.value=Math.min(250,Math.max(0,input.valueAsNumber+ramp));
    const f=el("demoForm").elements;
    const speed=scenario.value==="missing"?null:scenario.value==="bad"||!input.checkValidity()?-1:input.valueAsNumber/3.6;
    sensor.sample({speed,timestamp:now-f.age.valueAsNumber*1000,latitude:f.latitude.valueAsNumber,
      longitude:f.longitude.valueAsNumber,accuracy:f.accuracy.valueAsNumber},now);
  }
  const hud=el("velocity");
  let debug={};
  function tick(){
    const now=Date.now();
    if(mode==="demo" && !document.hidden)simulate(now);
    const data=sensor.read(now,settings);
    const active=mode!=="idle"&&!document.hidden;
    const warning=active&&data.state==="WARNING";
    audio.update(performance.now(),warning,settings);
    const sound=audio.info();
    debug={...data,mode,audio:sound};
    const compact=document.body.classList.contains("clean");
    const unavailable=active&&data.state==="UNAVAILABLE";
    const muted=active&&settings.enabled&&settings.sound&&(!sound.available||!settings.volume);
    hud.hidden=compact&&settings.clean!=="always"&&!warning&&!unavailable&&!muted;
    if(hud.hidden)return;
    const show=!compact||settings.clean==="always"||(warning&&settings.clean==="warning");
    const source=data.valid?data.source:"測定不能";
    const state=warning?"速度超過":unavailable?data.valid?"判定不可":"測定不能":!settings.enabled?"警告OFF":active?"通常":"待機";
    const label=[mode==="demo"?"模擬":"",show?(data.displayKmh??"--")+" km/h":"",
      show&&data.valid?source:"",!compact&&active&&!data.valid&&!unavailable?"測定不能":"",state,!compact||warning?"設定 "+settings.limit+" km/h":"",
      muted?"警告音利用不可":"",warning&&data.source==="座標推定"&&!show?"推定":""].filter(Boolean).join(" · ");
    if(hud.textContent!==label)hud.textContent=label;
    hud.classList.toggle("over",warning&&settings.visual);
    hud.classList.toggle("lost",unavailable);
  }
  function setMode(value){
    generation++;test.stop();audio.stop();sensor.reset(value==="idle"?"測定停止":"測位待ち");
    mode=value;started=Date.now();lastDemo=0;ramp=0;
    if(mode!=="idle"&&settings.enabled&&settings.sound)audio.unlock().then(tick);
    tick();
  }
  window.addEventListener("hudchange",tick);
  setInterval(()=>{if(mode!=="idle")tick();},125);
  tick();
  return {readSettings,setMode,get debug(){return debug;},
    apply(s){
      settings=s;audio.stop();
      if(s.enabled&&s.sound)audio.unlock().then(tick);
      tick();
    },
    sample(p){if(mode==="live"){if(p.timestamp<started)sensor.reset("開始後の測位待ち");else sensor.sample(p,Date.now());tick();}},
    lost(reason){if(mode==="live"){sensor.reset(reason);tick();}}
  };
}
