// Dimensions in model units. The lower support stays fixed and the upper
// plate moves and tilts. Radial expansion approximates volume conservation.
import {clamp,smooth} from './anatomy.js';

export function gelPose(squeeze,roll,pitch){
  const p=clamp(squeeze,-.06,1),height=1.94*(1-.38*p);
  return {p,height,radius:.98/Math.sqrt(1-.38*p),roll:clamp(roll,-1,1),pitch:clamp(pitch,-1,1)};
}
const vertex=`attribute vec2 param; uniform vec4 shape;uniform float pitch;
varying vec3 point,normal;varying float level;
vec3 skin(float t,float a){
 float u=1.96*t-.96, n=2.+shape.x*.68;
 float radius=shape.z*pow(max(0.,1.-pow(abs(u),n)),1./n);
 float x=radius*cos(a),z=radius*sin(a),w=smoothstep(.0,1.,t);
 float height=shape.y*t - w*(.17*shape.w*x+.18*pitch*z);
 return vec3(x+.31*shape.w*w,height,z+.35*pitch*w);
}
void main(){
 float t=param.x,a=param.y;point=skin(t,a);level=t;
 float q=clamp(t,.001,.999);
 vec3 dt=skin(min(q+.001,1.),a)-skin(max(q-.001,0.),a);
 vec3 da=skin(q,a+.002)-skin(q,a-.002);
 normal=normalize(cross(dt,da));if(t>.9999)normal=normalize(vec3(.17*shape.w,1.,.18*pitch));
 gl_Position=vec4(point.x*.605,-.60+(point.y*.987-point.z*.160)*.605,-.25*(point.z*.987+point.y*.160),1.);
}`;
const fragment=`precision highp float;
uniform vec4 shape;uniform float pitch;
varying vec3 point,normal;varying float level;
const vec3 V=vec3(0.,.160,.987);
vec3 studio(vec3 d){
 float sky=smoothstep(-.24,.42,d.y);
 vec3 c=mix(vec3(.82,.81,.76),vec3(.69,.81,.84),sky);
 c-=vec3(.24,.20,.18)*smoothstep(-.64,-.38,d.x)*(1.-smoothstep(-.14,.20,d.x))*(1.-smoothstep(-.04,.23,d.y));
 float window=exp(-pow(abs((d.x+.49)/.22),4.)-pow(abs((d.y-.66)/.16),4.));
 float mullion=.65+.35*smoothstep(.005,.027,abs(d.x+.47));
 c+=vec3(1.55,1.48,1.29)*window*mullion;
 c+=vec3(.66,.78,.82)*exp(-pow(abs((d.x-.77)/.072),2.)-pow(abs((d.y-.14)/.46),4.));
 return c;
}
void main(){
 vec3 N=normalize(normal);float facing=clamp(dot(N,V),0.,1.);
 vec3 reflection=reflect(-V,N),ray=refract(-V,N,1./1.43);
 float path=(.48+1.55*facing)*(.83+.17*shape.y/1.94);
 vec3 trans=exp(-vec3(.69,.19,.27)*path);
 vec3 under=studio(ray)*trans+(1.-trans)*vec3(.27,.75,.67);
 // The front and back walls refract the pale floor and grazing studio light.
 float rimBand=exp(-pow(abs(facing-.28)/.13,2.));
 under+=rimBand*vec3(.12,.17,.13);
 // A soft strip of floor light is refracted through the lower body.
 float arc=.14+.12*pow(abs(point.x/shape.z+.18),2.);
 float caustic=exp(-pow(abs((level-arc)/.069),2.))*smoothstep(-1.,-.25,point.x)*(1.-smoothstep(.35,1.2,point.x));
 under+=caustic*vec3(.19,.28,.18);
 // Internal air inclusions occupy fixed material coordinates.
 for(int k=0;k<14;k++){
   float i=float(k)+1.,t=.17+.62*fract(i*.61803);
   float x=(fract(i*.75488)-.5)*1.20;
   float z=.18+.45*fract(i*.41421),w=smoothstep(0.,1.,t);
   vec3 b=vec3(x*shape.z+.31*shape.w*w,shape.y*t-.14*w*(shape.w*x+pitch*z),z+.35*pitch*w);
   vec3 off=b-point;float behind=dot(off,ray);
   vec3 perp=off-behind*ray;float size=.012+.020*fract(i*.3729);
   float dist=length(perp)/size;
   if(behind>0. && dist<1.){
     float rim=smoothstep(.50,.84,dist)*(1.-smoothstep(.83,1.,dist));
     under=mix(under,vec3(.17,.49,.45),rim*.45);
     under+=vec3(.62,.78,.72)*exp(-dot(perp/size-vec3(.32,-.38,0.),perp/size-vec3(.32,-.38,0.))/.16);
   }
 }
 float fresnel=.105+.85*pow(1.-facing,3.);
 vec3 color=mix(under,studio(reflection),fresnel);
 vec3 H=normalize(normalize(vec3(-.59,.81,.57))+V);
 float lobe=max(0.,dot(H,N));
 color+=vec3(.56,.63,.58)*pow(lobe,105.)+vec3(.14,.18,.16)*pow(lobe,21.);
 color*=.87+.13*smoothstep(.01,.42,level);
 gl_FragColor=vec4(color,1.);
}`;

