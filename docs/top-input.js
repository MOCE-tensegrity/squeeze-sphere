// The bench already rejects stale samples and unsuccessful laser returns.
// Preserve missing channels as null until converting to the display range.
export function topInput(frame,laserOnLid=false){
  const fresh=frame?.fresh===true,zero=fresh&&frame.zero===true;
  const pose=frame?.data?.pose?.euler;
  const roll=zero&&Number.isFinite(pose?.[0])?pose[0]:null;
  const pitch=zero&&Number.isFinite(pose?.[1])?pose[1]:null;
  const mm=frame?.data?.mm,base=frame?.base;
  let compression=null;
  if(fresh&&Number.isFinite(base)&&base>=0&&Number.isFinite(mm)&&mm>=0){
    let projection=1;
    if(laserOnLid){
      // Both zeroes are taken with the beam normal to the fixed bottom plane.
      projection=roll===null||pitch===null?0:Math.cos(roll*Math.PI/180)*Math.cos(pitch*Math.PI/180);
    }
    if(projection>0.001)compression=Math.max(0,base-mm*projection);
  }
  return {compression,roll,pitch};
}

// Keep physical readouts independent of visual gain. The small neutral zone
// suppresses the measured range jitter of the relaxed assembled sphere.
export function visualTargets(mm,roll,pitch){
  const bounded=n=>Math.max(-1,Math.min(1,n));
  // A soft shoulder leaves room for the approximately 40 mm axial stroke
  // in the assembled robot trace while making the first 10 mm visible.
  const squeeze = -Math.expm1(-Math.max(0,mm-2)/13);
  return {squeeze,tilt:bounded(roll/16),pitch:bounded(pitch/18)};
}
