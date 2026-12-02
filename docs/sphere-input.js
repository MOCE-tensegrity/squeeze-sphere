// Both transports feed the same calibration and body-to-world quaternion filter.
export const SERVICE = '5c4e0001-5efb-4f3a-8ed9-6c7d0d0a0198';
export const MOTION = '5c4e0002-5efb-4f3a-8ed9-6c7d0d0a0198';
const radians = Math.PI / 180;
const norm = v => Math.hypot(...v);
const unit = v => v.map(x => x / norm(v));
const median = values => {
  const a = [...values].sort((x,y) => x-y);
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2;
};
const conjugate = ([w,x,y,z]) => [w,-x,-y,-z];
function multiply([w,x,y,z], [a,b,c,d]) {
  return [w*a-x*b-y*c-z*d, w*b+x*a+y*d-z*c, w*c-x*d+y*a+z*b, w*d+x*c-y*b+z*a];
}
function euler([w,x,y,z]) {
  return [Math.atan2(2*(w*x+y*z),1-2*(x*x+y*y))/radians,
    Math.asin(Math.max(-1,Math.min(1,2*(w*y-z*x))))/radians,
    Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z))/radians];
}
function tilt([x,y,z]) {
  const r=Math.atan2(y,z)/2, p=Math.atan2(-x,Math.hypot(y,z))/2;
  return [Math.cos(r)*Math.cos(p),Math.sin(r)*Math.cos(p),Math.cos(r)*Math.sin(p),-Math.sin(r)*Math.sin(p)];
}
export function decodeMotion(view) {
  if (view.byteLength!==20 || (view.getUint8(0)&0xf0)!==0x10) return null;
  const flags=view.getUint8(0), mm=view.getUint16(6,true);
  const axes = offset => [0,2,4].map(i=>view.getInt16(offset+i,true));
  return {seq:view.getUint8(1), ms:view.getUint32(2,true), mm:(flags&2)&&mm!==65535?mm:null,
    accel:flags&1?axes(8):null, gyro:flags&1?axes(14):null};
}
export function decodeSerial(line) {
  const f=line.trim().split(',');
  if(f.length!==26 || f[0]!=='FRAME' || !/^[\da-f]{8}$/i.test(f[1]) || !f.slice(2).every(x=>/^-?\d+$/.test(x))) return null;
  const v=f.slice(2).map(Number);
  if(!v.every(Number.isSafeInteger) || !v.slice(8,12).every(x=>x===0||x===1)) return null;
  const current = stamp=>stamp>0 && v[1]>=stamp && v[1]-stamp<=250000;
  const good=v[8] && v[9] && current(v[2]) && v.slice(12,18).every(x=>Math.abs(x)<32700);
  return {boot:f[1],seq:v[0]&255,ms:Math.floor(v[1]/1000)>>>0,mm:v[6]===0 && v[7]>=0 && current(v[5])?v[7]:null,
    accel:good?v.slice(12,15):null,gyro:good?v.slice(15,18):null};
}

export class SphereMotion {
  constructor() { this.last=null; this.neutral=null; this.cal=null; this.lastImuMs=null; this.poseValid=false; this.note='请松手回零'; }
  calibrate() { this.cal=[]; this.note='请松手，保持静止 3 秒'; }
  update(s) {
    const last=this.last, gap=last?(s.ms-last.ms)>>>0:0;
    if(last && last.boot===s.boot && gap===0 && last.seq===s.seq) return null;
    if(last && (last.boot!==s.boot || gap>500)) {
      this.neutral=null; this.poseValid=false; this.cal=null; this.note='数据中断，请重新回零';
    }else if(this.poseValid && this.lastImuMs!==null && ((s.ms-this.lastImuMs)>>>0)>500){
      this.poseValid=false; this.note='姿态数据中断，请松手回零';
    }
    this.last=s;
    const a=s.accel?.map(x=>x*.000244), g=s.gyro?.map(x=>x*.035);
    if(a && g) this.lastImuMs=s.ms;
    if(this.cal) {
      if(!a || !g || s.mm===null || (this.cal.length && ((s.seq-last.seq)&255)!==1)) {
        this.cal=null; this.note='采样不连续，请对准底板再回零';
      } else {
        this.cal.push({ms:s.ms,a,g,mm:s.mm});
        if(((s.ms-this.cal[0].ms)>>>0)>=3000) this.finishCalibration();
      }
    }
    let pose=null;
    if(a && g && this.poseValid) {
      const omega=g.map((x,i)=>(x-this.bias[i])*radians);
      if(Math.abs(norm(a)-this.gravity)<.12) {
        const [x,y,z]=unit(a);
        const [,i,j,k]=multiply(multiply(conjugate(this.q),[0,0,0,1]),this.q);
        omega[0]+=1.2*(y*k-z*j); omega[1]+=1.2*(z*i-x*k); omega[2]+=1.2*(x*j-y*i);
      }
      const dq=multiply(this.q,[0,...omega]);
      this.q=unit(this.q.map((x,i)=>x+dq[i]*gap/2000));
      pose={euler:euler(multiply(conjugate(this.neutral),this.q))};
    }
    return {fresh:true,zero:!!this.neutral,base:this.neutral?this.base:null,data:{mm:s.mm,pose}};
  }
  finishCalibration() {
    const rows=this.cal; this.cal=null;
    const mean=values=>values.reduce((a,b)=>a+b,0)/values.length;
    const avg=key=>[0,1,2].map(i=>mean(rows.map(r=>r[key][i])));
    const scatter=(key,center)=>Math.sqrt(mean(rows.map(r=>r[key].reduce((sum,x,i)=>sum+(x-center[i])**2,0))));
    const a=avg('a'), g=avg('g'), ranges=rows.map(r=>r.mm), base=median(ranges);
    if(rows.length<45 || scatter('a',a)>.035 || scatter('g',g)>1.5 || norm(g)>15 ||
      norm(a)<.85 || norm(a)>1.15 || median(ranges.map(mm=>Math.abs(mm-base)))>3 ||
      Math.abs(median(ranges.slice(0,12))-median(ranges.slice(-12)))>4) {
      this.note='回零未完成，请放稳机器人后重试'; return;
    }
    this.base=base; this.gravity=norm(a); this.bias=g;
    this.q=tilt(a); this.neutral=[...this.q]; this.poseValid=true; this.note='已回零';
  }
}
