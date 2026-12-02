import assert from 'node:assert/strict';
import test from 'node:test';
import {CELLS,SIDE,STRIDE,makeGrid,poseGrid} from '../docs/anatomy.js';
import {topInput} from '../docs/top-input.js';
import {gelPose} from '../docs/gel.js';

const resting={tilt:0,pitch:0,earLag:0,earFlick:0,earSide:1,breath:0,sniff:0,wag:0,alert:0,marks:[]};

// UVs run from display to photograph. Invert a mesh cross-section to find
// where a fixed photographic landmark is actually drawn on screen.
function landmark(grid,vertical,line,source){
  const column=vertical?3:2;
  const samples=Array.from({length:SIDE},(_,n)=>{
    const point=vertical?n*SIDE+line:line*SIDE+n;
    return grid.vertices[point*STRIDE+column];
  });
  const end=samples.findIndex(x=>x>=source);
  assert.ok(end>0,'landmark should be visible');
  const start=end-1;
  return (start+(source-samples[start])/(samples[end]-samples[start]))/CELLS;
}

test('increasing top load lowers the crown, widens the face and anchors the paws',()=>{
  const grid=makeGrid('face'),mid=Math.round(CELLS*.5),row=Math.round(CELLS*.46);
  const states=[0,.25,.5,.75,1].map(squeeze=>{
    poseGrid(grid,{...resting,squeeze});
    return {top:landmark(grid,true,mid,.021),
      width:landmark(grid,false,row,.85)-landmark(grid,false,row,.15),
      paw:landmark(grid,true,mid,.94)};
  });
  for(let i=1;i<states.length;i++){
    assert.ok(states[i].top>states[i-1].top);
    assert.ok(states[i].width>states[i-1].width);
    assert.equal(states[i].paw,states[0].paw);
  }
});

test('the gel loses height and expands radially under the same compression',()=>{
  const rest=gelPose(0,0,0),half=gelPose(.5,0,0),full=gelPose(1,0,0);
  assert.ok(rest.height>half.height && half.height>full.height);
  assert.ok(rest.radius<half.radius && half.radius<full.radius);
  assert.equal(gelPose(.5,1,-1).height,half.height);
});

test('lid-mounted ranging preserves constant normal height through a tilt',()=>{
  const cos=Math.cos(20*Math.PI/180);
  const frame={fresh:true,zero:true,base:85,data:{mm:85/cos,pose:{euler:[20,0,0]}}};
  assert.ok(topInput(frame,true).compression<1e-10);
  frame.data.mm=70/cos;
  assert.ok(Math.abs(topInput(frame,true).compression-15)<1e-10);
  frame.data.pose=null;
  assert.equal(topInput(frame,true).compression,null);
  assert.equal(topInput(frame,false).compression,85-frame.data.mm);
  assert.equal(topInput({...frame,fresh:false},false).compression,null);
});
