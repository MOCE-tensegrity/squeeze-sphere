import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeMotion,decodeSerial,SphereMotion} from '../docs/sphere-input.js';
import {visualTargets,topInput} from '../docs/top-input.js';

test('USB and BLE decode the same signed axes, stamps and distance',()=>{
  const sample=decodeSerial('FRAME,5F53DD20,1,278201,278172,270312,1,276226,0,13,1,1,1,1,-145,-1068,-3777,70,-116,41,-207,-13,106,0,0,0');
  const packet=new DataView(new ArrayBuffer(20));
  packet.setUint8(0,0x13);packet.setUint8(1,1);packet.setUint32(2,278,true);
  packet.setUint16(6,13,true);
  [-145,-1068,-3777,70,-116,41].forEach((v,i)=>packet.setInt16(8+2*i,v,true));
  const {boot,...usb}=sample;
  assert.deepEqual(decodeMotion(packet),usb);
  packet.setUint8(0,0x11);assert.equal(decodeMotion(packet).mm,null);
  packet.setUint8(0,0x12);assert.equal(decodeMotion(packet).accel,null);
  packet.setUint8(0,0x23);assert.equal(decodeMotion(packet),null);
  assert.equal(decodeMotion(new DataView(new ArrayBuffer(19))),null);
  assert.equal(decodeSerial('BOOT,SPHERE_BENCH_V1,5F53DD20'),null);
});

test('stationary zero survives wrapping counters, tracks tilt and expires across a gap',()=>{
  const motion=new SphereMotion();
  const sample=(i,extra={})=>({seq:(240+i)&255,ms:(0xfffffff0+i*33)>>>0,mm:129,accel:[0,0,4098],gyro:[0,0,0],...extra});
  motion.calibrate();
  for(let i=0;i<=92;i++)motion.update(sample(i));
  assert.equal(motion.note,'已回零');
  assert.equal(motion.update(sample(92)),null);
  const tilted={mm:119,gyro:[0,0,0],accel:[0,1061,3958]};
  let frame;
  for(let i=93;i<230;i++)frame=motion.update(sample(i,tilted));
  const phys=topInput(frame);
  assert.equal(phys.compression,10);
  assert.ok(Math.abs(phys.roll-15)<.3 && Math.abs(phys.pitch)<.01);
  assert.ok(Math.abs(visualTargets(phys.compression,phys.roll,0).tilt)>.9);
  assert.equal(motion.update(sample(250)).zero,false);
});

test('missing samples prevent calibration and a long IMU-only outage invalidates orientation',()=>{
  const motion=new SphereMotion();
  const sample=i=>({seq:i&255,ms:i*33,mm:129,accel:[0,0,4098],gyro:[0,0,0]});
  motion.calibrate();motion.update(sample(10));motion.update(sample(12));
  assert.equal(motion.cal,null);assert.equal(motion.neutral,null);
  motion.calibrate();for(let i=13;i<108;i++)motion.update(sample(i));
  assert.ok(motion.neutral);
  for(let i=108;i<130;i++)motion.update({...sample(i),accel:null,gyro:null});
  const frame=motion.update({...sample(130),mm:120});
  assert.deepEqual(topInput(frame),{compression:9,roll:null,pitch:null});
  assert.match(motion.note,/回零/);
});

test('light strokes are visible, deep compression keeps moving and readings retain physical units',()=>{
  const scale=mm=>visualTargets(mm,0,0).squeeze;
  assert.equal(scale(2),0);
  assert.ok(scale(10)>.45 && scale(10)<.47);
  assert.ok(scale(20)>.74 && scale(40)>scale(20) && scale(70)>scale(40));
  assert.deepEqual(visualTargets(0,-16,18),{squeeze:0,tilt:-1,pitch:1});
  const physical=topInput({fresh:true,zero:true,base:129,data:{mm:85,pose:{euler:[-23,29,0]}}});
  assert.deepEqual(physical,{compression:44,roll:-23,pitch:29});
});
