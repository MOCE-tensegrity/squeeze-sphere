import {CELLS,SIDE,STRIDE,clamp,smooth,makeGrid,poseGrid,tailPatch,tailBand} from './anatomy.js';

function surface(size){
  const c=document.createElement('canvas');c.width=c.height=size;return c;
}
function raster(image,size){
  const c=surface(size),ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingQuality='high';ctx.drawImage(image,0,0,size,size);return c;
}
function pixels(c){return c.getContext('2d').getImageData(0,0,c.width,c.height);}
const images=new Map();
function loadImage(name){
  if(!images.has(name)){
    const img=new Image();img.src='./assets/'+name+'.webp';
    images.set(name,img.decode().then(()=>img).catch(e=>{images.delete(name);throw e;}));
  }
  return images.get(name);
}

function separateTail(original,clean){
  // Mat the fur and its contact shadow against the clean cushion. Recover an
  // unassociated foreground color so moving the tail never paints linen through it.
  const size=original.naturalWidth,plate=raster(original,size),layer=surface(size);
  const a=pixels(plate),b=pixels(raster(clean,size)),ctx=layer.getContext('2d');
  const d=ctx.createImageData(size,size),data=d.data;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=(y*size+x)*4,w=tailPatch(x/size,y/size);
    if(!w)continue;
    const radius=tailBand(x/size,y/size);
    let alpha=1-smooth(.64,1.12,radius);
    for(let j=0;j<3;j++){
      const original=a.data[i+j],bg=Math.round(original+(b.data[i+j]-original)*w);
      const diff=original-bg;
      alpha=Math.max(alpha,diff>=0?diff/Math.max(1,255-bg):-diff/Math.max(1,bg));
    }
    const a8=Math.ceil(255*alpha);data[i+3]=a8;
    for(let j=0;j<3;j++){
      const original=a.data[i+j],bg=Math.round(original+(b.data[i+j]-original)*w);
      a.data[i+j]=bg;data[i+j]=a8?bg+(original-bg)*255/a8:0;
    }
  }
  ctx.putImageData(d,0,0);plate.getContext('2d').putImageData(a,0,0);return [plate,layer];
}

export async function loadScene(view){
  const names=view==='face'?['face','eyes','lick']:['back','cushion'];
  const [photo,second,third]=await Promise.all(names.map(loadImage));
  const [base,extra]=view==='back'?separateTail(photo,second):[photo,third];
  return {view,photo,grid:makeGrid(view),textures:[base,raster(base,104),view==='face'?second:base,extra]};
}

const vs=`attribute vec2 pos,uv,delta,tail;attribute float shine;varying vec2 t,h,w;varying float light;
void main(){gl_Position=vec4(pos*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);t=uv;h=delta;w=tail;light=shine;}`;
const fs=`precision highp float;
uniform sampler2D base,blurred,lids,extra;
uniform vec3 expression;uniform float back;
varying vec2 t,h,w;varying float light;
float mask(vec2 c,vec2 r){vec2 d=(t-c)/r;return 1.-smoothstep(.4,1.,dot(d,d));}
void main(){
 vec3 col=texture2D(base,t).rgb;
 if(dot(h,h)>0.0000000001 || abs(light)>.0001){
  vec3 oldDetail=col-texture2D(blurred,t).rgb;
  vec3 newDetail=texture2D(base,t+h).rgb-texture2D(blurred,t+h).rgb;
  col+=(newDetail-oldDetail)*.87 + vec3(light)*(.25+col*.5);
 }
 if(back>.5){vec4 tail=texture2D(extra,w);col=mix(col,tail.rgb,tail.a);}
 else{
  bool left=t.x<.5;vec2 eye=left?vec2(.375,.306):vec2(.631,.29);
  float lid=left?expression.x:expression.y;
  float threshold=eye.y-.041+.082*lid;
  float eyeMix=mask(eye,vec2(.084,.057))*smoothstep(t.y-.012,t.y+.012,threshold)*smoothstep(.0,.18,lid);
  col=mix(col,texture2D(lids,t).rgb,eyeMix);
  float lickMix=mask(vec2(.554,.533),vec2(.089,.093))*smoothstep(.0,.18,expression.z)*smoothstep(.602-t.y-.012,.602-t.y+.012,.17*expression.z);
  col=mix(col,texture2D(extra,t).rgb,lickMix);
 }
 gl_FragColor=vec4(col,1.);
}`;

