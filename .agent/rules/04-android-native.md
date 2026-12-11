---
trigger: glob
globs: apps/mobile/android/**, apps/mobile/src/native/**
---

# 安卓原生能力与构建配置规范 (Android Native Rules)

## 1. 吧台高频原生系统能力

- **屏幕常亮（WakeLock / `FLAG_KEEP_SCREEN_ON`）**：
  - 当用户进入“SOP 制作执行模式”或“Pre-batch 批量称重清单页”时，必须自动启用安卓系统级屏幕常亮；退出该页面或完成全部步骤后立即释放，避免吧台备料中途息屏导致湿手反复解锁。
- **本地存储与数据备份**：
  - 用户自建配方/原料库与预调备料单支持一键导出标准 JSON / CSV 文件至安卓本地 `Downloads/LiquidEngine/` 目录（兼容 Android 10+ MediaStore 与旧版外置下载目录），防止卸载或刷机丢失个人研发数据。
- **震动触觉反馈（Haptic Feedback）**：
  - 关键节点（SOP 萃取倒计时结束、称重步骤完成确认、感官絮凝风险警报）触发清晰的短促震动反馈，确保吧台嘈杂音乐环境下无需盯屏也能感知状态变化。

## 2. 构建与兼容性红线

- 最低支持版本：`minSdkVersion` 不低于 24（Android 7.0），目标版本对齐 `targetSdkVersion`（当前 API 35）。
- 严禁在 `AndroidManifest.xml` 中申请与调酒研发无关的敏感权限（如通讯录、精确定位、后台麦克风），仅保留拍照识酒（`CAMERA`）、本地存储读写、震动（`VIBRATE`）与网络权限。
- 严禁执行 `expo prebuild --clean` 覆盖手工维护的原生目录与发布 keystore。
- 所有离线静态原料库与风味图谱种子数据必须打包进 APK Assets，确保首次安装零联网即可完整使用。
