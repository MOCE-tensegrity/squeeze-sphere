"""Local USB instrument for SPHERE_BENCH_V1. Angles are in degrees."""
import argparse
import json
import math
import mimetypes
import statistics as stats
import threading
import time
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import serial
from serial.tools import list_ports

HERE = Path(__file__).resolve().parent
from motion import Motion, angles, conjugate, mul, norm, rotate, unit

FRESH = 0.25
RATE_WINDOW = 2.0


def separation(a, b):
    return math.degrees(math.acos(max(-1, min(1, sum(x*y for x, y in zip(unit(a), unit(b)))))))


def read_frame(raw):
    fields = raw.strip().split(b",")
    if len(fields) != 26 or fields[0] != b"FRAME":
        raise ValueError("帧格式不匹配")
    boot = fields[1].decode("ascii")
    if len(boot) != 8 or any(c not in "0123456789ABCDEFabcdef" for c in boot):
        raise ValueError("启动标识无效")
    nums = list(map(int, fields[2:]))
    if len(nums) != 24 or any(v not in (0, 1) for v in nums[8:12]):
        raise ValueError("状态字段无效")
    return boot, nums


class Instrument:
    def __init__(self, port):
        self.port = port
        self.lock = threading.RLock()
        self.mode = "USB"
        self.results = []
        self.peer = ""
        self.reset()

    def reset(self):
        self.motion = Motion()
        self.motion.accel_scale = 1 / 0.000244
        self.motion.gyro_scale = 1 / 0.035
        self.boot = self.last_seq = self.zero_q = self.zero_g = self.base_range = None
        self.last_rx = self.last_imu = self.last_range = self.last_trace = 0
        self.rseq = None
        self.missing = self.duplicates = self.malformed = 0
        self.rates = deque(maxlen=2000)
        self.trace, self.ranges = deque(maxlen=150), deque(maxlen=100)
        self.latest, self.test = {}, None
        self.message = "等待设备数据"
        self.note = ""

    def ingest(self, raw, now):
        if not raw.startswith(b"FRAME,"):
            return
        try:
            boot, v = read_frame(raw)
        except (ValueError, UnicodeError):
            self.malformed += 1
            return
        seq, emit, imu_us, mag_us, rseq, range_us, status, mm = v[:8]
        if self.boot != boot:
            if self.boot is not None:
                self.reset()
                self.note = "设备已重启，请重新回零"
            self.boot = boot
        delta = (seq-self.last_seq) & 0xffffffff if self.last_seq is not None else 1
        if delta == 0 or delta > 0x7fffffff:
            self.duplicates += 1
            return
        self.missing += delta-1
        self.last_seq, self.last_rx = seq, now
        self.rates.append(now)
        while self.rates and self.rates[0] < now-RATE_WINDOW:
            self.rates.popleft()
        ag_ok = bool(v[8] and v[9] and 0 <= emit-imu_us <= FRESH*1e6 and imu_us)
        mag_ok = bool(v[10] and mag_us and 0 <= emit-mag_us <= FRESH*1e6)
        range_ok = bool(status == 0 and mm >= 0 and range_us and 0 <= emit-range_us <= FRESH*1e6)
        a = [round(n*0.000244, 6) for n in v[12:15]]
        new_range = rseq != self.rseq
        if new_range:
            self.rseq = rseq
            if range_ok:
                self.last_range = now
                self.ranges.append((now, mm))
        range_ok = range_ok and now-self.last_range <= FRESH
        pose = None
        if ag_ok:
            self.last_imu = now
            m = self.motion
            calibrating = m.calibration is not None
            result = m.update(dict(seq=seq, device_ms=imu_us/1000, clock="esp_timer_64_us",
                                   raw_accel=v[12:15], raw_gyro=v[15:18]))
            q = result["quaternion_wxyz"]
            if calibrating and m.calibration is None:
                self.note = m.calibration_message
                if m.calibrated and m.calibration_message.startswith("校准完成"):
                    self.zero_q = list(q)
                    self.zero_g = rotate(conjugate(q), [0, 0, 1])
            rel = mul(conjugate(self.zero_q), q) if self.zero_q else q
            g = rotate(conjugate(q), [0, 0, 1])
            baseline = self.zero_g if self.zero_g is not None else [0, 0, 1]
            pose = dict(q=rel, euler=angles(rel), tilt=separation(g, baseline),
                        accelTilt=separation(a, baseline), residual=separation(a, g),
                        accel=a, gyro=result["gyro_dps"], mag=[round(n*.3, 2) for n in v[18:21]] if mag_ok else None,
                        anorm=norm(a), gyroSpeed=norm(result["gyro_corrected_dps"]))
        self.latest = dict(seq=seq, status=status, mm=mm if range_ok else None,
                           rangeSeq=rseq, pose=pose, mag=[round(n*.3, 2) for n in v[18:21]] if mag_ok else None,
                           errors=sum(v[21:24]), rangeAge=max(0, (emit-range_us)/1000) if range_us else None)
        if now-self.last_trace >= .085:
            self.trace.append((now, self.latest["mm"], pose["tilt"] if pose else None,
                               pose["accelTilt"] if pose else None))
            self.last_trace = now
        self.collect_point(now, pose, new_range, range_ok, mm)

    def collect_point(self, now, pose, new_range, range_ok, mm):
        t = self.test
        if not t:
            return
        if t["kind"] == "angle":
            if pose and self.zero_q and abs(pose["anorm"]-1) < .12 and pose["gyroSpeed"] < 3:
                t["values"].append(pose["tilt"])
        elif range_ok and new_range:
            t["values"].append(mm)
        if now-t["start"] < 2:
            return
        values = t["values"]
        if len(values) >= 20:
            median = stats.median(values)
            self.results.append(dict(kind=t["kind"], reference=t["ref"], median=median,
                                     error=median-t["ref"], sd=stats.pstdev(values), n=len(values),
                                     source=self.mode, at=time.strftime("%H:%M:%S")))
            self.results = self.results[-50:]
            self.note = "对照结果已记录"
        else:
            self.note = "有效样本不足，请放稳模块、对准靶板后重试"
        self.test = None

    def state(self, now):
        age = now-self.last_rx if self.last_rx else None
        if self.test and now-self.test["start"] > 3:
            self.test = None
            self.note = "采样中断，请恢复连接后重试"
        online = age is not None and age < 1.0
        fresh = online and age <= FRESH
        data = dict(self.latest)
        if not fresh or now-self.last_imu > FRESH:
            data["pose"] = None
        if not fresh or now-self.last_range > FRESH:
            data["mm"] = None
        if not fresh:
            data["mag"] = None
        span = self.rates[-1]-self.rates[0] if len(self.rates)>1 else 0
        return dict(mode=self.mode, peer=self.peer, boot=self.boot, online=online, fresh=fresh,
                    ageMs=round(age*1000) if age is not None else None,
                    hz=(len(self.rates)-1)/span if fresh and span>0 else 0,
                    missing=self.missing, duplicates=self.duplicates, malformed=self.malformed,
                    detail=self.message, data=data, zero=self.zero_q is not None, base=self.base_range,
                    cal=self.motion.calibration_state(), note=self.note, busy=bool(self.test), results=self.results,
                    trace=[[round(t-now,2),r,f,a] for t,r,f,a in self.trace if t>=now-12])

    def action(self, data):
        now = time.monotonic()
        name = data.get("action")
        if now-self.last_rx > FRESH:
            raise ValueError("请先连接实时设备")
        if self.test or self.motion.calibration is not None:
            raise ValueError("正在采样，请稍候")
        if name == "calibrate":
            if now-self.last_imu > FRESH or not self.latest.get("pose"):
                raise ValueError("没有新鲜的 IMU 数据")
            self.motion.start_calibration()
            self.note = "保持模块静止约 3 秒"
        elif name == "zero_range":
            values = [v for t,v in self.ranges if t >= now-1]
            if self.latest.get("mm") is None or len(values)<12 or now-self.last_range > FRESH:
                raise ValueError("请对准固定靶面并保持一秒")
            self.base_range = stats.median(values)
            self.note = "已保存测距零点"
        elif name == "sample":
            kind, ref = data["kind"], float(data["reference"])
            if kind not in ("range","angle") or not math.isfinite(ref) or ref<0 or (kind=="angle" and ref>180):
                raise ValueError("参考距离应为非负值，参考倾角范围为 0–180°")
            if kind=="angle" and (not self.zero_q or not self.latest.get("pose")):
                raise ValueError("请先在基准姿态下静置回零")
            if kind=="range" and self.latest.get("mm") is None:
                raise ValueError("当前测距无效，请对准靶面")
            self.test = dict(kind=kind,ref=ref,start=now,values=[])
            self.note = "参考点采样中，请保持 2 秒"
        else:
            raise ValueError("未知操作")


