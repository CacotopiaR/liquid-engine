# Android 原生改动登记表（NATIVE-CHANGES）

> 本仓库已锁定为 **Expo Bare 原生工作流**，`apps/mobile/android/` 为手工维护的唯一真源（Single Source of Truth）。**严禁执行 `expo prebuild`（含 `--clean`）**，否则将覆盖本文档登记的全部原生定制逻辑与构建适配。
>
> 任何对 `apps/mobile/android/` 的新增、修改或删除，必须在同一提交中同步更新本登记表。全局约束见 [AGENTS.md](../AGENTS.md)，原生能力规范见 [04-android-native.md](../.agent/rules/04-android-native.md)，命令行打包与排障见 [BUILD-APK.md](./BUILD-APK.md)。

---

## 1. 审计基线与对比依据

- **工程版本**：Expo SDK `~52.0.0`（锁定 `expo@52.0.49`）、React Native `0.76.5`、`expo-build-properties@0.13.2`、`expo-image-picker@~16.0.6`，工作区包名 `@liquid/app`（Android 包名 `app.liquid.engine`）。
- **对比依据**：本地 `node_modules` 不含 `expo-template-bare-minimum`（由 `@expo/cli` 在运行 `prebuild` 时按需拉取），本次差异审计综合以下三项权威依据：
  1. `node_modules` 内已安装插件源码：`expo-build-properties/build/android.js`、`@expo/config-plugins/build/android/*.js`、`@expo/prebuild-config/build/plugins/withDefaultPlugins.js`、`expo-image-picker/plugin/build/withImagePicker.js`；
  2. Expo SDK 52 / React Native 0.76.5 标准 `expo-template-bare-minimum` Android 工程模板约定；
  3. 仓库 Git 提交历史（`20dcc14`、`deffa35`、`aa7e124`、`57c4628`）以及 `docs/BUILD-APK.md`、`scripts/build-apk.ps1`。

---

## 2. 原生定制改动登记表

