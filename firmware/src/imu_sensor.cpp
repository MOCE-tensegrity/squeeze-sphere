#include <Arduino.h>
#include <Wire.h>
#include <esp_timer.h>
#include "imu_sensor.h"

// Live board evidence: SDA21/SCL22, 0x6A WHO(0x0F)=0x6A, 0x0E WHO(0)=0x10.
// ID 0x6A is shared by multiple compatible LSM6 variants; exact suffix unknown.
static constexpr uint8_t AG=0x6A, MAG=0x0E;
static bool ready=false, magValid=false;
static uint32_t readErrors=0, magErrors=0, magSequence=0, previousMagSequence=0;
static int16_t magnetic[3]={0,0,0};
static uint64_t magTime=0, nextMag=0, lastTrigger=0;
static uint64_t us() { return esp_timer_get_time(); }
static int16_t le16(const uint8_t *p) { return static_cast<int16_t>(uint16_t(p[0]) | uint16_t(p[1])<<8); }
static bool rd(uint8_t address,uint8_t reg,uint8_t *data,uint8_t n) {
    Wire.beginTransmission(address); Wire.write(reg);
    if (Wire.endTransmission(false)!=0) return false;
    if (Wire.requestFrom(address,n,(uint8_t)true)!=n) return false;
    for(uint8_t i=0;i<n;++i) data[i]=Wire.read();
    return true;
}
static bool wr(uint8_t address,uint8_t reg,uint8_t value) {
    Wire.beginTransmission(address); Wire.write(reg); Wire.write(value);
    return Wire.endTransmission()==0;
}
static bool checkedWrite(uint8_t address,uint8_t reg,uint8_t value) {
    uint8_t v=0;
    return wr(address,reg,value) && rd(address,reg,&v,1) && v==value;
}
static bool trigger() {
    if (!wr(MAG,0x0A,0x01)) { ++magErrors; magValid=false; return false; }
    lastTrigger=us(); nextMag=lastTrigger+10000;
    return true;
}

bool imuBegin() {
    ready=false;
    if (!Wire.begin(21,22,100000)) return false;
    Wire.setTimeOut(15);
    uint8_t agId=0,magId=0;
    if (!rd(AG,0x0F,&agId,1) || !rd(MAG,0x00,&magId,1)) {
        Serial.println("IMU,INIT_FAILED,I2C_READ"); return false;
    }
    Serial.printf("IMU,ID,AG_ADDR=0x6A,AG_ID=0x%02X,MAG_ADDR=0x0E,MAG_ID=0x%02X\n",agId,magId);
    if (agId!=0x6A || magId!=0x10) {
        Serial.println("IMU,INIT_FAILED,ID_MISMATCH"); return false;
    }
    if (!wr(AG,0x12,0x01) || !wr(MAG,0x0B,0x01)) return false;
    delay(15);
    uint8_t control=1;
    uint32_t start=millis();
    do {
        if (!rd(AG,0x12,&control,1)) return false;
        if (!(control&1)) break;
        delay(1);
    } while (millis()-start<100);
    if (control&1) return false;
    // 104 Hz, +-8 g (0.244 mg/LSB), +-1000 dps (35 mdps/LSB).
    // BDU=1, auto increment=1, little endian; FIFO remains bypassed.
    if (!checkedWrite(AG,0x12,0x44) || !checkedWrite(AG,0x10,0x4C) ||
        !checkedWrite(AG,0x11,0x48) || !checkedWrite(MAG,0x41,0x24) ||
        !checkedWrite(MAG,0x42,0xC0)) {
        Serial.println("IMU,INIT_FAILED,CONFIG_READBACK"); return false;
    }
    delay(40);
    ready=trigger();
    Serial.printf("IMU,%s,SDA=21,SCL=22,AG=104Hz_8g_1000dps,MAG=single_shot_100Hz_target\n",
                  ready?"READY":"INIT_FAILED");
    Serial.println("IMU,UNITS,accel_raw*0.000244=g,gyro_raw*0.035=dps,mag_raw*0.3=uT");
    return ready;
}

void imuPollMag() {
    if (!ready || us()<nextMag) return;
    uint8_t status=0;
    if (!rd(MAG,0x02,&status,1)) {
        ++magErrors; magValid=false; trigger(); nextMag=us()+10000; return;
    }
    if (!(status&1)) {
        if (us()-lastTrigger>30000) { ++magErrors; magValid=false; trigger(); }
        nextMag=us()+1000; return;
    }
    uint8_t data[7]; // XYZ (6 bytes) plus status 2 to complete a read cycle.
    if (!rd(MAG,0x03,data,7)) {
        ++magErrors; magValid=false;
    } else {
        for (int i=0;i<3;++i) magnetic[i]=le16(data+i*2);
        magTime=us();
        // Native magnetometer axes; no undocumented rotation or calibration.
        magValid=abs((int)magnetic[0])<=5334 && abs((int)magnetic[1])<=5334 && abs((int)magnetic[2])<=8334;
        if (!magValid) ++magErrors;
        ++magSequence;
    }
    trigger();
}

bool imuRead(ImuFrame &frame) {
    if (!ready) { ++readErrors; return false; }
    frame.readStartUs=us();
    uint8_t status=0,data[12];
    if (!rd(AG,0x1E,&status,1) || !rd(AG,0x22,data,12)) { ++readErrors; return false; }
    frame.readEndUs=us();
    frame.agFresh=(status&3)==3;
    frame.clipped=false;
    for (int i=0;i<3;++i) {
        frame.gyro[i]=le16(data+i*2);
        frame.accel[i]=le16(data+6+i*2);
        frame.mag[i]=magnetic[i];
        if (abs((int)frame.gyro[i])>=32700 || abs((int)frame.accel[i])>=32700) frame.clipped=true;
    }
    frame.magReadUs=magTime;
    frame.magValid=magValid && magTime && frame.readEndUs-magTime<50000;
    frame.magFresh=frame.magValid && magSequence!=previousMagSequence;
    previousMagSequence=magSequence;
    return true;
}

uint32_t imuReadErrors(){return readErrors;}
uint32_t imuMagErrors(){return magErrors;}
void imuFormat(const ImuFrame &f,char *out,size_t n) {
    // 17 semicolon fields. Raw values preserve the complete sensor observations.
    snprintf(out,n,"%llu;%llu;%llu;%d;%d;%d;%d;%d;%d;%d;%d;%d;%u;%u;%u;%u;LSM6_ID6A_IST8310",
             (unsigned long long)f.readStartUs,(unsigned long long)f.readEndUs,(unsigned long long)f.magReadUs,
             f.accel[0],f.accel[1],f.accel[2],f.gyro[0],f.gyro[1],f.gyro[2],
             f.mag[0],f.mag[1],f.mag[2],f.magValid,f.magFresh,f.agFresh,f.clipped);
}
