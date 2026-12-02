import {clamp,smooth} from './anatomy.js';
import {createRenderer,loadScene} from './render.js';
import {makeGel} from './gel.js';
import {topInput,visualTargets} from './top-input.js';
import {setupInput} from './connect.js';

const id = name => document.getElementById(name);
const portrait=id('portrait'), photo=id('photo'), dialog=id('connections');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const bench=location.pathname.startsWith('/play/') && new URLSearchParams(location.search).get('input')==='bench';
const names={face:'Momo 的头',back:'Momo 的背',ball:'水晶捏捏球'};
const idle={face:'安静地看着你',back:'趴在你身边',ball:'自然回弹'};
let view='face', renderer, gel, ready=false, revision=0, frame={}, latestStatus={}, lastPoint=null;
let held=false, releaseAt=-Infinity, earAt=-Infinity;
let targets=visualTargets(0,0,0), recent=[], last=0, lastRender=0, dirty=true, nextBlink=3500, blinkAt=-Infinity;
const scenes=new Map();
const state={squeeze:0,tilt:0,pitch:0,earLag:0,earFlick:0,earSide:1,breath:0,sniff:0,lick:0,
  eyeL:0,eyeR:0,wag:0,alert:0,marks:[],contact:null};
const velocity={squeeze:0,tilt:0,pitch:0};
const put=(name,value)=>{const el=id(name);if(el.textContent!==value)el.textContent=value;};
function applyFrame(value,received=true) {
  frame=value;
  const {compression,roll,pitch}=topInput(value,id('laserMount').value==='lid');
  for(const [key,reading] of [['pressOut',compression],['rollOut',roll],['pitchOut',pitch]])
    put(key,reading===null?'—':String(Number(reading.toFixed(1))));
  if(compression===null || !value.zero) recent=[];
  else if(received) {recent.push(compression);if(recent.length>3)recent.shift();}
  const sorted=[...recent].sort((a,b)=>a-b);
  targets=visualTargets(sorted.length?sorted[Math.floor(sorted.length/2)]:0,roll??0,pitch??0);
  id('linkDot').classList.toggle('live',value.fresh===true);
}
id('laserMount').onchange=()=>{recent=[];applyFrame(frame);};
id('openConnection').onclick=()=>dialog.showModal();
id('closePanel').onclick=()=>dialog.close();
dialog.addEventListener('click',e=>{if(e.target===dialog){const b=dialog.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dialog.close();}});
const full=id('full');
if(document.fullscreenEnabled){
  full.hidden=false;
  full.onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{full.hidden=true;}};
  document.addEventListener('fullscreenchange',()=>{full.setAttribute('aria-label',document.fullscreenElement?'退出全屏':'进入全屏');});
}
function showStatus(s){
  const justZeroed=latestStatus.text==='请松手，保持静止 3 秒'&&s.text==='已回零';
  latestStatus=s;
  const name=s.mode==='ble'?'蓝牙':'USB';
  const shortStatus=s.busy?(s.text==='正在断开…'?'正在断开…':'正在连接…'):
    s.text==='已回零'?'已回零':s.text==='请松手，保持静止 3 秒'?'回零中':
    s.text==='等待新鲜数据'||s.text==='已连接，等候传感器数据'?'等待数据':'请回零';
  put('connectionNote',s.text);
  put('linkName',s.mode?name+' · '+shortStatus:'连接机器人');
  for(const key of ['ble','usb']){id(key).hidden=!!s.mode;id(key).disabled=!s.supported[key];}
  id('zero').hidden=id('disconnect').hidden=!s.mode||s.busy;
  id('zero').disabled=!s.canZero;
  if(justZeroed && dialog.open)dialog.close();
}
if(bench){
  id('deviceActions').hidden=true;id('benchActions').hidden=false;
  const poll=async()=>{
    try{
      const res=await fetch('/api/state',{cache:'no-store',signal:AbortSignal.timeout(650)});
      if(!res.ok)throw Error();
      const s=await res.json();applyFrame(s);
      put('linkName',s.fresh?(s.zero&&s.base!=null?'USB · 已回零':'USB · 请回零'):'USB · 等待数据');
      put('connectionNote',s.fresh?'USB 测试台正在接收实物数据。':'请连接 USB 板子。');
    }catch{applyFrame({fresh:false});put('linkName','USB · 等待测试台');}
    setTimeout(poll,45);
  };
  poll();
}else{
  const input=setupInput({onFrame:applyFrame,onStatus:showStatus});
  id('ble').onclick=()=>input.connect('ble');id('usb').onclick=()=>input.connect('usb');
  id('zero').onclick=()=>input.zero();id('disconnect').onclick=()=>input.disconnect();
}
async function choose(name){
  const request=++revision;view=name;ready=false;lastPoint=null;state.marks=[];state.contact=null;
  document.body.dataset.view=name;portrait.classList.remove('ready');
  id('ballCanvas').hidden=name!=='ball';id('dog').hidden=photo.hidden=name==='ball';
  id('stage').setAttribute('aria-label',names[name]);photo.alt=names[name];
  for(const key of Object.keys(names))id(key+'View').setAttribute('aria-pressed',String(name===key));
  put('mood',idle[name]);
  if(name==='ball'){gel ||= makeGel(id('ballCanvas'));gel.draw(state);}
  else{
    photo.src='./assets/'+name+'.webp';
    renderer ||= createRenderer(id('dog'));
    if(!scenes.has(name)) scenes.set(name,loadScene(name).catch(e=>{scenes.delete(name);throw e;}));
    try{const scene=await scenes.get(name);if(request!==revision)return;renderer.set(scene);}
    catch{if(request===revision)put('mood','图片读取失败，请重新选择场景');return;}
  }
  ready=true;dirty=true;portrait.classList.add('ready');
}
const hashView=()=>Object.hasOwn(names,location.hash.slice(1))?location.hash.slice(1):'ball';
for(const name of Object.keys(names))id(name+'View').onclick=()=>{if(location.hash!=='#'+name)location.hash=name;else choose(name);};
window.addEventListener('hashchange',()=>choose(hashView()));
function tick(now){
  const dt=last?clamp((now-last)/1000,.001,.04):.016;last=now;
  for(const key of ['squeeze','tilt','pitch']){
    velocity[key]+=((targets[key]-state[key])*175-velocity[key]*(reduced.matches?28:22))*dt;
    state[key]+=velocity[key]*dt;
  }
  state.earLag+=(clamp(velocity.tilt*.22,-.8,.8)-state.earLag)*(1-Math.exp(-dt*9));
  if(state.squeeze>.07 && view!=='ball'){
    const pt=view==='face'?{x:.505+.22*state.tilt,y:.145+.08*state.pitch}:{x:.48+.12*state.tilt,y:.55+.20*state.pitch};
    if(!lastPoint)lastPoint=pt;
    const dx=pt.x-lastPoint.x,dy=pt.y-lastPoint.y,d=Math.hypot(dx,dy);
    if(d>.008){state.marks.unshift({...pt,dx:dx/d,dy:dy/d,life:clamp(d*42)*state.squeeze});state.marks.length=Math.min(9,state.marks.length);lastPoint=pt;}
    state.contact={...pt,force:state.squeeze};
  }else{lastPoint=null;state.contact=null;}
  state.marks=state.marks.filter(m=>(m.life*=Math.exp(-dt*4.5))>.025);
  if(now>=nextBlink){blinkAt=now;nextBlink=now+3600+Math.random()*2600;}
  // A release after a deliberate press elicits one brief nose lick.
  if(!frame.fresh || !frame.zero || id('pressOut').textContent==='—' || view!=='face'){
    held=false; releaseAt=-Infinity;
  }else if(state.squeeze>.5) held=true;
  else if(held && state.squeeze<.12){held=false;releaseAt=now;}
  const released=now-releaseAt;
  state.lick=reduced.matches?0:smooth(60,170,released)*(1-smooth(275,460,released));
  state.sniff=state.lick;
  if(!reduced.matches && frame.fresh && Math.abs(velocity.tilt)>1.8 && now-earAt>600){
    earAt=now;state.earSide=Math.sign(velocity.tilt);
  }
  state.earFlick=Math.sin(Math.PI*clamp((now-earAt)/240));
  const blink=reduced.matches?0:Math.sin(Math.PI*clamp((now-blinkAt)/180));
  state.eyeL=state.eyeR=Math.max(blink,clamp(state.squeeze)*.86);
  state.breath=reduced.matches?0:.5+.5*Math.sin(now*.0018);
  state.wag=view==='back'&&!reduced.matches?Math.sin(now*.013)*.17*clamp(state.squeeze+Math.abs(velocity.tilt)*.14):0;
  if(ready){
    put('mood',state.squeeze>.12?(view==='ball'?'顶部压低，两侧鼓起':view==='face'?'低下头，眯起眼睛':'肩背轻轻沉下去'):
      Math.abs(state.tilt)>.24?(state.tilt<0?'向左倾':'向右倾'):idle[view]);
    const active=Math.abs(velocity.squeeze)+Math.abs(velocity.tilt)+Math.abs(velocity.pitch)>.025||state.marks.length||blink>.01||state.lick>.01||state.earFlick>.01;
    const interval=view!=='ball'&&renderer?.mode==='canvas2d'?(active?45:140):(active?16:55);
    if(dirty||now-lastRender>=interval){
      if(view==='ball')gel.draw(state);else renderer.draw({...state,squeeze:clamp(state.squeeze)});
      lastRender=now;dirty=false;
    }
  }
  requestAnimationFrame(tick);
}
new ResizeObserver(()=>{dirty=true;}).observe(portrait);
choose(hashView());requestAnimationFrame(tick);
