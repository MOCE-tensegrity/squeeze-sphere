"""IMU protocol and short-term visualization estimates. Standard library only.
Coordinates: right-handed, world Z up; quaternion [w,x,y,z] rotates body to world.
Translation is unaided double integration, not a measured/ground-truth position.
"""
import math
import statistics

G = 9.80665
DEG = math.pi / 180


def norm(v):
    return math.sqrt(sum(x*x for x in v))


def unit(v):
    n = norm(v)
    return [x/n for x in v] if n > 1e-12 else list(v)


def mul(a, b):
    w,x,y,z = a; W,X,Y,Z = b
    return [w*W-x*X-y*Y-z*Z, w*X+x*W+y*Z-z*Y,
            w*Y-x*Z+y*W+z*X, w*Z+x*Y-y*X+z*W]


def conjugate(q):
    return [q[0], -q[1], -q[2], -q[3]]


def rotate(q, v):
    return mul(mul(q, [0]+list(v)), conjugate(q))[1:]


def euler_q(roll, pitch, yaw):
    cr,sr = math.cos(roll/2),math.sin(roll/2)
    cp,sp = math.cos(pitch/2),math.sin(pitch/2)
    cy,sy = math.cos(yaw/2),math.sin(yaw/2)
    return [cr*cp*cy+sr*sp*sy, sr*cp*cy-cr*sp*sy,
            cr*sp*cy+sr*cp*sy, cr*cp*sy-sr*sp*cy]


def tilt_q(a):
    return euler_q(math.atan2(a[1], a[2]), math.atan2(-a[0], math.hypot(a[1],a[2])), 0)


def angles(q):
    w,x,y,z=q
    return [math.atan2(2*(w*x+y*z),1-2*(x*x+y*y))/DEG,
            math.asin(max(-1,min(1,2*(w*y-z*x))))/DEG,
            math.atan2(2*(w*z+x*y),1-2*(y*y+z*z))/DEG]


def parse_frame(line):
    """Strictly reject concatenated/truncated/overflowed frames; never invent data."""
    parts=line.split(',')
    if len(parts)!=10 or parts[0]!='IMU':
        raise ValueError('帧字段不完整')
    try:
        if any(not p or p.strip()!=p or not p.lstrip('-').isdigit() for p in parts[1:]):
            raise ValueError()
        v=list(map(int,parts[1:]))
    except ValueError:
        raise ValueError('帧包含非整数')
    if not 0<=v[0]<=0xffffffff or not 0<=v[1]<=4294967 or any(not -32768<=x<=32767 for x in v[2:]):
        raise ValueError('帧数值越界')
    return {'seq':v[0], 'device_ms':v[1], 'raw_accel':v[2:5], 'raw_gyro':v[5:8], 'raw_temp':v[8]}


