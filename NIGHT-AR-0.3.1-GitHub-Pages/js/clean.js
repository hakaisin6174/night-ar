const el=id=>document.getElementById(id);
const flags={icons:"標識アイコン",names:"標識名",distance:"推定距離",arrows:"画面外矢印",auto:"操作を自動非表示",startup:"起動時シンプルAR"};
const numbers={seconds:["非表示まで 秒",1,60],scale:["サイズ %",50,180],opacity:["不透明度 %",10,100]};
export const defaults={icons:true,names:false,distance:true,arrows:false,auto:true,startup:false,seconds:3,scale:100,opacity:100};
export function cleanMode(settings,options){
  const back=el("back");
  let timer,hold,active=false;
  const box=document.createElement("fieldset");
  box.innerHTML="<legend>シンプルAR</legend>"+
    Object.entries(flags).map(([key,label])=>'<label>'+label+'<input type="checkbox" name="'+key+'"></label>').join("")+
    Object.entries(numbers).map(([key,[label,min,max]])=>'<label>'+label+'<input required type="number" min="'+min+'" max="'+max+'" name="'+key+'"></label>').join("")+
    "<p>タップで操作を表示、長押しで通常へ。起動時は通常へ戻ってセンサーを開始できます。</p>";
  settings.lastElementChild.before(box);
  for(const k in flags)settings.elements[k].checked=options[k]===true;
  for(const k in numbers)settings.elements[k].value=options[k];
  function reveal(){
    clearTimeout(timer);
    back.hidden=!active;
    if(active && options.auto)timer=setTimeout(()=>back.hidden=true,options.seconds*1000);
  }
  function change(on){
    active=on;
    clearTimeout(hold);
    document.body.classList.toggle("clean",active);
    el("debug-panel").hidden=true;
    el("debug-toggle").setAttribute("aria-expanded","false");
    window.scrollTo(0,0);
    reveal();
    window.dispatchEvent(new Event("hudchange"));
  }
  el("clean").onclick=()=>change(true);
  back.onclick=()=>change(false);
  window.addEventListener("pointerdown",e=>{
    if(!active || !e.isPrimary)return;
    reveal();
    if(e.target!==back)hold=setTimeout(()=>change(false),750);
  });
  for(const type of ["pointerup","pointercancel"])window.addEventListener(type,()=>clearTimeout(hold));
  window.addEventListener("keydown",e=>{if(active && e.key==="Escape")change(false);});
  if(options.startup===true)queueMicrotask(()=>change(true));
  return {get active(){return active;},read(){
    const next={};
    for(const k in flags)next[k]=settings.elements[k].checked;
    for(const k in numbers)next[k]=settings.elements[k].valueAsNumber;
    return next;
  }};
}
