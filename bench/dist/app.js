"use strict";
const el=id=>document.getElementById(id);
const number=(n,d=1)=>Number.isFinite(n)?n.toFixed(d):"—";
const unit=(n,u,d=1)=>Number.isFinite(n)?number(n,d)+u:"—";
const put=(id,value)=>{const node=el(id);if(node.textContent!==String(value))node.textContent=value;};
let current=null, feedback="", feedbackUntil=0, tableSignature="";
function feedbackMessage(s){feedback=s;feedbackUntil=Date.now()+4400;put("notice",s);}
async function action(payload){
  try{
    const response=await fetch("/api/action",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
    const data=await response.json();if(!response.ok)throw Error(data.error||"操作失败");
    feedbackUntil=0;return true;
  }catch(error){feedbackMessage(error.message);return false;}
}
el("zero-imu").onclick=()=>action({action:"calibrate"});
el("zero-range").onclick=()=>action({action:"zero_range"});
el("kind").onchange=()=>{const angle=el("kind").value==="angle";put("ref-label",angle?"参考值（°）":"参考值（mm）");el("reference").value=angle?"15":"100";};
el("sample").onclick=()=>{if(el("reference").value.trim()===""){feedbackMessage("请填写参考值");return;}action({action:"sample",kind:el("kind").value,reference:Number(el("reference").value)});};

function canvasContext(id){
  const canvas=el(id),w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  const c=canvas.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);return {c,w,h};
}
function rotate(q,v){
  const [w,x,y,z]=q,[a,b,c]=v,tx=2*(y*c-z*b),ty=2*(z*a-x*c),tz=2*(x*b-y*a);
  return [a+w*tx+y*tz-z*ty,b+w*ty+z*tx-x*tz,c+w*tz+x*ty-y*tx];
}
function attitude(q){
  const {c,w,h}=canvasContext("pose"),scale=Math.min(w*.22,h*.345);
  const project=([x,y,z])=>[w*.5+scale*(.82*x-.57*y),h*.54+scale*(.28*x+.40*y-.87*z)];
  function path(points,color,width=1,fill=null,closed=false){
    c.beginPath();points.map(project).forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));
    if(closed)c.closePath();if(fill){c.fillStyle=fill;c.fill();}
    c.strokeStyle=color;c.lineWidth=width;c.stroke();
  }
  c.save();c.globalAlpha=.5;
  for(let k=-5;k<=5;k++){const p=k*.46;path([[-2.3,p,-.66],[2.3,p,-.66]],"#416271");path([[p,-2.3,-.66],[p,2.3,-.66]],"#416271");}
  c.restore();
  if(!q){c.fillStyle="#c7d8dd";c.font="14px sans-serif";c.textAlign="center";c.fillText("等待有效姿态",w/2,h/2);c.textAlign="left";return;}
  const top=[[0,1.18,.16],[-1.03,-.60,.16],[1.03,-.60,.16]];
  const bottom=top.map(([x,y])=>[x,y,-.10]);
  const faces=[{p:bottom,fill:"#397a80"},{p:top,fill:"#87c6ba"}];
  for(let i=0;i<3;i++)faces.push({p:[bottom[i],bottom[(i+1)%3],top[(i+1)%3],top[i]],fill:"#488e90"});
  const depth=([x,y,z])=>.5*x+.714*y+.489*z;
  faces.map(f=>({...f,p:f.p.map(v=>rotate(q,v))})).sort((a,b)=>a.p.reduce((s,v)=>s+depth(v),0)/a.p.length-b.p.reduce((s,v)=>s+depth(v),0)/b.p.length)
    .forEach(f=>path(f.p,"#b8f0dc",1.5,f.fill,true));
  const axes=[[[1.45,0,0],"X","#ffae99"],[[0,1.55,0],"Y","#9af3ba"],[[0,0,1.12],"Z","#a8ceff"]];
  c.font="bold 12px monospace";for(const [v,name,col] of axes){const p=rotate(q,v);path([[0,0,0],p],col,2.3);const [x,y]=project(p);c.fillStyle=col;c.fillText(name,x+3,y-3);}
}
function chart(id,rows,series){
  const {c,w,h}=canvasContext(id),l=38,r=w-9,t=10,b=h-17;
  const values=rows.flatMap(row=>series.map(s=>row[s[0]])).filter(Number.isFinite);
  let min=0,max=1;
  if(values.length){
    min=Math.min(...values);max=Math.max(...values);
    const pad=Math.max(id==="angle-chart"?1:3,(max-min)*.15);min=Math.max(0,min-pad);max+=pad;
  }
  const xx=s=>l+(r-l)*(s+12)/12, yy=n=>b-(b-t)*(n-min)/(max-min);
  c.font="11px Menlo,monospace";c.fillStyle="#526b76";c.textAlign="right";
  for(let i=0;i<=2;i++){const k=min+(max-min)*i/2,y=yy(k);c.strokeStyle="#d9e5e7";c.beginPath();c.moveTo(l,y);c.lineTo(r,y);c.stroke();if(values.length)c.fillText(k.toFixed(id==="angle-chart"&&max-min<5?1:0),l-4,y+3);}
  c.textAlign="left";c.fillText("−12s",l,b+14);c.textAlign="right";c.fillText("现在",r,b+14);
  for(const [index,color,dash] of series){
    c.beginPath();c.strokeStyle=color;c.lineWidth=2;c.setLineDash(dash||[]);let prev=null;
    for(const row of rows){if(!Number.isFinite(row[index])){prev=null;continue;}
      const x=xx(row[0]),y=yy(row[index]);if(prev===null||row[0]-prev>.35)c.moveTo(x,y);else c.lineTo(x,y);prev=row[0];}
    c.stroke();c.setLineDash([]);
  }
  c.textAlign="left";
}
function results(rows){
  const signature=JSON.stringify(rows);if(signature===tableSignature)return;tableSignature=signature;
  if(!rows.length){el("result-box").innerHTML='<p class="empty">尚未采集对照点</p>';return;}
  const table=document.createElement("table"),header=table.createTHead().insertRow();
  for(const k of ["项目","参考","中位数","误差","样本 / SD"]){const th=document.createElement("th");th.textContent=k;header.append(th);}
  const body=table.createTBody();
  for(const row of [...rows].reverse()){const angle=row.kind==="angle",u=angle?"°":" mm",tr=body.insertRow();
    for(const text of [angle?"倾角":"距离",unit(row.reference,u),unit(row.median,u),(row.error>0?"+":"")+unit(row.error,u),row.n+" / "+number(row.sd)])tr.insertCell().textContent=text;}
  el("result-box").replaceChildren(table);
}
const vector=(v,n)=>v?v.map(x=>number(x,n)).join(" / "):"—";
function render(s){
  current=s;const d=s.data||{},p=d.pose,cal=s.cal||{};
  el("online").classList.toggle("waiting",!s.fresh);put("online",s.fresh?s.mode+" 实时连接":s.online?"数据延迟":"等待设备");
  put("hz",s.fresh?number(s.hz,1):"—");put("age",s.ageMs??"—");put("seq",d.seq??"—");put("loss",s.boot?s.missing+" / "+(d.errors??"—"):"—");
  put("orientation",s.zero?"相对回零姿态":"相对重力参考");put("pose-state",cal.active?"静置校准中":p?"姿态更新中":"数据无效");attitude(p?.q);
  ["roll","pitch","yaw"].forEach((k,i)=>put(k,unit(p?.euler[i],"°")));
  put("mm",number(d.mm,0));put("range-ok",d.mm!=null?"回波有效":"无有效距离");el("range-ok").classList.toggle("good",d.mm!=null);
  put("range-zero",unit(s.base," mm"));put("travel",unit(s.base!=null&&d.mm!=null?s.base-d.mm:null," mm"));
  chart("range-chart",s.trace,[[1,"#087f74"]]);chart("angle-chart",s.trace,[[2,"#007e76"],[3,"#ad681d",[4,3]]]);
  put("tilt",unit(p?.tilt,"°"));put("acc-tilt",unit(p?.accelTilt,"°"));put("residual",unit(p?.residual,"°"));
  const staticOK=p&&Math.abs(p.anorm-1)<.12&&p.gyroSpeed<3;put("still",p?(staticOK?"静稳":"移动中"):"等待");el("still").classList.toggle("good",!!staticOK);
  put("zero-imu",cal.active?"校准中 "+Math.round(cal.progress*100)+"%":"静置 3 秒回零");
  el("zero-imu").disabled=!p||cal.active||s.busy;el("zero-range").disabled=d.mm==null||s.busy;el("sample").disabled=!s.fresh||s.busy||cal.active;
  put("sample",s.busy?"采样中…":"采集对照点");
  put("notice",Date.now()<feedbackUntil?feedback:!s.online?s.detail||"等待设备连接":cal.active?cal.message:(s.note||"实时采集中，放稳模块后可建立姿态零点。"));
  put("acc",vector(p?.accel,3));put("gyro",vector(p?.gyro,2));put("mag",vector(d.mag,1));
  put("peer",s.peer||"等待设备");put("diag",(s.boot||"—")+" / "+s.duplicates+" / "+s.malformed);
  put("rdiag",(d.status??"—")+" / "+unit(d.rangeAge," ms"));results(s.results);
}
async function poll(){
  try{
    const response=await fetch("/api/state",{cache:"no-store",signal:AbortSignal.timeout(1700)});if(!response.ok)throw Error();
    render(await response.json());
  }catch(_){
    render({mode:current?.mode||"USB",online:false,fresh:false,boot:null,data:{},trace:[],results:current?.results||[],cal:{},detail:"无法连接本地采集服务",duplicates:0,malformed:0});
  }finally{setTimeout(poll,100);}
}
poll();
