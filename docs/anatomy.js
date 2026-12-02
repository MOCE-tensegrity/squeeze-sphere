// Coordinates and material weights are fitted to Momo's two photographs.
export const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
export function smooth(a,b,x){const t=clamp((x-a)/(b-a));return t*t*(3-2*t);}
function oval(x,y,cx,cy,rx,ry){
  const r=(x-cx)**2/(rx*rx)+(y-cy)**2/(ry*ry);
  return 1-smooth(.38,1,r);
}
const faceOutline=[[.44,.022],[.62,.032],[.74,.087],[.84,.19],[.91,.36],[.902,.49],[.847,.578],[.79,.64],[.807,.73],[.85,.87],[.85,1],[.104,1],[.11,.86],[.15,.727],[.18,.627],[.105,.534],[.077,.435],[.096,.345],[.153,.249],[.193,.147],[.291,.084]];
const backOutline=[[.433,.018],[.505,.013],[.578,.07],[.632,.159],[.641,.237],[.61,.29],[.65,.25],[.681,.264],[.681,.345],[.65,.461],[.656,.536],[.704,.644],[.709,.752],[.654,.838],[.574,.88],[.51,.895],[.43,.885],[.34,.86],[.276,.795],[.244,.714],[.238,.628],[.283,.522],[.295,.457],[.269,.44],[.267,.329],[.278,.267],[.31,.251],[.349,.286],[.32,.232],[.321,.163],[.376,.068]];
const tailLine=[[.452,.847,.056],[.482,.895,.063],[.557,.929,.063],[.629,.935,.063],[.711,.914,.057],[.775,.877,.05],[.814,.827,.033],[.828,.774,.015]];
export function tailBand(x,y){
  let least=Infinity;
  for(let i=1;i<tailLine.length;i++){
    const [ax,ay,aw]=tailLine[i-1],[bx,by,bw]=tailLine[i],vx=bx-ax,vy=by-ay;
    const t=clamp(((x-ax)*vx+(y-ay)*vy)/(vx*vx+vy*vy));
    least=Math.min(least,Math.hypot(x-ax-t*vx,y-ay-t*vy)/(aw+(bw-aw)*t));
  }
  return least;
}
export function tailPatch(x,y){return y<.74||x<.38||x>.89?0:1-smooth(1,1.42,tailBand(x,y));}
function inside(outline,x,y){
  let hit=false;
  for(let i=0,j=outline.length-1;i<outline.length;j=i++){
    const [ax,ay]=outline[i],[bx,by]=outline[j];
    if((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax)hit=!hit;
  }
  return hit;
}
export function material(view,x,y){
  const face=view==='face',side=x<.495?-1:1;
  const ear=face?oval(x,y,side<0?.207:.796,.416,.122,.245):oval(x,y,side<0?.365:.588,.192,.053,.116);
  const nose=face?oval(x,y,.531,.479,.09,.077):0;
  const bridge=face?oval(x,y,.517,.345,.102,.167):0;
  const left=face?oval(x,y,.378,.304,.083,.066):0,right=face?oval(x,y,.632,.288,.084,.067):0;
  const muzzle=face?oval(x,y,.53,.522,.152,.102):0;
  const cheek=face?oval(x,y,side<0?.346:.685,.493,.102,.133):0;
  const ruff=face?oval(x,y,.495,.754,.354,.177):0;
  const flank=face?0:oval(x,y,side<0?.348:.609,.661,.119,.194);
  const spine=face?0:oval(x,y,.477,.542,.099,.308);
  const coat=inside(face?faceOutline:backOutline,x,y)?1:0;
  const stable=face?Math.max(nose,muzzle*.9,bridge*.94,left,right):spine*.85;
  const length=coat*clamp((face?.09:.23)+.78*ear+.85*ruff+.24*cheek+.7*flank)*(1-stable);
  const head=face?oval(x,y,.51,.297,.494,.464):oval(x,y,.477,.145,.20,.197);
  const chest=face?oval(x,y,.51,.8,.31,.19):oval(x,y,.476,.561,.24,.30);
  // Include the silhouette and fade out in the adjacent background so the
  // outer cheek moves with the fur. Keep the paws and the lower chest fixed.
  const crownSpan=face?1-smooth(.30,.50,Math.abs(x-.505)):0;
  const bulge=face?crownSpan*smooth(.10,.34,y)*(1-smooth(.53,.74,y)):0;
  const flowX=face?side*(ear*.08+ruff*.34+cheek*.53):side*(.10+.36*flank);
  return {x,y,side,ear,nose,bridge,left,right,muzzle,cheek,ruff,flank,spine,coat,length,head,chest,crownSpan,bulge,flowX,flowY:Math.sqrt(1-flowX*flowX)};
}
export function region(view,x,y){
  if(x<0||x>1||y<0||y>1)return null;
  const m=material(view,x,y);
  if(!m.coat)return view==='back'&&tailBand(x,y)<.95?'tail':null;
  if(view==='back'){
    if(m.ear>.4)return 'ear';
    if(y<.29)return 'crown';
    if(x<.325&&y<.46||x>.62&&y<.46)return 'paw';
    return m.flank>.5?'flank':'back';
  }
  if(m.nose>.55)return 'nose';
  if(m.left>.49||m.right>.49)return 'eye';
  if(m.ear>.24)return 'ear';
  if(m.cheek>.26)return 'cheek';
  if(m.ruff>.3)return 'ruff';
  if(y>.85)return 'paw';
  if(m.bridge>.48||m.muzzle>.46)return 'bridge';
  return 'crown';
}

export const CELLS=54, SIDE=CELLS+1, STRIDE=9;
export function makeGrid(view){
  const points=[],indices=[],vertices=new Float32Array(SIDE*SIDE*STRIDE);
  for(let row=0;row<SIDE;row++)for(let col=0;col<SIDE;col++){
    const x=col/CELLS,y=row/CELLS,i=row*SIDE+col;
    points.push(material(view,x,y));vertices[i*STRIDE]=x;vertices[i*STRIDE+1]=y;
    if(row<CELLS&&col<CELLS)indices.push(i,i+1,i+SIDE,i+1,i+SIDE+1,i+SIDE);
  }
  return {view,points,vertices,indices:new Uint16Array(indices)};
}

export function poseGrid(grid,s){
  const face=grid.view==='face',v=grid.vertices;
  const angle=s.tilt*(face?.19:.105),sn=Math.sin(angle),cs=Math.cos(angle);
  const tailAngle=s.wag,px=.453,py=.85;
  const cn=Math.cos(tailAngle),tn=Math.sin(tailAngle);
  let k=0;
  for(const m of grid.points){
    const {x,y,side,head,ear,cheek,chest,flank,flowX,flowY}=m;
    const hx=x-(face?.505:.475),hy=y-(face?.60:.29);
    let dx=head*((cs-1)*hx+sn*hy),dy=head*(-sn*hx+(cs-1)*hy);
    const sameEar=(side===s.earSide)?s.earFlick:0;
    dx+=side*ear*sameEar*.009;dy+=ear*(sameEar*.013+s.earLag*side*.009);
    if(face){
      // Inverse texture mapping: drawing the crown lower requires sampling
      // nearer the top. Stretch the narrow strip of wall above the crown.
      const restTop=.021,anchor=.71;
      const palm=(x-.505-.20*s.tilt)/.21;
      const down=m.crownSpan*s.squeeze*(.136+.027*Math.exp(-palm*palm)+.038*s.tilt*(x-.505));
      if(y<anchor && down>0){
        const top=restTop+down;
        const sourceY=y<top?y*restTop/top:restTop+(y-top)*(anchor-restTop)/(anchor-top);
        dy+=sourceY-y;
      }
      dx-=(x-.505)*.145*s.squeeze*m.bulge;
      dy+=s.sniff*.0032*head-(s.pitch||0)*.042*head;
    }else{
      dx-=side*flank*s.squeeze*.026;
      dy+=s.alert*.006*head-s.squeeze*.023*chest-(s.pitch||0)*.033*head;
    }
    dx-=side*chest*s.breath*.0018;dy-=chest*s.breath*.0026;
    const c=s.contact;
    if(c && c.force>.002){
      const g=oval(x,y,c.x,c.y,.105,.11)*c.force;
      const soft=face?cheek*.8+m.ruff*.2:flank*.45+chest*.12;
      dx+=(x-c.x)*g*soft*.19;dy+=((y-c.y)*.17+.0025)*g*soft;
    }
    let hairX=0,hairY=0,light=0;
    if(m.length>.001 && s.marks.length){
      let total=0;
      for(const b of s.marks){
        const ox=x-b.x,oy=y-b.y,along=ox*flowX+oy*flowY,across=ox*flowY-oy*flowX;
        const radius=(along/.089)**2+(across/.053)**2;
        if(radius>=1)continue;
        const w=(1-radius)**2*b.life;
        const withFur=b.dx*flowX+b.dy*flowY;
        hairX+=(b.dx*.42+flowX*withFur*.58)*w;hairY+=(b.dy*.42+flowY*withFur*.58)*w;
        light+=withFur*w;total+=w;
      }
      const gain=m.length/Math.max(1,total);
      hairX*=gain*.0078;hairY*=gain*.0078;light*=gain*.075;
    }
    const tx=x-px,ty=y-py,loose=face?0:smooth(.025,.20,Math.hypot(tx,ty));
    v[k+2]=x+dx;v[k+3]=y+dy;
    v[k+4]=-hairX;v[k+5]=-hairY;v[k+6]=light;
    v[k+7]=x+((cn-1)*tx+tn*ty)*loose;
    v[k+8]=y+(-tn*tx+(cn-1)*ty)*loose;
    k+=STRIDE;
  }
}
