import {types,makeSign,signArt,validate,downloadSigns} from "./signs.js";
import {locate} from "./geometry.js";
import {directionName} from "./compass.js";
import {createMap} from "./map.js";
const el=id=>document.getElementById(id);
const distance=(p,s)=>p?Math.round(locate(p,s).distance)+" m":"距離不明";
export function query(rows,p,f){
  const list=rows.filter(s=>s.name.toLowerCase().includes(f.search.trim().toLowerCase()) &&
    (!f.kind || s.type===f.kind) && (!f.testing || String(s.isTest)===f.testing) &&
    (!f.verified || String(s.verified)===f.verified));
  const keys=new Map(list.map(s=>[s,f.order==="distance" && p?locate(p,s).distance:-(Date.parse(s[f.order])||0)]));
  return list.sort((a,b)=>keys.get(a)-keys.get(b));
}
export function manage(api,form,read){
  const {rows,gps,persist}=api;
  const map=createMap({...api,details,edit});
  let page="ar",accepted=false,limit=50,draft,fromMap=false,lastGPS;
  const registry=el("registry"),inputs=form.elements;
  const notice=text=>{el("saveNotice").textContent=text;if(!registry.open)alert(text);};
  function navigate(next,s,move=false){
    if(next==="map" && !accepted){
      accepted=confirm("地図表示時にOpenStreetMapへ通信し、閲覧地域が伝わります。地図を開きますか？");
      if(!accepted)return;
    }
    if(next==="map" && !window.L)return alert("Leafletを読み込めません。ページを再読み込みしてください");
    if(page==="map")map.close();
    page=next;
    window.scrollTo(0,0);
    el("info").close();
    el("debug-panel").hidden=true;
    el("debug-toggle").setAttribute("aria-expanded","false");
    document.body.classList.toggle("managing",page!=="ar");
    for(const b of el("tabs").children)b.setAttribute("aria-current",b.dataset.page===page?"page":"false");
    el("mapPage").hidden=page!=="map";
    el("listPage").hidden=page!=="list";
    if(page==="map")map.open(s,move);
    if(page==="list")list();
    window.dispatchEvent(new Event("hudchange"));
  }
  for(const b of el("tabs").children)b.onclick=()=>{if(b.dataset.page!==page)navigate(b.dataset.page);};
  function actions(node,s,full){
    const title=document.createElement("strong");
    title.textContent=s.name+" · "+distance(gps(),s);
    const meta=document.createElement("p");
    meta.textContent=(s.isTest?"TEST · ":"")+(s.verified?"現地確認済み":"未確認")+" · "+types[s.type];
    node.innerHTML=signArt(s.type);
    node.append(title,meta);
    if(full){
      const lines=document.createElement("p");
      lines.textContent=[s.latitude+", "+s.longitude,"地上高 "+(s.heightAboveGround??"不明")+" m",
        "中心高度 "+(s.altitude??"不明")+" m","正面 "+(s.facingDirection==null?"不明":s.facingDirection+"° "+directionName(s.facingDirection)),
        "座標精度 "+(s.positionAccuracy??"不明")+" m","登録 "+(s.createdAt??"不明"),"更新 "+s.updatedAt,"出典 "+s.source,s.description].join("\n");
      node.append(lines);
    }
    const buttons=full?{"位置変更":()=>navigate("map",s,true)}:{"詳細":()=>details(s),"地図":()=>navigate("map",s)};
    buttons["編集"]=()=>{el("info").close();edit(s);};
    buttons["削除"]=()=>{
      if(confirm(s.name+" を削除しますか？") && persist(rows().filter(x=>x.id!==s.id)))el("info").close();
    };
    for(const [label,fn] of Object.entries(buttons)){
      const b=document.createElement("button");b.textContent=label;b.onclick=fn;node.append(b);
    }
  }
  function details(s){actions(el("card"),s,true);el("info").showModal();}
  function list(){
    const p=lastGPS=gps();
    el("order").lastElementChild.disabled=!p;
    if(!p && el("order").value==="distance")el("order").value="updatedAt";
    const filtered=query(rows(),p,Object.fromEntries(["search","kind","testing","verified","order"].map(k=>[k,el(k).value])));
    el("count").textContent=filtered.length+" / "+rows().length+" 件";
    el("results").replaceChildren(...filtered.slice(0,limit).map(s=>{
      const item=document.createElement("article");actions(item,s,false);return item;
    }));
    el("more").hidden=filtered.length<=limit;
  }
  el("kind").innerHTML='<option value="">全種類</option>'+inputs.type.innerHTML;
  el("filters").oninput=()=>{limit=50;list();};
  el("more").onclick=()=>{limit+=50;list();};
  setInterval(()=>{
    if(page==="map")map.update();
    if(page==="list" && lastGPS!==gps())list();
  },500);
  registry.addEventListener("close",()=>{if(fromMap)map.cancel();fromMap=false;});
  function refresh(){
    if(page==="map")map.refresh();
    if(page==="list")list();
    el("saved").textContent=rows().slice(-3).map(s=>s.name).join(" / ");
    el("saveNotice").textContent=api.error() || "端末内 "+rows().length+" 件";
  }
  const angle=inputs.facingDirection;
  function sync(){
    el("bearing").value=angle.value||0;
    el("directionLabel").textContent=angle.value===""?"未設定":directionName(+angle.value);
  }
  angle.oninput=sync;
  el("bearing").oninput=e=>{angle.value=e.target.value;sync();};
  function edit(s={},onMap=false){
    draft=s;fromMap=onMap;
    form.reset();
    for(const k of ["type","latitude","longitude","heightAboveGround","altitude","positionAccuracy","facingDirection","source","description","verified","isTest"]){
      if(!Object.hasOwn(s,k))continue;
      const field=inputs[k];
      if(field.type==="checkbox")field.checked=s[k];else field.value=s[k]??"";
    }
    inputs.titleText.value=s.name??types[inputs.type.value];
    if(!s.id && onMap)inputs.source.value="地図上で選択・未測量";
    sync();refresh();registry.showModal();registry.scrollTop=0;
  }
  inputs.type.onchange=()=>{if(!inputs.titleText.value || Object.values(types).includes(inputs.titleText.value))inputs.titleText.value=types[inputs.type.value];};
  el("register").onclick=el("manual").onclick=()=>edit();
  form.onsubmit=e=>{
    e.preventDefault();
    if(api.error())return notice(api.error());
    const sign=makeSign({...draft,...read(),name:inputs.titleText.value,source:inputs.source.value,
      verified:inputs.verified.checked,isTest:inputs.isTest.checked,updatedAt:new Date().toISOString()});
    if(draft.id){
      sign.createdAt=draft.createdAt??null;
      sign.schemaVersion=2;
    }
    if(persist(draft.id?rows().map(s=>s.id===draft.id?sign:s):[...rows(),sign])){
      registry.close();
      if(fromMap)map.cancel();
      if(page==="map")map.open(sign);
    }
  };
  el("exportSigns").onclick=el("out").onclick=()=>downloadSigns(rows());
  el("in").onclick=()=>el("importSigns").click();
  el("clear").onclick=()=>{if(confirm("端末内の全標識を削除します。復元できません。実行しますか？"))persist([]);};
  el("importSigns").onchange=async e=>{
    const file=e.target.files[0];if(!file)return;
    e.target.value="";
    try{
      const incoming=validate(JSON.parse(await file.text()));
      if(confirm("現在の全標識をJSONの "+incoming.length+" 件で置き換えますか？") && persist(incoming)){
        registry.close();map.cancel();
      }
    }catch{notice("読込失敗。JSON形式・項目・重複IDを確認してください");}
  };
  return {refresh,get busy(){return page!=="ar";}};
}