| 文件 | 改动内容 | 原因 | 能否无损迁回 `app.json` 或 Config Plugin | 备注 |
| --- | --- | --- | --- | --- |
| `apps/mobile/android/app/build.gradle` | 新增 Release 签名外置逻辑（88–152 行）：优先读取环境变量 `LIQUID_KEYSTORE_FILE` / `LIQUID_KEYSTORE_PASSWORD` / `LIQUID_KEY_ALIAS` / `LIQUID_KEY_PASSWORD`，否则回退读取 `apps/mobile/android/keystore.properties`（同时兼容相对 `app/` 与相对 `android/` 的 `storeFile` 路径）；仅在四项齐全且文件存在时注册 `signingConfigs.release`。 | 开源安全合规：将发布签名密钥与口令从 Git 彻底剥离，支持本地文件与 CI 环境变量双通道注入。 | **否**（`app.json` 不管理 Gradle Release 签名；本地/CI 签名依赖 Bare 维护或自定义 Config Plugin） | 配套模板为 `android/keystore.properties.example`；真实 `keystore.properties` 与 `*.keystore` 已由根 `.gitignore` 忽略。 |
| `apps/mobile/android/app/build.gradle` | Release 签名硬防呆守卫（158–170 行、252–300 行）：移除静默回退 `debug.keystore` 逻辑；在 `gradle.taskGraph.whenReady` 中仅拦截含 `Release` 的任务（不影响 `assembleDebug`/`clean`/Gradle sync），缺 Release Keystore 且未传 `-PallowDebugSigning=true` 时直接抛出 `GradleException`。 | 防止漏配 `keystore.properties` 静默产出 debug 签名 Release APK，导致正式设备无法覆盖安装而被迫卸载清库（T0-2）。 | **否**（同上） | 开源贡献者本地调试可运行 `assembleDebug` 或显式传 `-PallowDebugSigning=true`（输出显眼 WARNING，严禁用于生产覆盖安装）。 |
| `apps/mobile/android/app/build.gradle` | `react { root = file("../..") }`（25 行）；末尾禁用 `createBundleReleaseJsAndAssets` 任务（220–224 行）。 | pnpm Monorepo 下 RN Gradle 插件调用 `expo export:embed` 时工作目录落到仓库根而非 `apps/mobile`，导致 `Unable to resolve module ./index.js`；实测仅设 `root` 仍不稳定，改由构建脚本在 `apps/mobile` 目录下预打包 `index.android.bundle` 后交 Gradle 打包。 | **否**（强耦合 pnpm Monorepo 与 `scripts/build-apk.ps1` 预打包链路） | 变更 JS 后必须重新预打包，详见 [BUILD-APK.md](./BUILD-APK.md) §2。 |
| `apps/mobile/android/app/build.gradle` | `defaultConfig.ndk.abiFilters 'arm64-v8a', 'armeabi-v7a'`（104–106 行）。 | 剔除第三方 AAR 携带的模拟器用 `x86` / `x86_64` 原生库，APK 体积由 ~55.6 MB 降至 ~31.2 MB。 | **否**（`expo-build-properties@0.13.2` 无 `abiFilters` 配置项，仅能通过自定义 Config Plugin 修改 `app/build.gradle`） | 与 `gradle.properties` 中 `reactNativeArchitectures` 配合生效。 |
| `apps/mobile/android/app/build.gradle` | 手工维护 `versionCode 14` / `versionName "0.4.0"` 与 `namespace`/`applicationId 'app.liquid.engine'`（124–130 行）。 | Bare 模式下直接走 Gradle 构建，`app.json` 不会自动同步到 `build.gradle`。 | **已在 `app.json` 镜像声明**（Bare 模式下须人工双向同步） | `scripts/build-apk.ps1` 会对 `app.json`、`build.gradle` 及 `aapt dump badging` 产物做三重一致性校验。 |
| `apps/mobile/android/build.gradle` | `buildscript.repositories`（17–19 行）与 `allprojects.repositories`（44–45 行）前置阿里云 Maven 镜像（`google` / `public` / `gradle-plugin`），保留 `google()` 与 `mavenCentral()` 兜底。 | 国内网络直连 Maven Central / Google 易触发 TLS 握手中断（`Remote host terminated the handshake`）。 | **否**（`expo-build-properties` 的 `android.extraMavenRepos` 仅追加到 `allprojects.repositories` 末尾，既不前置也不覆盖 `buildscript.repositories`） | 详见 [BUILD-APK.md](./BUILD-APK.md) §5。 |
| `apps/mobile/android/build.gradle` | `buildscript.ext.kotlinVersion` 默认回退 `'1.9.25'`（9 行），并在 `allprojects.configurations` 中通过 `resolutionStrategy.eachDependency` 强制将全部 `org.jetbrains.kotlin` 依赖钉死至 `rootProject.ext.kotlinVersion`（55–63 行）。 | 部分传递依赖拉取 `kotlin-stdlib` 1.9.24，与 Compose 编译器 1.5.15（要求 Kotlin 1.9.25）冲突导致编译失败。 | **部分**（属性 `android.kotlinVersion` 可迁回 `app.json`；但 `resolutionStrategy` 全局强制锁版本无法由 `expo-build-properties` 生成） | 与 `gradle.properties` 中 `android.kotlinVersion=1.9.25` 构成双保险，详见 [BUILD-APK.md](./BUILD-APK.md) §6。 |
| `apps/mobile/android/build.gradle` | `buildscript.ext` 中 SDK / NDK / BuildTools 默认值：`buildToolsVersion='35.0.0'`、`minSdkVersion=24`、`compileSdkVersion=35`、`targetSdkVersion=34`（回退值）、`ndkVersion="26.1.10909125"`（5–11 行）。 | 贴合 Expo SDK 52 / RN 0.76.5 模板基线；实际编译时 `targetSdkVersion` 由 `gradle.properties` 的 `android.targetSdkVersion=35` 覆盖为 35。 | **是（SDK/BuildTools 已在 `app.json` 配置）**；`ndkVersion` 为 RN 0.76 默认值，`expo-build-properties@0.13.2` 无对应项 | `targetSdkVersion` 实际生效值为 35，符合 `.agent/rules/04-android-native.md` 红线。 |
| `apps/mobile/android/gradle.properties` | `org.gradle.jvmargs=-Xmx4096m -XX:MaxMetaspaceSize=1024m`（13 行，默认模板为 `-Xmx2048m -XX:MaxMetaspaceSize=512m`）。 | 避免 Windows 下 Release 编译与原生构建期间 JVM 内存溢出。 | **否**（`expo-build-properties` 不支持配置 `org.gradle.jvmargs`） | — |
| `apps/mobile/android/gradle.properties` | `reactNativeArchitectures=arm64-v8a,armeabi-v7a`（31 行，默认模板含 `x86,x86_64`）。 | 仅编译真机常用 ARM 架构，缩短编译耗时并缩减产物。 | **否**（`expo-build-properties@0.13.2` 无对应属性） | 与 `app/build.gradle` `abiFilters` 配套。 |
| `apps/mobile/android/gradle.properties` | 新增 `android.overridePathCheck=true`（66 行）。 | 绕过 AGP 对含中文/非 ASCII 路径的直接拒绝检查。 | **否**（`expo-build-properties` 不支持） | 仅解除 AGP 单点拦截；完整打包仍建议在纯 ASCII 路径或通过 `build-apk.ps1` 镜像执行（[BUILD-APK.md](./BUILD-APK.md) §1）。 |
| `apps/mobile/android/gradle.properties` | 新增 `android.kotlinVersion=1.9.25`（70 行）。 | 锁定 Kotlin 版本以匹配 Compose 编译器 1.5.15。 | **是**（可无损对齐到 `app.json` 中 `expo-build-properties.android.kotlinVersion`） | 目前 `app.json` 尚未声明此字段，建议作为文档/元信息对齐项补充。 |
| `apps/mobile/android/gradle.properties` | `newArchEnabled=false`（38 行）及 `expo-build-properties` 对应属性（53–64 行：`minSdkVersion=24`、`compileSdkVersion=35`、`targetSdkVersion=35`、`buildToolsVersion=35.0.0`、`pickFirsts=**/libc++_shared.so,**/libjsc.so`、`enableProguardInReleaseBuilds=false`、`extraMavenRepos=[]`、`EX_DEV_CLIENT_NETWORK_INSPECTOR=true`、`expo.useLegacyPackaging=false`）。 | 明确关闭 New Architecture（兼容当前原生桥接 `BarNativeModule`）并落地 `expo-build-properties` 配置。 | **是**（SDK/BuildTools/packagingOptions/Proguard 已在 `app.json` 声明；`newArchEnabled: false` 建议显式补全到 `app.json`） | `newArchEnabled=false` 与 `@expo/config-plugins` 默认回退值一致，但显式写入 `app.json` 可避免 SDK 52+ 歧义。 |
| `apps/mobile/android/settings.gradle` | 1）Windows 环境改经 `cmd /c node-utf8.cmd` 调用 Node（1–30、37、42、46 行），非 Windows 保持 `node`；2）`pluginManagement { ... }` 与 `plugins { ... }` 严格置顶，`isWindows`/`nodeCmd` 移至其后（提交 `aa7e124`）。 | 1）解决中文 Windows 默认 GBK 代码页读取 Node UTF-8 输出乱码导致的 autolinking 静默失效；2）满足 Gradle 要求 `pluginManagement` 必须位于脚本首部的语法约束。 | **否**（`app.json` 无法表达；依赖外部 shim 脚本且对 Gradle 块顺序敏感） | 详见 [BUILD-APK.md](./BUILD-APK.md) §3、§4.5、§4.6。 |
| `apps/mobile/android/node-utf8.cmd` | **新增文件**：Windows 批处理转码壳（`chcp 65001` 后经 `NODE_EXE` 调用 `node-resolve.js`）。 | 配合 `settings.gradle` 切换控制台代码页为 UTF-8，避免非 ASCII 路径乱码及 `cmd /c` 吞引号。 | **否**（Expo 模板无此文件） | 运行 Gradle 前须设置 `NODE_EXE` 环境变量；且须保证 Gradle 工作目录或 `PATH` 中可解析该文件。 |
| `apps/mobile/android/node-resolve.js` | **新增文件**：`--print` 与 `--eval` 参数还原及 `require.resolve` / `spawnSync` 桥接脚本。 | `cmd /c` 将 Gradle 传入的 argv 列表拼成单字符串并剥离引号，导致 `autolinkLibrariesFromCommand` 的 `--eval` 表达式截断，此脚本负责还原参数并转发给 `node`。 | **否**（Expo 模板无此文件） | 详见 [BUILD-APK.md](./BUILD-APK.md) §4.6。 |
| `apps/mobile/android/keystore.properties.example` | **新增文件**：Release 签名配置示例模板。 | 指导开发者与维护者本地配置 `keystore.properties` 而不提交真实密钥。 | **否**（辅助模板文件） | — |
| `apps/mobile/android/app/src/main/java/app/liquid/engine/BarNativeModule.kt` | **新增文件**：实现 `LiquidBarNative` 原生模块，提供 3 个 `@ReactMethod`：1）`setKeepScreenOn`（在当前 Activity 窗口增删 `FLAG_KEEP_SCREEN_ON`）；2）`saveToDownloads`（导出 JSON/CSV 至 `Downloads/LiquidEngine/`，兼容 Android 10+ MediaStore 与 API 24–28）；3）`copyToClipboard`（系统 `ClipboardManager`，提交 `deffa35`）。 | 满足吧台高频原生能力规范（防息屏、离线本地目录备份、诊断信息复制），由 `apps/mobile/src/native/barNative.ts` 消费。 | **否**（自定义原生业务模块；除非拆分为独立本地 Expo Module，否则不可用 `app.json` 表达） | `FLAG_KEEP_SCREEN_ON` 由此模块按页面生命周期动态控制，未硬编码在 `MainActivity.kt`。 |
| `apps/mobile/android/app/src/main/java/app/liquid/engine/BarNativePackage.kt` | **新增文件**：`ReactPackage` 包装类，用于向 React Native 注册 `BarNativeModule`。 | 经典桥接（Old Architecture）原生模块注册入口。 | **否**（同 `BarNativeModule.kt`） | — |
| `apps/mobile/android/app/src/main/java/app/liquid/engine/MainApplication.kt` | 在 `DefaultReactNativeHost.getPackages()` 中新增 `packages.add(BarNativePackage())`（26 行）；其余代码与 SDK 52 / RN 0.76 模板一致。 | 将 `LiquidBarNative` 注入 React Native 运行时。 | **否**（除非改写为支持自动链接的本地 Expo Module） | — |
| `apps/mobile/android/app/src/main/java/app/liquid/engine/MainActivity.kt` | **无定制改动（与 SDK 52 模板一致）**：保留 `setTheme(R.style.AppTheme)`、`super.onCreate(null)`、`ReactActivityDelegateWrapper` 及 Android 11/12 返回键对齐逻辑。 | 经审计核实，屏幕常亮 `FLAG_KEEP_SCREEN_ON` 未直接写在 `MainActivity.kt`，而是由 `BarNativeModule.setKeepScreenOn()` 按需操作 `currentActivity.window`。 | **适用默认模板** | 若后续新增 Activity 级生命周期回调（如 Intent 处理），须在此补登。 |
| `apps/mobile/android/app/src/main/AndroidManifest.xml` | 权限声明：`CAMERA`、`INTERNET`、`READ_EXTERNAL_STORAGE`、`WRITE_EXTERNAL_STORAGE`、`VIBRATE`、`SYSTEM_ALERT_WINDOW`；`MainActivity` 固定竖屏 `screenOrientation="portrait"`、`launchMode="singleTask"`、`windowSoftInputMode="adjustResize"`；Deep Link 支持 `liquidengine://` 与 `app.liquid.engine://`；禁用 `expo.modules.updates`。 | 基本为首次 `prebuild` 产物 + `app.json` 映射。`CAMERA` 用于识酒、`VIBRATE` 用于吧台触觉反馈、`WRITE_EXTERNAL_STORAGE` 供 API 24–28 本地导出。 | **大部分已由 `app.json` 覆盖**（`CAMERA`、`portrait`、`scheme`） | **审计差异**：1）`app.json` 中 `expo-image-picker` 配了 `microphonePermission: false`，`prebuild` 会加 `RECORD_AUDIO` 的 `tools:node="remove"`，但当前清单未写（已核实 `expo-image-picker` AAR 自身未申请 `RECORD_AUDIO`，无权限泄漏）；2）主清单保留了 Expo 模板自带的 `SYSTEM_ALERT_WINDOW`（`src/debug/AndroidManifest.xml` 已有），后续可评估从主清单移除以贴合最小权限原则。 |
| `apps/mobile/android/app/src/debug/AndroidManifest.xml` | **无定制改动（与 SDK 52 模板一致）**：声明 `SYSTEM_ALERT_WINDOW` 与 `android:usesCleartextTraffic="true"`。 | 供 Debug 模式 Metro 热重载与开发菜单使用。 | **适用默认模板** | — |
| `apps/mobile/android/app/src/main/res/values/{colors,styles,strings}.xml` 及图标/启动图资源 | 暗色主题背景 `#0B0E14`（`splashscreen_background` / `iconBackground` / `colorPrimaryDark` / `activityBackground`）、`styles.xml` 中 `android:statusBarColor` 为 `#0B0E14`、`app_name` 为 `LiquidEngine`、自适应图标与启动图。 | 与 OLED 暗光吧台界面配色保持一致，由 `apps/mobile/assets/` 与 `app.json` 衍生。 | **是**（除 `statusBarColor` 外均已在 `app.json` 声明；`statusBarColor` 可对齐到 `app.json` `androidStatusBar.backgroundColor`） | 修改图标或配色时，Bare 模式下须同步更新 `res/` 与 `assets/`。 |
| `apps/mobile/android/app/proguard-rules.pro` & `gradle/wrapper/gradle-wrapper.properties` & `android/.gitignore` | **无定制改动（与 SDK 52 / RN 0.76 模板一致）**：`proguard-rules.pro` 仅含 `reanimated` / `turbomodule` keep 规则；`gradle-wrapper.properties` 指向官方 `gradle-8.10.2-all.zip`；`android/.gitignore` 为模板默认规则。 | 经审计核实未修改模板内容。 | **适用默认模板** | 注：[BUILD-APK.md](./BUILD-APK.md) §5 提到的腾讯 Gradle 镜像仅为本地网络加速建议，仓库内 `gradle-wrapper.properties` 仍保留官方地址。 |

