#include <Arduino.h>
#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
#include <atomic>
#include <esp_timer.h>
#include <vl53l4cd_class.h>
#include "imu_sensor.h"

VL53L4CD rangeSensor(&Wire, -1);
constexpr uint32_t frameIntervalUs = 33333;
uint32_t bootId, seq, nextFrame, lastRangePoll, rangeSeq, rangeErrors;
uint64_t rangeUs;
int distanceMm = -1, rangeStatus = -1;
bool imuOnline, rangeOnline;

constexpr char serviceId[] = "5c4e0001-5efb-4f3a-8ed9-6c7d0d0a0198";
constexpr char motionId[]  = "5c4e0002-5efb-4f3a-8ed9-6c7d0d0a0198";
constexpr char magnetId[]  = "5c4e0003-5efb-4f3a-8ed9-6c7d0d0a0198";
BLECharacteristic *motionStream, *magnetStream;
std::atomic<bool> connected{false}, advertiseAgain{false};

class SphereCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { connected = true; }
  void onDisconnect(BLEServer *) override {
    connected = false;
    advertiseAgain = true;
  }
};

void setupBluetooth() {
  BLEDevice::init("MOCE-Sphere");
  auto *server = BLEDevice::createServer();
  static SphereCallbacks callbacks;
  server->setCallbacks(&callbacks);
  auto *service = server->createService(serviceId);
  motionStream = service->createCharacteristic(motionId, BLECharacteristic::PROPERTY_NOTIFY);
  magnetStream = service->createCharacteristic(magnetId, BLECharacteristic::PROPERTY_NOTIFY);
  motionStream->addDescriptor(new BLE2902());
  magnetStream->addDescriptor(new BLE2902());
  service->start();
  auto *advertising = BLEDevice::getAdvertising();
  BLEAdvertisementData primary, scanResponse;
  primary.setFlags(0x06);
  primary.setCompleteServices(BLEUUID(serviceId));
  scanResponse.setName("MOCE-Sphere");
  advertising->setAdvertisementData(primary);
  advertising->setScanResponseData(scanResponse);
  advertising->start();
}

// The complete motion notification fits the default ATT payload (20 bytes).
// Integers are little-endian on ESP32; the browser reads them with DataView.
void publishBluetooth(const ImuFrame &f, bool imuOK, uint64_t nowUs) {
  if (!connected) return;
  const bool rangeOK = rangeStatus == 0 && distanceMm >= 0 && rangeUs && nowUs - rangeUs <= 250000;
  const bool accelGyroOK = imuOK && f.agFresh && !f.clipped && f.readEndUs && nowUs - f.readEndUs <= 250000;
  uint8_t packet[20]{};
  packet[0] = 0x10 | (accelGyroOK ? 1 : 0) | (rangeOK ? 2 : 0);
  packet[1] = static_cast<uint8_t>(seq);
  const uint32_t ms = static_cast<uint32_t>(nowUs / 1000);
  const uint16_t mm = rangeOK ? distanceMm : UINT16_MAX;
  memcpy(packet + 2, &ms, 4);
  memcpy(packet + 6, &mm, 2);
  memcpy(packet + 8, f.accel, 6);
  memcpy(packet + 14, f.gyro, 6);
  motionStream->setValue(packet, sizeof(packet));
  motionStream->notify();
  if (f.magValid && f.magFresh && f.magReadUs && nowUs - f.magReadUs <= 250000) {
    uint8_t mag[12] = {0x10, packet[1]};
    uint32_t magMs = static_cast<uint32_t>(f.magReadUs / 1000);
    memcpy(mag + 2, &magMs, 4);
    memcpy(mag + 6, f.mag, 6);
    magnetStream->setValue(mag, sizeof(mag));
    magnetStream->notify();
  }
}

void pollRange() {
  if (!rangeOnline || micros() - lastRangePoll < 2500) return;
  lastRangePoll = micros();
  uint8_t ready = 0;
  int error = rangeSensor.VL53L4CD_CheckForDataReady(&ready);
  if (error) { ++rangeErrors; return; }
  if (!ready) return;
  VL53L4CD_Result_t data{};
  error = rangeSensor.VL53L4CD_GetResult(&data);
  int cleared = rangeSensor.VL53L4CD_ClearInterrupt();
  if (error || cleared) { ++rangeErrors; rangeStatus = -1; distanceMm = -1; return; }
  ++rangeSeq;
  rangeUs = esp_timer_get_time();
  rangeStatus = data.range_status;
  distanceMm = rangeStatus == 0 ? data.distance_mm : -1;
}

void setup() {
  Serial.begin(115200);
  bootId = esp_random();
  Serial.printf("BOOT,SPHERE_BENCH_V1,%08lX\n", (unsigned long)bootId);
  imuOnline = imuBegin();
  rangeSensor.begin();
  uint16_t id = 0;
  int error = rangeSensor.VL53L4CD_GetSensorId(&id);
  if (!error && id == 0xEBAA) {
    error = rangeSensor.InitSensor();
    if (!error) error = rangeSensor.VL53L4CD_SetRangeTiming(30, 0);
    if (!error) error = rangeSensor.VL53L4CD_StartRanging();
    rangeOnline = !error;
  }
  Serial.printf("TOF,ID=%04X,ready=%d,driver_rc=%d,budget_ms=30\n", id, rangeOnline, error);
  setupBluetooth();
  nextFrame = micros();
}

void loop() {
  if (advertiseAgain.exchange(false)) BLEDevice::startAdvertising();
  if (imuOnline) imuPollMag();
  pollRange();
  uint32_t now = micros();
  if ((int32_t)(now - nextFrame) < 0) { delay(1); return; }
  nextFrame += frameIntervalUs;
  if ((int32_t)(now - nextFrame) >= 0) nextFrame = now + frameIntervalUs;
  ImuFrame f{};
  bool ok = imuOnline && imuRead(f);
  const uint64_t emitUs = esp_timer_get_time();
  char line[300];
  // boot, frame, host-independent times, fresh measurements, raw IMU and I2C error counters
  int n = snprintf(line, sizeof(line),
    "FRAME,%08lX,%lu,%llu,%llu,%llu,%lu,%llu,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%d,%lu,%lu,%lu",
    (unsigned long)bootId,(unsigned long)++seq,(unsigned long long)emitUs,
    (unsigned long long)f.readEndUs,(unsigned long long)f.magReadUs,(unsigned long)rangeSeq,
    (unsigned long long)rangeUs,rangeStatus,distanceMm,ok,f.agFresh,f.magValid,f.magFresh,
    f.accel[0],f.accel[1],f.accel[2],f.gyro[0],f.gyro[1],f.gyro[2],f.mag[0],f.mag[1],f.mag[2],
    (unsigned long)imuReadErrors(),(unsigned long)imuMagErrors(),(unsigned long)rangeErrors);
  if (n <= 0 || n >= (int)sizeof(line)) return;
  Serial.println(line);
  publishBluetooth(f, ok, emitUs);
}
