# Squeeze Sphere · 张拉整体捏捏球

把手掌放到三角顶板上，轻压、按住、左右揉。底板上的激光测量顶底间距，顶板上的九轴 IMU 测量倾斜。ESP32 通过 **USB 或低功耗蓝牙（BLE）** 把动作传给浏览器，屏幕上的水晶球随手变扁、歪向一侧，松手后回弹。也可以切换到「摸摸头」或「摸摸背」，用同一个实物和小狗 Momo 互动。

**[打开水晶球网页](https://moce-tensegrity.github.io/squeeze-sphere/#ball)** · [打开小狗](https://moce-tensegrity.github.io/squeeze-sphere/#face) · [下载完整源码 ZIP](https://github.com/MOCE-tensegrity/squeeze-sphere/archive/refs/tags/v0.1.0.zip)

> [!WARNING]
> **电池供电曾产生烧焦气味，原因尚未查明。请停用电池。** 有过异味的板子、线束和电池先断电，排查并排除故障后再用。推荐的测试电源是 **USB 下载器提供的稳压 3.3 V 输出**，须确认主板供电脚兼容 3.3 V，且下载器能提供整机所需电流。USB 口的 5 V（VBUS）不能直连 3V3。蓝牙测试也可以保留这根 USB 线供电。

![手掌从顶部按压六杆二十四索球形张拉整体](robot/figures/interaction.png)

实物的 6 根刚性杆分成 3 对，24 条弹性拉索连接 12 个杆端。手掌按住的三角顶板和对面的底部安装板随结构变形而靠近。网页把两板间距的缩短映射为水晶球的压扁量。

## 已有装好固件的机器人

1. 断电接好两路传感器。顶板装九轴 IMU，底板装激光和 I²C 转接板。激光窗口朝上，对准顶板底面的实心靶面。按上述方式供电，底板水平放稳。[装配图和接线表](robot/README.md)
2. 用桌面 Chrome 打开[水晶球网页](https://moce-tensegrity.github.io/squeeze-sphere/#ball)，点右上角 **「连接机器人」**，选择一种连接。

   | 方式 | 在浏览器中选择 | 硬件连接 |
   | --- | --- | --- |
   | 蓝牙 | 「连接蓝牙」→ `MOCE-Sphere` → 确认 | 主板需持续供电。电脑可保持原有网络。 |
   | USB | 「连接 USB」→ ESP USB Bridge 或对应 USB 串口 → 确认 | 电脑用数据线接下载器，下载器接主板 ISP。先关闭占用这个串口的测试台或串口监视器。 |
3. 在面板的「激光安装方式」选 **「沿固定压缩轴测距」**，对应本项目底板向上测距的布局。自然松手，点 **「松手回零」**，保持静止 3 秒。右上角显示「已回零」后开始玩。重新连接后再次回零。
4. 顶板尽量保持水平，向下压、保持两秒，再松开。应看到球顶下降、两侧鼓起，然后回弹。左右倾斜时球顶应向对应侧偏。再打开连接面板，可以同时核对「顶部下压」的毫米数以及左右、前后倾角。

没有机器人也可以打开网页看三个场景。要看到由手上动作驱动的变化，需要收到实物的有效传感器数据。网页的连接按钮会随浏览器支持情况启用。[Web Bluetooth](https://developer.chrome.com/docs/capabilities/bluetooth) · [Web Serial](https://developer.chrome.com/docs/capabilities/serial)

## 自己搭一套

| 你要做的事 | 从这里开始 |
| --- | --- |
| 准备零件，安装顶板与底板器件，核对 ISP 和 I²C 接线 | [机器人与接线](robot/README.md) |
| 给空白 ESP32-WROOM-32E 编译并烧录完整固件 | [固件与首次烧录](firmware/README.md) |
| 在电脑上看原始毫米数、三维姿态，用尺和斜面做对照 | [USB 测试台](bench/README.md) |
| 修改水晶球、小狗、校准或输入映射 | [网页源码](docs/) · [输入映射](docs/top-input.js) · [回归测试](tests/) |

![原型照片。左图青色轮廓标出顶板上的九轴 IMU，右图蓝色标出底板上的激光模块，橙色标出 I²C 转接板](robot/figures/assembly.png)

## 验证到了哪一步

在 MOCE ESP32 Controller V1 上，完整固件已写入并通过四个区域的芯片端校验。Mac 收到的 76 个连续蓝牙动作包均能按序号和设备时间与 USB 对上。关闭串口、保留 USB 供电后，蓝牙单独以约 30 Hz 收到 75 帧。

此前在另一块主控上已取得装机后的有效 IMU 与激光 USB 数据。新主板首次无线测试时，两路传感器的有效帧数均为 0。复现时请先在测试台看到随动作变化的角度和毫米数，再进行整机互动验收。电池供电尚未通过验证。

## 本地运行与 Pages

下载并解压源码，在仓库根目录运行以下命令。Python 3 启动的服务仅在本机提供静态网页。

```sh
python3 -m http.server 8877 --bind 127.0.0.1 --directory docs
```

Windows 可将 `python3` 换成 `py -3`。用 Chrome 打开[本机水晶球](http://127.0.0.1:8877/#ball)。终端按 `Ctrl+C` 停止服务。传感器数据在浏览器本地处理。

本仓库的 Pages 来源为 `main` 分支的 `/docs`。复用到自己的仓库时，在 **Settings → Pages → Deploy from a branch** 选 `main` 和 `/docs`。页面资源使用相对路径，可放在仓库名子路径下。运行浏览器输入与形变的回归测试使用 Node.js 22，在根目录执行 `node --test tests/sphere-input.mjs tests/top-load.mjs`。

## 许可

项目原创源码、文档和配图采用 [MIT](LICENSE)。随附的 ST VL53L4CD 驱动保留其[原始许可](firmware/lib/VL53L4CD/LICENSE.md)。揉压图中的骨架由节点和连接表投影绘制，手部为辅助生成的插画。器件位置图取自本项目实物照片，去背景后沿模块轮廓标注。