function gelSurface(){
  const canvas=document.createElement('canvas');
  const gl=canvas.getContext('webgl',{alpha:true,antialias:true,depth:true,premultipliedAlpha:true});
  if(!gl)return null;
  const program=gl.createProgram();
  for(const [kind,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(kind);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const rows=48,cols=96,vertices=[],idx=[];
  for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
    // More rings near both poles for a smooth silhouette.
    vertices.push((1-Math.cos(Math.PI*j/rows))*.5,i*Math.PI*2/cols);
    const a=j*(cols+1)+i;
    if(j<rows&&i<cols)idx.push(a,a+1,a+cols+1,a+1,a+cols+2,a+cols+1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
  const loc=gl.getAttribLocation(program,'param');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx),gl.STATIC_DRAW);
  const shape=gl.getUniformLocation(program,'shape'),pitch=gl.getUniformLocation(program,'pitch');
  gl.enable(gl.DEPTH_TEST);
  return {canvas,draw(size,g){
    if(gl.isContextLost())return false;
    if(canvas.width!==size||canvas.height!==size){canvas.width=canvas.height=size;gl.viewport(0,0,size,size);}
    gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniform4f(shape,g.p,g.height,g.radius,g.roll);gl.uniform1f(pitch,g.pitch);
    gl.drawElements(gl.TRIANGLES,idx.length,gl.UNSIGNED_SHORT,0);return true;
  }};
}

function ellipseGlow(ctx,x,y,rx,ry,stops){
  ctx.save();ctx.translate(x,y);ctx.scale(rx,ry);
  const gr=ctx.createRadialGradient(0,0,0,0,0,1);
  for(const [pos,col] of stops)gr.addColorStop(pos,col);
  ctx.fillStyle=gr;ctx.fillRect(-1,-1,2,2);ctx.restore();
}
function canvasGel(ctx,g){
  const x=t=>.5+.094*g.roll*smooth(0,1,t);
  const y=t=>.80-.2985*g.height*t;
  const radius=t=>.3025*g.radius*Math.pow(1-Math.pow(Math.abs(t*1.96-.96),2+.68*g.p),1/(2+.68*g.p));
  function edge(t,side){
    const dx=side*radius(t);
    return [x(t)+dx,y(t)+g.roll*dx*.17*smooth(0,1,t)+.017*g.pitch*smooth(0,1,t)];
  }
  const path=new Path2D();
  for(let i=0;i<=100;i++){
    const [px,py]=edge(i/100,-1);if(i===0)path.moveTo(px,py);else path.lineTo(px,py);
  }
  for(let i=100;i>=0;i--)path.lineTo(...edge(i/100,1));path.closePath();
  ctx.save();ctx.clip(path);
  const body=ctx.createLinearGradient(.28,y(1),.65,.83);
  for(const [stop,color] of [[0,'#d4eee1'],[.25,'#9ecdc3'],[.57,'#6aaea2'],[.81,'#9cd6b9'],[1,'#497f78']])body.addColorStop(stop,color);
  ctx.fillStyle=body;ctx.fillRect(0,0,1,1);
  const t=.76,yy=y(t),xx=x(t)-radius(t)*.53;
  ellipseGlow(ctx,xx,yy,.079,.038,[[0,'#ffffffeb'],[.5,'#ffffffaa'],[1,'#ffffff00']]);
  ellipseGlow(ctx,x(.22)+.11,y(.22),.19,.041,[[0,'#d9f4bfa6'],[1,'#e5ffce00']]);
  for(let i=1;i<=14;i++){
    const q=.17+.62*((i*.61803)%1),bx=x(q)+radius(q)*(((i*.75488)%1)-.5)*1.2,by=y(q)+.015*g.pitch*q,sz=.003+.005*((i*.3729)%1);
    ctx.lineWidth=.0014;ctx.strokeStyle='#4e938985';ctx.fillStyle='#b7e3d289';
    ctx.beginPath();ctx.arc(bx,by,sz,0,Math.PI*2);ctx.fill();ctx.stroke();
    ctx.fillStyle='#f5fff0d0';ctx.beginPath();ctx.arc(bx-sz*.29,by-sz*.34,sz*.28,0,Math.PI*2);ctx.fill();
  }
  ctx.restore();
}
export function makeGel(canvas){
  const ctx=canvas.getContext('2d');let gpu;
  try{gpu=gelSurface();}catch(e){console.warn('水晶球使用 Canvas 绘制',e);}
  let last='';
  return {draw(state){
    const g=gelPose(state.squeeze,state.tilt,state.pitch);
    const size=Math.max(2,Math.min(950,Math.round(canvas.clientWidth*Math.min(devicePixelRatio,2))));
    const key=[size,g.p.toFixed(4),g.roll.toFixed(4),g.pitch.toFixed(4),Boolean(gpu)].join(',');
    if(key===last)return;last=key;
    if(canvas.width!==size||canvas.height!==size)canvas.width=canvas.height=size;
    ctx.setTransform(size,0,0,size,0,0);
    const floor=ctx.createLinearGradient(.18,0,.83,1);
    floor.addColorStop(0,'#eef0e7');floor.addColorStop(.52,'#e4e8df');floor.addColorStop(1,'#dedfd2');
    ctx.fillStyle=floor;ctx.fillRect(0,0,1,1);
    ellipseGlow(ctx,.535,.815,.34*g.radius,.056,[[0,'#31453e48'],[.45,'#58665330'],[1,'#69766b00']]);
    ellipseGlow(ctx,.50,.808,.17+g.p*.077,.018,[[0,'#284b404a'],[1,'#42615400']]);
    ellipseGlow(ctx,.61,.818,.12*g.radius,.018,[[0,'#ddf8c8dd'],[1,'#e5f9d800']]);
    if(gpu&&!gpu.draw(size,g))gpu=null;
    if(gpu)ctx.drawImage(gpu.canvas,0,0,1,1);else canvasGel(ctx,g);
    canvas.dataset.renderer=gpu?'webgl':'canvas2d';
  }};
}
