#pragma once
#include <Arduino.h>
struct ImuFrame {
    uint64_t readStartUs, readEndUs, magReadUs;
    int16_t accel[3], gyro[3], mag[3];
    bool magValid, magFresh, agFresh, clipped;
};
bool imuBegin();
void imuPollMag();
bool imuRead(ImuFrame &frame);
uint32_t imuReadErrors();
uint32_t imuMagErrors();
void imuFormat(const ImuFrame &frame, char *output, size_t length);