---

## 3. `expo-build-properties` 与 `app.json` 对应关系及可无损对齐项

`apps/mobile/app.json` 中的 `expo-build-properties` 与其他字段在 Bare 模式下**不会自动覆盖 `apps/mobile/android/`**，但仍被 Expo CLI、构建脚本（版本/产物命名）与配置审计读取。当前对应状态与**建议无损对齐项**（仅建议，按需由后续变更执行）如下：

| 配置项 | `apps/mobile/android/` 现状 | `apps/mobile/app.json` 现状 | 对齐建议 |
| --- | --- | --- | --- |
| `minSdkVersion` / `compileSdkVersion` / `targetSdkVersion` / `buildToolsVersion` | `gradle.properties`: `24` / `35` / `35` / `35.0.0` | `expo-build-properties.android` 完全一致 | 已对齐（版本升级时须同步修改两处） |
| `packagingOptions.pickFirst` & `enableProguardInReleaseBuilds` | `gradle.properties`: `**/libc++_shared.so,**/libjsc.so` & `false` | `expo-build-properties.android` 完全一致 | 已对齐 |
| `android.kotlinVersion` | `gradle.properties`: `1.9.25` | 未声明 | **建议对齐**：在 `expo-build-properties.android` 中补充 `"kotlinVersion": "1.9.25"` |
| `newArchEnabled` | `gradle.properties`: `newArchEnabled=false` | 未显式声明 | **建议对齐**：在 `expo` 根级补充 `"newArchEnabled": false` |
| `android.permissions` | `AndroidManifest.xml` 含 `CAMERA`、`VIBRATE`、`READ_EXTERNAL_STORAGE`、`WRITE_EXTERNAL_STORAGE` 等 | 仅列 `["android.permission.CAMERA"]` | **建议对齐**：补充实际使用的 `VIBRATE`（以及兼容 API 24–28 导出所需的存储权限说明）以消除配置漂移 |
| `androidStatusBar.backgroundColor` | `res/values/styles.xml`: `#0B0E14` | 未声明 | **建议对齐**：在 `app.json` 补充 `"androidStatusBar": { "backgroundColor": "#0B0E14", "barStyle": "light-content" }` |

