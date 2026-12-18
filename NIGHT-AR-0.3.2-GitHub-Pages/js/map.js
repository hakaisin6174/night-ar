import {signArt} from "./signs.js";
import {directionName} from "./compass.js";

const el=id=>document.getElementById(id);
const provider={url:"https://tile.openstreetmap.org/{z}/{x}/{y}.png",credit:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'};
export function createMap({rows,details,edit,gps,radius,heading}){
  let map,tiles,group,pin,position,accuracy,range,pending,follow=false,selected=null;
  const markers=new Map();
  const aim=el("aim"),slider=aim.querySelector("input");
  function icon(s,draft=false){
    const arrow=s.facingDirection==null?"":'<g transform="rotate('+Number(s.facingDirection)+' 50 50)"><path d="M50 -40L30 -7L50 -15L70 -7Z" fill="#76ffff" stroke="#012633" stroke-width="4"/></g>';
    return L.divIcon({className:draft?"symbol draft":"symbol",iconSize:[34,34],
      html:signArt(s.type).replace("</svg>",arrow+"</svg>")});
  }
  function refresh(){
    if(!map || el("mapPage").hidden)return;
    const bounds=map.getBounds().pad(.08),keep=new Set();
    for(const s of rows()){
      if(!bounds.contains([s.latitude,s.longitude]) || pending?.id===s.id)continue;
      keep.add(s.id);
      if(markers.get(s.id)?.sign===s)continue;
      markers.get(s.id)?.remove();
      const m=L.marker([s.latitude,s.longitude],{icon:icon(s)}).addTo(map);
      m.sign=s;
      m.on("click",()=>{if(!pending)details(s);});
      markers.set(s.id,m);
    }
    for(const [id,m] of markers)if(!keep.has(id)){m.remove();markers.delete(id);}
  }
  function setFollow(on){
    follow=on;
    el("follow").setAttribute("aria-pressed",String(on));
    el("follow").textContent="追従 "+(on?"ON":"OFF");
  }
  let lastFix,lastDirection;
  function update(){
    if(!map || el("mapPage").hidden)return;
    const p=gps(),yaw=heading();
    if(!p){
      if(group.hasLayer(position))group.clearLayers();
      lastFix=null;
      if(el("fix").dataset.mode!=="empty")el("fix").textContent="現在地なし・GPS未取得または更新停止";
      el("fix").dataset.mode="empty";
      return;
    }
    const coords=[p.latitude,p.longitude];
    if(lastFix!==p || range.getRadius()!==radius()){
      position.setLatLng(coords).addTo(group);
      range.setLatLng(coords).setRadius(radius()).addTo(group);
      if(Number.isFinite(p.accuracy))accuracy.setLatLng(coords).setRadius(p.accuracy).addTo(group);
      else accuracy.removeFrom(group);
      if(follow)map.panTo(coords,{animate:false});
      lastFix=p;
    }
    const angle=Number.isFinite(yaw)?Math.round(yaw):null;
    if(angle!==lastDirection){
      position.setIcon(L.divIcon({className:"blueDot",iconSize:[18,18],html:angle===null?"":'<svg viewBox="0 0 20 20"><path transform="rotate('+angle+' 10 10)" d="M10 -22L2 -6L10 -9L18 -6Z" fill="#47abff" stroke="white"/></svg>'}));
      lastDirection=angle;
    }
    el("fix").dataset.mode="active";
    el("fix").textContent="青 GPS ±"+(p.accuracy??"不明")+" m　破線 AR "+radius()+" m"+(angle===null?"　方角なし":"　推定方位");
  }
  function select(latlng){
    const {lat,lng}=latlng.wrap();
    if(Math.abs(lat)>85.05112878)return;
    selected={latitude:lat,longitude:lng};
    el("point").textContent=lat.toFixed(6)+", "+lng.toFixed(6);
    if(!pending)return;
    setFollow(false);
    Object.assign(pending,selected);
    if(!pin){
      pin=L.marker(latlng,{icon:icon(pending,true),draggable:true,zIndexOffset:1000}).addTo(map);
      pin.on("dragend",()=>select(pin.getLatLng()));
    }else pin.setLatLng(latlng);
    aim.hidden=el("next").hidden=false;
    slider.value=pending.facingDirection??0;
    aim.querySelector("output").textContent=pending.facingDirection==null?"未設定":pending.facingDirection+"° "+directionName(pending.facingDirection);
  }
  function cancel(){
    pending=selected=null;
    pin?.remove();pin=null;
    aim.hidden=el("next").hidden=el("cancel").hidden=true;
    el("add").disabled=false;
    el("point").textContent="地図をタップして座標を確認";
    refresh();
  }
  function begin(s){
    cancel();setFollow(false);
    pending=s?{...s}:{type:"stop",facingDirection:null};
    el("cancel").hidden=false;
    el("add").disabled=true;
    el("point").textContent="追加中 · 設置場所をタップ";
    if(s)select(L.latLng(s.latitude,s.longitude));
    refresh();
  }
  function open(s,move){
    if(!map){
      map=L.map("map",{maxZoom:19,minZoom:2,zoomAnimation:false}).setView([35.681,139.767],15);
      map.attributionControl.setPrefix(false);
      L.control.scale({imperial:false}).addTo(map);
      tiles=L.tileLayer(provider.url,{attribution:provider.credit,maxZoom:19,updateWhenIdle:true,keepBuffer:0});
      tiles.on("tileerror",()=>{if(map.hasLayer(tiles))el("tileError").hidden=false;});
      group=L.layerGroup().addTo(map);
      position=L.marker([0,0],{interactive:false,icon:L.divIcon({className:"blueDot"})});
      accuracy=L.circle([0,0],{color:"#248aff",interactive:false});
      range=L.circle([0,0],{color:"#00daca",dashArray:"6 5",fillOpacity:.08,interactive:false});
      map.on("moveend",refresh).on("click",e=>select(e.latlng));
      map.on("dragstart zoomstart",()=>setFollow(false));
      map.on("keydown",()=>setFollow(false));
      map.on("zoomend",()=>setFollow(false));
      new ResizeObserver(()=>{if(!el("mapPage").hidden)map.invalidateSize({pan:false});}).observe(el("map"));
    }
    map.invalidateSize({animate:false});
    if(s)setFollow(false);
    if(s)map.setView([s.latitude,s.longitude],18,{animate:false});
    if(!map.hasLayer(tiles)){el("tileError").hidden=true;tiles.addTo(map);}
    if(move)begin(s);
    else if(s)select(L.latLng(s.latitude,s.longitude));
    update();refresh();
  }
  el("retry").onclick=()=>{el("tileError").hidden=true;tiles.redraw();};
  el("add").onclick=()=>begin();
  el("cancel").onclick=cancel;
  el("next").onclick=()=>edit({...pending},true);
  slider.oninput=()=>{pending.facingDirection=Number(slider.value);pin.setIcon(icon(pending,true));select(pin.getLatLng());};
  el("unset").onclick=()=>{pending.facingDirection=null;pin.setIcon(icon(pending,true));select(pin.getLatLng());};
  el("range").onclick=()=>el("configure").click();
  el("jump").onclick=()=>{
    const text=prompt("緯度, 経度",selected?selected.latitude+", "+selected.longitude:"");
    if(text===null)return;
    const coords=text.trim().split(/[,、\s]+/);
    if(coords.length!==2 || !coords.every(x=>x && Number.isFinite(+x)) || Math.abs(+coords[0])>85.05112878 || Math.abs(+coords[1])>180)return alert("地図の範囲内の緯度・経度を入力してください");
    setFollow(false);map.setView(coords.map(Number),18,{animate:false});select(L.latLng(coords.map(Number)));
  };
  el("here").onclick=()=>{
    const p=gps();
    if(!p)return alert("AR画面でセンサーを開始し、新しいGPS測位を待ってください");
    map.setView([p.latitude,p.longitude],18);
  };
  el("follow").onclick=()=>{
    if(follow)return setFollow(false);
    el("here").click();if(gps())setFollow(true);
  };
  return {open,refresh,update,cancel,close(){cancel();setFollow(false);tiles?.remove();}};
}