class Motion:
    def __init__(self):
        self.q=None; self.bias=[0.,0.,0.]; self.gravity=G
        self.last_ms=None; self.last_seq=None
        self.position=[0.,0.,0.]; self.velocity=[0.,0.,0.]; self.last_linear=[0.,0.,0.]
        self.accel_scale=16384.; self.gyro_scale=131.
        self.calibrated=False; self.calibration=None; self.calibration_message='先静止校准，改善姿态与零偏'
        self.still_duration=0.

    def reset_translation(self):
        self.position=[0.,0.,0.]; self.velocity=[0.,0.,0.]; self.last_linear=[0.,0.,0.]

    def start_calibration(self):
        self.calibration=[]; self.calibration_message='请保持 IMU 静止 3 秒'

    def calibration_state(self):
        progress=0
        if self.calibration and len(self.calibration)>1:
            progress=min(1,(self.calibration[-1][0]-self.calibration[0][0])/3000)
        return {'active':self.calibration is not None, 'progress':progress,
                'calibrated':self.calibrated, 'message':self.calibration_message,
                'gyro_bias_dps':list(self.bias), 'gravity_reference_m_s2':self.gravity}

    def calibration_feed(self, ms, a, gyro, flags):
        if self.calibration is None: return
        if flags:
            self.calibration=None; self.calibration_message='校准中断：数据不连续或超量程，请重新静止校准'; return
        self.calibration.append((ms,a,gyro))
        if ms-self.calibration[0][0]<3000: return
        rows=self.calibration; self.calibration=None
        mean_a=[statistics.mean(r[1][i] for r in rows) for i in range(3)]
        mean_g=[statistics.mean(r[2][i] for r in rows) for i in range(3)]
        std_a=norm([statistics.pstdev(r[1][i] for r in rows) for i in range(3)])
        std_g=norm([statistics.pstdev(r[2][i] for r in rows) for i in range(3)])
        if len(rows)<15 or std_a>0.035 or std_g>1.5 or norm(mean_g)>15 or not 0.85<norm(mean_a)<1.15:
            self.calibration_message='检测到移动或读数异常，请放稳后重新校准'; return
        self.bias=mean_g; self.gravity=norm(mean_a)*G; self.q=tilt_q(mean_a)
        self.calibrated=True; self.reset_translation()
        self.calibration_message='校准完成 · 偏航以本次起始方向为参考'

    def update(self, row):
        flags=list(row.get('sensor_flags',[])); seq=row['seq']; ms=row['device_ms']; reset=False; dt=0.
        if self.last_seq is not None:
            delta=(seq-self.last_seq)&0xffffffff
            if delta==0: raise ValueError('重复序号')
            if delta>0x7fffffff:
                reset=True; flags.append('device_reset')
            elif delta>1: flags.append('sequence_gap')
            delta_ms=ms-self.last_ms
            if delta_ms<0 and self.last_ms>4200000 and ms<100000 and not reset and row.get('clock')!='esp_timer_64_us':
                delta_ms+=4294967.296
            if delta_ms<=0 and not reset: flags.append('timestamp_discontinuity')
            if delta_ms>500 and not reset: flags.append('time_gap')
            dt=delta_ms/1000 if 0<delta_ms<=500 and not reset else 0.
        if reset:
            self.q=None; self.reset_translation(); self.calibrated=False
            self.bias=[0.,0.,0.]; self.gravity=G
            self.calibration=None; self.calibration_message='设备重新启动，请重新校准'
        if any(abs(x)>=32760 for x in row['raw_accel']): flags.append('accel_clipping')
        if any(abs(x)>=32760 for x in row['raw_gyro']): flags.append('gyro_clipping')
        a=[x/self.accel_scale for x in row['raw_accel']]
        gyro=[x/self.gyro_scale for x in row['raw_gyro']]
        self.calibration_feed(ms,a,gyro,flags)
        if self.q is None: self.q=tilt_q(a) if norm(a)>0.1 else [1.,0.,0.,0.]
        corrected=[gyro[i]-self.bias[i] for i in range(3)]
        omega=[x*DEG for x in corrected]
        # Gravity correction only when acceleration magnitude is near the calibrated gravity.
        if abs(norm(a)*G-self.gravity)<0.12*G and not any('clipping' in x for x in flags):
            measured=unit(a); predicted=rotate(conjugate(self.q),[0,0,1])
            cross=[measured[1]*predicted[2]-measured[2]*predicted[1],
                   measured[2]*predicted[0]-measured[0]*predicted[2],
                   measured[0]*predicted[1]-measured[1]*predicted[0]]
            omega=[omega[i]+1.2*cross[i] for i in range(3)]
        if dt and 'sensor_stale' not in flags:
            qdot=mul(self.q,[0]+omega)
            self.q=unit([self.q[i]+qdot[i]*dt/2 for i in range(4)])
        linear=rotate(self.q,[x*G for x in a]); linear[2]-=self.gravity
        still=norm(corrected)<1.8 and abs(norm(a)*G-self.gravity)<0.035*G
        self.still_duration=self.still_duration+dt if still else 0.
        position_enabled=self.calibrated and self.calibration is None
        if not position_enabled:
            # An uncompensated gyro bias leaks gravity into translation. Do not
            # accumulate a plausible-looking but meaningless uncalibrated path.
            self.reset_translation()
        elif dt and not any('clipping' in f for f in flags) and not any(f in flags for f in ['sequence_gap','time_gap','timestamp_discontinuity','sensor_stale']):
            if self.still_duration>=0.4:
                self.velocity=[0.,0.,0.]
            else:
                for i in range(3):
                    v=self.velocity[i]+0.5*(self.last_linear[i]+linear[i])*dt
                    self.position[i]+=0.5*(self.velocity[i]+v)*dt
                    self.velocity[i]=v
        else:
            self.velocity=[0.,0.,0.]
        self.last_linear=linear; self.last_ms=ms; self.last_seq=seq
        if not self.calibrated: flags.append('uncalibrated')
        return {**row,'dt_s':dt,'accel_g':a,'gyro_dps':gyro,'gyro_corrected_dps':corrected,
                'quaternion_wxyz':list(self.q),'euler_deg':angles(self.q),
                'linear_accel_world_m_s2':linear,'estimated_position_m':list(self.position),
                'position_estimate_enabled':position_enabled,
                'stationary_heuristic':self.still_duration>=0.4,'flags':flags}
