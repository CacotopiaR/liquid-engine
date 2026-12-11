---
description: 执行 Android 构建检查、ADB 模拟器部署、吧台断网离线测试与暗光 UI 巡检
---

# 工作流：安卓端构建与吧台实战场景巡检 (`/verify-android`)

在前端与原生层代码变更后，由**独立验收 Agent** 通过终端与 ADB 工具执行端到端闭环验证：

## 关卡 1：构建与打包零报错

1. 按 `docs/BUILD-APK.md` 在纯 ASCII 镜像目录执行 Metro JS 预打包与 Gradle 构建（`gradlew.bat assembleRelease --no-daemon` 或 `assembleDebug`）。
2. 运行 `python scripts/verify-apk-content.py <apk>`、`aapt dump badging` 与 `apksigner verify --verbose --print-certs`，确认有效 APK、证书一致且无权限冲突。

## 关卡 2：ADB 模拟器安装与吧台断网离线测试

1. 检查在线模拟器/真机设备：`adb devices`。
2. 仅在用户明确要求安装测试包时执行覆盖安装：`adb install -r <apk>`。
3. **模拟吧台地下室断网环境**：
   ```bash
   adb shell svc wifi disable
   adb shell svc data disable
   ```
4. 启动应用并验证离线核心链路：本地原料库秒开检索 -> 风味搭配推荐计算 -> 生成 10 份 / 整瓶 Pre-batch 备料清单 -> 进入现代工艺 SOP 分步执行模式。
5. 测试完成后恢复网络：
   ```bash
   adb shell svc wifi enable
   adb shell svc data enable
   ```

## 关卡 3：暗光视觉与防息屏自检

1. 截取核心页面屏幕快照（配方详情、Pre-batch 计算器、SOP 执行页）：`adb exec-out screencap -p > test_screen.png`。
2. 检查截图确认：暗色模式无高亮刺眼白底区块、数字无换行跳动、底部核心按钮热区 ≥ 48dp 且未与系统导航栏重叠。
3. 通过 `adb shell dumpsys window | grep KEEP_SCREEN_ON` / `adb shell dumpsys power` 确认进入 Pre-batch 或 SOP 执行模式时 `FLAG_KEEP_SCREEN_ON` 已激活，退出后已正常释放。
