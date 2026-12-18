export function audioAlert(factory=()=>new (window.AudioContext||window.webkitAudioContext)()){
  let context,failed=false,next=0;
  const voices=new Set();
  function stop(){
    for(const tone of voices){
      try{tone.stop();}catch{}
      tone.disconnect();
    }
    voices.clear();next=0;
  }
  async function unlock(){
    try{
      context??=factory();
      context.onstatechange=()=>{if(context.state!=="running")stop();};
      if(context.state!=="running")await context.resume();
      failed=context.state!=="running";
    }catch{failed=true;}
    return !failed;
  }
  function play(volume){
    if(context?.state!=="running"||failed)return false;
    try{
      for(const offset of [0,.3]){
        const tone=context.createOscillator(),gain=context.createGain();
        const start=context.currentTime+offset;
        tone.frequency.value=880;
        gain.gain.setValueAtTime(0,start);
        gain.gain.linearRampToValueAtTime(.16*volume/100,start+.012);
        gain.gain.linearRampToValueAtTime(0,start+.15);
        tone.connect(gain);gain.connect(context.destination);
        tone.onended=()=>{voices.delete(tone);tone.disconnect();gain.disconnect();};
        voices.add(tone);
        tone.start(start);tone.stop(start+.15);
      }
      return true;
    }catch{stop();failed=true;return false;}
  }
  function update(now,warning,s){
    if(!warning||!s.sound||!s.volume){if(next||voices.size)stop();return;}
    if(now>=next && play(s.volume))next=now+s.repeat*1000;
  }
  function info(){
    return {context:context?.state??"未初期化",playing:voices.size>0,failed,
      available:!failed && context?.state==="running"};
  }
  return {unlock,play,stop,update,info};
}