> **不可迁回 `app.json` 的核心 Bare 资产（锁定方案 A 的根本原因）**：
> 1. `BarNativeModule.kt` / `BarNativePackage.kt` 与 `MainApplication.kt` 注册；
> 2. `app/build.gradle` 的 Release 外置签名、`abiFilters` 与禁用 `createBundleReleaseJsAndAssets`；
> 3. `build.gradle` 的阿里云镜像前置与 Kotlin 全局 `resolutionStrategy`；
> 4. `settings.gradle` + `node-utf8.cmd` + `node-resolve.js` 的 Windows UTF-8 / `cmd /c` 适配；
> 5. `gradle.properties` 的 JVM 内存调优、`reactNativeArchitectures` 与 `android.overridePathCheck`。

---

## 4. 原生改动登记流程

1. 任何修改 `apps/mobile/android/` 的提交，必须**禁止使用 `expo prebuild`**，仅手工编辑对应原生文件。
2. 所有 `*.gradle` 与 `gradle.properties` 文件**仅允许使用纯 ASCII（英文注释）**，防止 Windows GBK 编码解析损坏构建脚本。
3. 在同一提交中更新本文档第 2 节登记表（若涉及版本号，还须同步更新 `app.json` 与 `android/app/build.gradle`）。
4. 提交前通过全部 8 道质量门禁（见 [AGENTS.md](../AGENTS.md)）。