def usb_reader(instrument):
    port = instrument.port
    if port == "auto":
        ports = [p.device for p in list_ports.comports() if p.vid is not None]
        if len(ports) == 1:
            port = ports[0]
        else:
            raise OSError("等待 ESP32 USB 串口" if not ports else "多个 USB 串口，请用 --port 指定")
    connection = serial.Serial(None,115200,timeout=.2)
    connection.dtr = connection.rts = False
    connection.port = port
    connection.open()
    with connection:
        with instrument.lock:
            instrument.peer, instrument.message = port, "等待联合测试固件数据"
        while True:
            line = connection.readline(512)
            if line:
                with instrument.lock:
                    instrument.ingest(line,time.monotonic())


def acquire(inst):
    while True:
        try:
            usb_reader(inst)
        except (OSError, serial.SerialException) as exc:
            with inst.lock:
                inst.message = str(exc)
            time.sleep(.6)


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("--port",default="auto")
    cli.add_argument("--http",type=int,default=8876)
    args=cli.parse_args()
    inst=Instrument(args.port)
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*_): pass
        def reply(self, status, data, content_type="application/json"):
            if content_type=="application/json":
                data=json.dumps(data,ensure_ascii=False,allow_nan=False).encode()
            self.send_response(status)
            self.send_header("Content-Type",content_type)
            self.send_header("Content-Length",str(len(data)))
            self.send_header("Cache-Control","no-store")
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError,ConnectionResetError):
                pass
        def do_GET(self):
            path = unquote(urlsplit(self.path).path)
            if path.startswith("/play/"):
                root = (HERE.parent / "docs").resolve()
                relative = path[len("/play/"):] or "index.html"
                file = (root / relative).resolve()
                if (root not in file.parents or any(part.startswith(".") for part in Path(relative).parts)
                        or not file.is_file()):
                    return self.reply(404, {})
                mime = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
                return self.reply(200, file.read_bytes(), mime)
            if self.path=="/api/state":
                with inst.lock: state=inst.state(time.monotonic())
                self.reply(200,state)
            elif self.path=="/api/identity":
                self.reply(200,{"app":"moce-sphere-bench"})
            elif self.path in ("/","/index.html","/app.js","/style.css"):
                f=HERE/"dist"/(self.path[1:] or "index.html")
                self.reply(200,f.read_bytes(),(mimetypes.guess_type(f.name)[0] or "text/plain")+"; charset=utf-8")
            else: self.reply(404,{})
        def do_POST(self):
            if self.path!="/api/action": return self.reply(404,{})
            # Browser controls are local and same-origin.
            if self.headers.get("Content-Type","").split(";")[0]!="application/json":
                return self.reply(415,{})
            if self.headers.get("Origin") not in (None,"http://"+self.headers.get("Host","")):
                return self.reply(403,{})
            try:
                size=int(self.headers.get("Content-Length",0))
                if not 0 < size < 1024: raise ValueError("请求大小无效")
                data=json.loads(self.rfile.read(size))
                with inst.lock: inst.action(data)
                self.reply(200,{"ok":True})
            except (ValueError,TypeError,KeyError) as exc:
                self.reply(400,{"error":str(exc)})
    http=ThreadingHTTPServer(("127.0.0.1",args.http),Handler)
    threading.Thread(target=acquire,args=(inst,),daemon=True).start()
    print(f"http://127.0.0.1:{args.http}",flush=True)
    http.serve_forever()

if __name__=="__main__":
    main()
