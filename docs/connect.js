import {SERVICE,MOTION,decodeMotion,decodeSerial,SphereMotion} from './sphere-input.js';

async function bluetooth(sample, lost) {
  const device=await navigator.bluetooth.requestDevice({filters:[{services:[SERVICE]}]});
  let stream;
  const changed=e=>sample(decodeMotion(e.target.value));
  const close=async()=>{
    device.removeEventListener('gattserverdisconnected',disconnected);
    stream?.removeEventListener('characteristicvaluechanged',changed);
    if(device.gatt.connected) device.gatt.disconnect();
  };
  const disconnected=()=>{close();lost();};
  device.addEventListener('gattserverdisconnected',disconnected);
  try {
    const server=await device.gatt.connect();
    stream=await (await server.getPrimaryService(SERVICE)).getCharacteristic(MOTION);
    stream.addEventListener('characteristicvaluechanged',changed);
    await stream.startNotifications();
    return close;
  } catch(e) {await close();throw e;}
}

async function serial(sample, lost) {
  const port=await navigator.serial.requestPort();
  await port.open({baudRate:115200});
  let closing=false,reader;
  try {reader=port.readable.getReader();} catch(e) {await port.close();throw e;}
  const done=(async()=>{
    const decoder=new TextDecoder(); let buffer='';
    try {
      while(!closing) {
        const {value,done}=await reader.read();
        if(done) break;
        const lines=(buffer+decoder.decode(value,{stream:true})).split('\n');
        buffer=lines.pop(); if(buffer.length>512) buffer='';
        for(const line of lines) sample(decodeSerial(line));
      }
    } catch { /* An unplugged port also ends the stream. */ }
    finally {
      reader.releaseLock();
      try {await port.close();} catch { /* Device may have been removed. */ }
      if(!closing) lost();
    }
  })();
  return async()=>{closing=true;try{await reader.cancel();}catch{} await done;};
}

export function setupInput({onFrame,onStatus}) {
  let session=0, connection=null, busy=false, mode='', motion=new SphereMotion(), lastRx=null;
  const supported={ble:!!navigator.bluetooth && isSecureContext,usb:!!navigator.serial && isSecureContext};
  const update=text=>onStatus({text,mode,busy,supported,canZero:!!connection&&lastRx!==null&&performance.now()-lastRx<=250&&!motion.cal});
  function clear(text) {
    ++session;connection=null;busy=false;mode='';lastRx=null;motion=new SphereMotion();
    onFrame({fresh:false});update(text);
  }
  let hint=!isSecureContext?'请通过 HTTPS 或本机启动器打开。':
    !supported.ble&&!supported.usb?'当前浏览器无法直连设备。请使用 Mac 或安卓 Chrome 连接蓝牙。':'选择连接方式，然后在设备列表中选择机器人。';
  clear(hint);
  setInterval(()=>{
    if(connection && lastRx!==null && performance.now()-lastRx>250) {
      onFrame({fresh:false});update('等待新鲜数据');
    }
  },150);
  return {
    async connect(kind) {
      if(busy || connection || !supported[kind]) return;
      const id=++session;
      busy=true;mode=kind;update('等待选择设备…');
      const sample=s=>{
        if(id!==session||!s) return;
        const frame=motion.update(s); if(!frame) return;
        lastRx=performance.now();onFrame(frame);update(motion.note);
      };
      try {
        const close=await (kind==='ble'?bluetooth:serial)(sample,()=>{if(id===session) clear('连接已断开，可重新连接。');});
        if(id!==session) {await close();return;}
        connection=close;busy=false;update(lastRx===null?'已连接，等候传感器数据':motion.note);
      } catch(e) {
        if(id!==session) return;
        clear(e.name==='NotFoundError'?'未选择设备。':kind==='usb'?'USB 未能打开，请关闭其他占用串口的测试台后重试。':'蓝牙未能连接，请确认板子已烧录 BLE 固件并靠近设备。');
      }
    },
    zero(){if(!busy && connection && lastRx!==null && performance.now()-lastRx<=250){motion.calibrate();update(motion.note);}},
    async disconnect(){
      if(busy || !connection) return;
      ++session;busy=true;update('正在断开…');
      try {await connection();} finally {clear('已断开连接');}
    }
  };
}
