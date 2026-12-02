# ESP32 联合固件

目标为经典 ESP32-WROOM-32E（样机 4 MB Flash），Arduino 框架与 PlatformIO 平台 `espressif32@6.12.0`。入口为 [main.cpp](src/main.cpp)，九轴驱动位于 [imu_sensor.cpp](src/imu_sensor.cpp)。VL53L4CD 驱动已随源码提供。

## 从下载的源码烧录

先按[装配说明](../robot/README.md)核对供电、I²C 与 ISP 接线。已烧好本固件的机器人可直接打开网页。要给空白板首次烧录，或要用本项目替换已有应用时，使用下列流程。上传会写入引导程序、分区表与应用，已有程序请先按自己的设备备份。

在仓库根目录创建 Python 虚拟环境并激活。macOS / Linux 使用：

```sh
python3 -m venv .venv
source .venv/bin/activate
```

Windows 命令提示符使用：

```bat
py -3 -m venv .venv
.venv\Scripts\activate.bat
```

安装 PlatformIO，列出串口，编译并上传。首次编译需要联网下载 ESP32 工具链。上传前关闭正在占用该串口的测试台或监视器。

```sh
python -m pip install platformio
python -m platformio device list
python -m platformio run -d firmware
python -m platformio run -d firmware -t upload --upload-port PORT
```

将 `PORT` 整体替换为设备列表中的串口，例如 Windows 的 `COM5` 或 macOS 的 `/dev/cu.usbmodem…` 完整设备名。程序不绑定设备 MAC。上传校验成功后复位上电，浏览器选择 BLE 设备 `MOCE-Sphere`，或在 USB 工具中以 115200 波特读取数据。

## 数据与有效性

- USB 每帧为一行 `FRAME` 文本，含启动标识、帧号、微秒时间戳、激光状态及距离、IMU 有效位、原始三轴值和通信错误计数。实现与字段顺序见 [main.cpp](src/main.cpp) 和[网页解码器](../docs/sphere-input.js)。
- BLE 服务 UUID 为 `5c4e0001-5efb-4f3a-8ed9-6c7d0d0a0198`。动作通知把第一段改为 `5c4e0002`，每包 20 字节，小端序。字节 0 的高四位为版本 1，低两位分别表示 IMU、测距有效，字节 1 为循环序号，2–5 为设备毫秒，6–7 为距离 mm，8–13 为三轴加速度原始值，14–19 为三轴角速度原始值。磁场通知使用 `5c4e0003`，每包 12 字节。
- 按压取自激光，左右和前后倾斜由加速度计与陀螺仪融合得到。约 30 Hz 是发送频率；应用应检查各通道有效位。网页把无效通道显示为「—」。