function gpu(canvas){
  const gl=canvas.getContext('webgl',{alpha:false,antialias:false,depth:false,stencil:false});
  if(!gl)return null;
  const program=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]){
    const shader=gl.createShader(type);gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,SIDE*SIDE*STRIDE*4,gl.DYNAMIC_DRAW);
  for(const [name,size,offset] of [['pos',2,0],['uv',2,2],['delta',2,4],['shine',1,6],['tail',2,7]]){
    const loc=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,size,gl.FLOAT,false,4*STRIDE,4*offset);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  const tex=['base','blurred','lids','extra'].map((n,i)=>{
    gl.uniform1i(gl.getUniformLocation(program,n),i);return gl.createTexture();
  });
  const expression=gl.getUniformLocation(program,'expression'),back=gl.getUniformLocation(program,'back');
  return {mode:'webgl',set(scene){
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,scene.grid.indices,gl.STATIC_DRAW);
    gl.uniform1f(back,scene.view==='back'?1:0);
    scene.textures.forEach((source,i)=>{
      gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,tex[i]);
      for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.LINEAR);
      for(const p of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,p,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    });
  },draw(scene,s){
    const size=Math.max(2,Math.min(1000,Math.round(canvas.clientWidth*Math.min(devicePixelRatio,2.5))));
    if(canvas.width!==size||canvas.height!==size){canvas.width=canvas.height=size;gl.viewport(0,0,size,size);}
    gl.uniform3f(expression,s.eyeL,s.eyeR,s.lick);
    gl.bufferSubData(gl.ARRAY_BUFFER,0,scene.grid.vertices);gl.drawElements(gl.TRIANGLES,scene.grid.indices.length,gl.UNSIGNED_SHORT,0);
  }};
}

function software(canvas){
  const size=384,ctx=canvas.getContext('2d'),out=ctx.createImageData(size,size),dst=out.data;
  canvas.width=canvas.height=size;
  let textures;
  const coord=Array.from({length:size},(_,i)=>{const p=(i+.5)*CELLS/size;return [Math.floor(p),p%1]});
  const idx=(x,y)=>4*(Math.min(size-1,Math.max(0,Math.floor(y*size)))*size+Math.min(size-1,Math.max(0,Math.floor(x*size))));
  const mask=(x,y,cx,cy,rx,ry)=>1-smooth(.4,1,((x-cx)/rx)**2+((y-cy)/ry)**2);
  return {mode:'canvas2d',set(scene){textures=scene.textures.map(src=>pixels(raster(src,size)).data);},draw(scene,s){
    const [base,blur,lids,extra]=textures,v=scene.grid.vertices,isBack=scene.view==='back';
    let n=0;
    for(let y=0;y<size;y++){
      const [row,fy]=coord[y];
      for(let x=0;x<size;x++){
        const [col,fx]=coord[x],a=(row*SIDE+col)*STRIDE,b=a+SIDE*STRIDE;
        const sample=j=>(v[a+j]+(v[a+j+STRIDE]-v[a+j])*fx)*(1-fy)+(v[b+j]+(v[b+j+STRIDE]-v[b+j])*fx)*fy;
        const u=sample(2),t=sample(3),i=idx(u,t),hair=idx(u+sample(4),t+sample(5)),light=sample(6);
        let em=0,lm=0,add=0;
        if(isBack)add=idx(sample(7),sample(8));
        else{
          const left=u<.5,cy=left?.306:.29,e=left?s.eyeL:s.eyeR;
          em=mask(u,t,left?.375:.631,cy,.084,.057)*smooth(t-.012,t+.012,cy-.041+.082*e)*smooth(0,.18,e);
          lm=mask(u,t,.554,.533,.089,.093)*smooth(0,.18,s.lick)*smooth(.602-t-.012,.602-t+.012,.17*s.lick);
        }
        for(let j=0;j<3;j++){
          let c=base[i+j]+.87*(base[hair+j]-blur[hair+j]-base[i+j]+blur[i+j])+light*(64+base[i+j]*.5);
          if(isBack)c+=(extra[add+j]-c)*(extra[add+3]/255);else{c+=(lids[i+j]-c)*em;c+=(extra[i+j]-c)*lm;}
          dst[n+j]=c;
        }
        dst[n+3]=255;n+=4;
      }
    }
    ctx.putImageData(out,0,0);
  }};
}
export function createRenderer(canvas){
  let backend,scene;
  function fallback(){
    const next=canvas.cloneNode(false);canvas.replaceWith(next);canvas=next;backend=software(canvas);
    if(scene)backend.set(scene);canvas.dataset.renderer=backend.mode;
  }
  try{backend=gpu(canvas);}catch(e){console.warn(e);}
  if(!backend)fallback();
  else canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fallback();},{once:true});
  canvas.dataset.renderer=backend.mode;
  return {get mode(){return backend.mode},set(s){scene=s;backend.set(s);},sourceAt(x,y){
    if(!scene||x<0||y<0||x>1||y>1)return {x,y};
    const col=Math.min(CELLS-1,Math.floor(x*CELLS)),row=Math.min(CELLS-1,Math.floor(y*CELLS));
    const fx=x*CELLS-col,fy=y*CELLS-row,v=scene.grid.vertices,a=(row*SIDE+col)*STRIDE,b=a+SIDE*STRIDE;
    const uv=j=>(v[a+j]*(1-fx)+v[a+STRIDE+j]*fx)*(1-fy)+(v[b+j]*(1-fx)+v[b+STRIDE+j]*fx)*fy;
    return {x:uv(2),y:uv(3)};
  },draw(state){if(scene){poseGrid(scene.grid,state);backend.draw(scene,state);}}};
}
