# Android APK 构建指南

本文档记录在无 Android Studio 环境下（仅使用命令行 Android SDK + JDK 17 + Gradle）构建 Liquid Engine Release APK 的完整步骤与避坑清单。

---

## 一键构建（Windows）

先确保已设置环境变量 `JAVA_HOME`、`ANDROID_HOME`，且 `node`、`pnpm` 在 `PATH` 中，然后在仓库根目录执行：

```powershell
# 1. 正式发布构建（默认 -Mode Release）：严格校验 Release Keystore，缺失直接中止报错
.\scripts\build-apk.ps1

# 2. 本地调试构建（-Mode Debug）：无需 Release Keystore，产物自动带 debug 标识
.\scripts\build-apk.ps1 -Mode Debug

# 3. 开源贡献者显式允许 Debug 签名构建独立 Release 包（严禁覆盖安装到正式门店设备）
.\scripts\build-apk.ps1 -Mode Release -AllowDebugSigning

# 4. 跳过镜像与依赖重装，仅重打包 JS 与 APK（可与 -Mode 组合）
.\scripts\build-apk.ps1 -SkipMirror

# 5. 固化校验签名证书 SHA-256 指纹（也可通过环境变量 LIQUID_EXPECTED_CERT_SHA256 传入）
.\scripts\build-apk.ps1 -ExpectedCertSha256 "AA:BB:CC:..."
```

产物默认输出至 `dist/LiquidEngine-<version>.apk`（Debug 模式带 `-debug` 后缀；`dist/` 已由 `.gitignore` 忽略）。打包完成后脚本会自动校验版本号一致性、调用 `apksigner` / `keytool` 验签并打印 `versionName`、`versionCode` 与证书 `SHA-256` 指纹。

> **提示**：Windows PowerShell 5.1 默认执行策略可能阻止本地脚本，可通过以下命令运行：
>
> ```powershell
> & "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
>     -NoProfile -ExecutionPolicy Bypass -File "scripts\build-apk.ps1"
> ```

---

## 关键前提（缺一样就失败）

| 项 | 要求 |
|---|---|
| JDK | JDK 17（配置 `JAVA_HOME`，不建议 16 或 21） |
| Android SDK | 配置 `ANDROID_HOME`（含 `platforms;android-35`、`build-tools;35.0.0`、`ndk;26.1.10909125`、`cmake;3.22.1`） |
| Gradle 缓存 | 可通过 `GRADLE_USER_HOME` 指定独立缓存目录 |
| 磁盘 | 需要 ~6 GB（SDK + Gradle 缓存 + 构建中间产物） |

命令行安装 SDK 组件示例：

```powershell
$sdk = "$env:ANDROID_HOME\cmdline-tools\latest\bin\sdkmanager.bat"
& $sdk --sdk-root="$env:ANDROID_HOME" --licenses
& $sdk --sdk-root="$env:ANDROID_HOME" "platform-tools" "platforms;android-35" "build-tools;35.0.0" "ndk;26.1.10909125" "cmake;3.22.1"
```

---

## 原生维护规范

本仓库已锁定为 **Expo Bare 原生工作流**：

- **唯一真源**：`apps/mobile/android/` 由人工直接维护，包含自定义原生模块（`BarNativeModule`）、Gradle 外置签名、ABI 裁剪、阿里云镜像前置、Kotlin 版本强锁以及 Windows UTF-8 适配等定制逻辑，不通过 CNG / Prebuild 生成。
- **严禁执行 `expo prebuild`（含 `--clean`）**：运行 `prebuild` 会覆盖或破坏上述原生定制。`apps/mobile/package.json` 已添加 `prebuild` 拦截脚本用于防误触。
- **改动登记流程**：
  1. 所有对 `apps/mobile/android/` 的新增、修改或删除，必须在同一提交中同步登记到 [NATIVE-CHANGES.md](./NATIVE-CHANGES.md)（写明文件、改动、原因及与 `app.json` 的关系）。
  2. 所有 `*.gradle` 与 `gradle.properties` 文件仅允许纯 ASCII（英文注释），避免 Windows GBK 解码异常。
  3. 涉及版本升级时，须同步更新 `apps/mobile/app.json` 与 `apps/mobile/android/app/build.gradle`（见下方「版本号」章节）。
  4. 提交前须通过 [AGENTS.md](../AGENTS.md) 中的全部 8 道质量门禁。

---

## 十二个必须知道的问题

### 1. 项目路径含中文或非 ASCII 字符 —— AGP 直接拒绝构建

若本地克隆路径包含中文或非 ASCII 字符，Android Gradle Plugin 会报：

```
Your project path contains non-ASCII characters. This will most likely cause the build to fail on Windows.
```

`android.overridePathCheck=true` 只能绕过**这一条**，绕过之后还有更多坑（见 #2 #3）。
建议直接将仓库克隆在纯 ASCII 路径（如 `C:\dev\liquid-engine`），或在构建时镜像到纯 ASCII 临时目录：

```powershell
robocopy "<your-repo-dir>" "<ascii-build-dir>" /MIR /XD ".git" ".expo" "build" ".gradle" "dist-verify"
cd "<ascii-build-dir>"; pnpm install    # 重建 workspace 符号链接
```

**不要用 `mklink /J` 做联接到 ASCII 路径**。junction 会让 Metro 的 realpath
解析错乱，`expo config` 从 `android/` 子目录跑会直接失败（它把 junction 解析回中文真实路径）。

### 2. Expo CLI 用 cwd 猜项目根，不认 `--entry-file`

RN Gradle 插件的 `createBundleReleaseJsAndAssets` 任务会起子进程跑
`expo export:embed`，而 Expo CLI 是靠**当前工作目录**去找 `package.json` / `app.json`。
插件的 `react { root }` 默认是 `rootProject.dir/../`，在这个 pnpm monorepo 里
指向仓库根 `<build-root>`，于是 CLI 去那里找 `./index.js`：

```
Error: Unable to resolve module ./index.js from <build-root>/.
```

在 `app/build.gradle` 里显式写 `root = file("../..")` **不够**（实测仍失败）。
最终解法是把该任务整个禁掉，JS 提前手工打包：

```groovy
tasks.configureEach { task ->
    if (task.name == 'createBundleReleaseJsAndAssets') {
        task.enabled = false
    }
}
```

预打包（必须在 `apps/mobile` 作为 cwd 下跑）：

```powershell
cd apps\mobile
node ..\..\node_modules\@expo\cli\build\bin\cli export:embed `
  --entry-file "$PWD\index.js" `
  --platform android --dev false --reset-cache `
  --bundle-output "$PWD\android\app\src\main\assets\index.android.bundle" `
  --assets-dest   "$PWD\android\app\src\main\assets"
```

⚠️ **改了 JS 必须重新预打包**，否则 APK 里是旧代码。`build-apk.ps1` 已封装。

### 3. Gradle 用 GBK 读 stdout —— 自动链接在中文路径下静默失效

不镜像到 ASCII 路径时，Gradle 用系统 ANSI 代码页解码 node 输出的 UTF-8 中文路径，
得到的全是乱码，`autolinkLibrariesFromCommand` 解析失败，结果只有 `:app` 和 `:expo`
被 include，然后报：

```
Could not resolve project :react-native-safe-area-context
> No matching variant ... - No variants exist.
```

**这个错误信息完全不提编码**，很容易误判成版本不兼容。根因是路径含中文。
在纯 ASCII 路径下构建问题自动消失。

### 4. `.gradle` 文件必须纯 ASCII

Gradle 按 GBK 读 groovy 文件。中文注释会被截断成乱码并触发语法错误，
甚至把整行吞掉导致文件结构损坏（我因此把 `app/build.gradle` 写坏过一次）。
**所有 `*.gradle` / `gradle.properties` 里只写英文注释。**

### 4.5 `node-utf8.cmd` 的 `NODE_EXE` 必须设，否则报 `android\null does not exist`

Expo 生成的 `settings.gradle` 里有两处这样解析 node 模块路径：

```groovy
includeBuild(new File(["cmd", "/c", "node-utf8.cmd", "--print",
  "require.resolve('@react-native/gradle-plugin/package.json', ...)"]
  .execute(null, rootDir).text.trim()).getParentFile())
```

`node-utf8.cmd` 里写的是 `"%NODE_EXE%" %*`。**这个变量没设，命令就变成 `""`**，
`require.resolve` 输出空字符串，`new File("")` 变成 `null`，于是：

```
Included build '<build-root>\apps\mobile\android\null' does not exist
```

构建脚本在调 gradlew 前设 `$env:NODE_EXE = $node`。手动跑 Gradle 时也要设。

### 4.6 `cmd /c` 只有一个字符串，`--eval` 的 JS 表达式到不了 node

比上一条更隐蔽。`autolinkLibrariesFromCommand` 传的是 **argv 列表**，但
cmd.exe 只接收**一个命令字符串**，于是：

```
cmd /c node-utf8.cmd --no-warnings --eval require(require.resolve('expo-modules-autolinking',
  { paths: [require.resolve('expo/package.json')] }))(process.argv.slice(1)) react-native-config --json --platform android
```

引号被剥掉、空格被拆开，node 收到的是截断的脚本：

```
ERROR: autolinkLibrariesFromCommand: process cmd /c node-utf8.cmd ... exited with error code: 1
```

**关键陷阱**：Gradle 的 `workingDirectory` 是 `settings.layout.rootDirectory.dir("../")`，
也就是 **`apps/mobile`，不是 `android/`**。所以 `cmd /c node-utf8.cmd` 解析的是
**PATH 里那份**，不是 `android/node-utf8.cmd`。两份都要同步改，否则改了半天没效果。

解法：`node-utf8.cmd` 不直接转 `%*`，而是调 `node-resolve.js`：

- `--print` 分支：用正则从拼接后的 argv 里抠出包名，调 `require.resolve`。
- `--eval` 分支：拼接 argv 还原表达式，`spawnSync(node, ['--eval', expr, '--', 'react-native-config', ...cliArgs])`。
- `--` 不能省，否则 `--json` / `--platform` 被 node 当成自己的选项（`bad option`）。
- `--` 后面必须紧跟 `react-native-config` 占位：表达式里是 `process.argv.slice(1)`，
  而 `node --eval X -- a b` 的 argv 是 `[node, a, b]`，缺了占位 commander 会把
  第一项当子命令，报 `unknown command` 或把程序名读成 `null`。

### 4.7 `build-apk.ps1` 必须存成 UTF-8 **带 BOM**

用编辑器（含本仓库的 `edit` 工具）改这个脚本会丢掉 BOM，PowerShell 5.1 随后按 GBK
读它，中文注释变成乱码，然后报一堆 `Missing ')' in function parameter list`。
**改完必须确认前 3 字节是 `EF BB BF`**，否则脚本直接跑不起来。

### 4.8 `pnpm install` 在非交互环境会中止

镜像过来的 `node_modules` 是复制而非 pnpm 建链，pnpm 判定要重装并弹出确认；
脚本非交互运行没有 TTY，于是：

```
ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY
```

设 `$env:CI = "true"` 并加 `--config.confirmModulesPurge=false`。
另外 pnpm 在有被忽略的构建脚本时会返回非零（`ERR_PNPM_IGNORED_BUILDS: esbuild`），
**但安装其实是成功的** —— 不能只看退出码，要检查关键包是否真的存在。

### 4.9 `node_modules\@liquid` 必须是**符号链接**，不能是 junction —— 否则镜像无限递归
这是本仓库最容易复发的坑，因为它看起来是个无害的「修一下权限」操作。

镜像步骤是 `robocopy <source-root> <build-root> /MIR`。而 **robocopy 默认跟随
junction，但不跟随符号链接**（要跟符号链接得显式加 `/SL`）。

pnpm 建的是**相对符号链接**（`dir /AL` 显示 `SYMLINKD`）：

```
node_modules\@liquid\app  -> ..\..\apps\mobile
```

而 `apps\mobile` 自己也有 `node_modules\@liquid\app` 指回它自己。符号链接不被跟随，
robocopy 到这就停了，没事。

一旦有人为了绕开 `EPERM: rmdir node_modules\@liquid` 把它换成 **junction**
（`New-Item -ItemType Junction`，管理员权限不需要，看起来更方便），
robocopy 就会顺着 junction 进 `apps\mobile`，再撞见里面的 `@liquid\app`，
**无限递归下去**。症状不是报错，是**静默卡死**：

- 日志停在 `清理旧的 <build-root> ...` 之后一行不动
- `robocopy` 进程 CPU 涨不上去（几十分钟才几秒）
- 目标目录条目数停在几千，不再增长
- `<build-root>` 里最深路径像这样，一眼能看出来：
  `node_modules\@liquid\app\node_modules\@liquid\app\node_modules\...`

修法：删掉 junction，用 `mklink /D` 建回相对符号链接（`New-Item -ItemType SymbolicLink`
也行，但 `mklink /D` 能明确存相对目标，和 pnpm 原样一致）：

```cmd
cd /d <repo-root>\node_modules\@liquid
mklink /D app   ..\..\apps\mobile
mklink /D core  ..\..\packages\core
mklink /D state ..\..\packages\state
mklink /D types ..\..\packages\types
```

验一下：`dir /AL node_modules\@liquid` 必须是 `<SYMLINKD>`，不能是 `<JUNCTION>`。
（本机开过开发者模式，普通用户就能建符号链接，不需要管理员。）

顺带一个连带坑：`pnpm install` 在 `node_modules` 已经「看起来是最新的」时会直接跳过链接步骤，
所以删掉 `@liquid` 之后光跑 `pnpm install` **不会**把它建回来，得手工补。判断标准是
`node -e "require.resolve('@liquid/core/package.json')"` 能不能过。


`build-apk.ps1` 现在镜像前会扫 `node_modules\@liquid` 和
`apps\mobile\node_modules\@liquid`，发现 junction 直接抛错并打印修复命令。
实测：对相对符号链接不误报，对 junction 能拦下。

每次 `pnpm install` 之后花 3 秒复查：

```powershell
cmd /c dir /AL node_modules\@liquid
```

要 `<SYMLINKD>`，不要 `<JUNCTION>`。删 junction 必须用 `cmd /c rmdir <path>`，
**不能用 `Remove-Item -Recurse`** —— 后者会穿过链接，把 `packages\core` 里的真实文件删掉。

### 4.10 验证功能是否真的进了 APK：字符串是转义过的

「Gradle BUILD SUCCESSFUL」不能证明新代码进了包。要验就解出
`assets/index.android.bundle` 再查字符串，但**不能直接搜中文**：

Metro 产出的 bundle 里**汉字全部被转义**，所以 `-match '再加载'` 永远是 false，
会让人误判成「功能没打进去」（我第一次就上了这个当）。

实际编码规则：

| 码位 | 编码 | 例子 |
|---|---|---|
| ≤ 0x7F | 原样 | `SOP` → `SOP` |
| 0x80–0xFF | `\xNN` | `·` (U+00B7) → `\xb7` |
| ≥ 0x100 | `\uXXXX` | `再` (U+518D) → `\u518d` |

所以匹配前要按这个规则把待查串转一遍，**且 ASCII 原样保留**（把 `SOP` 也转成
`\u0053\u004f\u0050` 同样会漏）。注意 `<0x100` 用的是 `\xNN` 而不是 `\u00NN`。

解包（无需外部工具）：

```powershell
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::OpenRead("dist\LiquidEngine-0.2.9.apk")
$e = $zip.Entries | Where-Object { $_.FullName -eq "assets/index.android.bundle" }
[System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, "$env:TEMP\le-verify-bundle.js", $true)
$zip.Dispose()
```

另外，**旧译名的字面量可能合法地留在包里** —— 它们出现在 `notes` 的订正说明里
（例如「原名『三秒』，Sec 是法语『干』」）。判断译名有没有改对，要查
`name` 字段，不是查整个 bundle。

### 5. Maven Central 直连 TLS 握手失败

```
Could not GET 'https://repo.maven.apache.org/.../kotlin-stdlib-jdk8-1.8.21.jar'
> Remote host terminated the handshake
```

阿里云镜像排在前面，官方源留作兜底（`android/build.gradle` 里已配好）。
Gradle 发行包本身也从腾讯镜像下（官方源实测 6 KB/s，腾讯 23 MB/s）：

```
https://mirrors.cloud.tencent.com/gradle/gradle-8.10.2-all.zip
```

### 6. Kotlin 版本要钉死 1.9.25

某些传递依赖把 `kotlin-stdlib` 拉到 1.9.24，和 Compose 编译器（1.5.15，要求 1.9.25）对不上：

```
e: This version (1.5.15) of the Compose Compiler requires Kotlin version 1.9.25
   but you appear to be using Kotlin version 1.9.24
```

`gradle.properties` 里 `android.kotlinVersion=1.9.25` +
`build.gradle` 里的 `resolutionStrategy.eachDependency` 双保险。

### 7. 只打包 arm64 / armv7

AAR 里带的 x86 / x86_64 原生库白白多占 24 MB。`app/build.gradle` 里：

```groovy
defaultConfig {
    ndk { abiFilters 'arm64-v8a', 'armeabi-v7a' }
}
```

55.6 MB → 31.2 MB。

---

## 签名配置与 Keystore 备份 SOP

Release 签名密钥与密码**严禁提交至 Git 仓库**（也严禁写入任何日志、截图、Issue 或 PR）。

### 1. 本地配置发布签名

1. 复制模板文件：
   ```bash
   cp apps/mobile/android/keystore.properties.example apps/mobile/android/keystore.properties
   ```
2. 使用 `keytool` 生成个人发布密钥（或放入已有 `.keystore` 文件）：
   ```bash
   keytool -genkeypair -v -storetype PKCS12 \
     -keystore apps/mobile/android/app/liquid-release.keystore \
     -alias liquidengine -keyalg RSA -keysize 2048 -validity 10950
   ```
3. 在 `apps/mobile/android/keystore.properties` 中填入真实的 `storeFile`、`storePassword`、`keyAlias`、`keyPassword`（或通过环境变量 `LIQUID_KEYSTORE_FILE`、`LIQUID_KEYSTORE_PASSWORD`、`LIQUID_KEY_ALIAS`、`LIQUID_KEY_PASSWORD` 传入；环境变量优先级高于文件）。
4. **防呆硬门禁（绝不静默回退 Debug 签名）**：
   - `scripts/build-apk.ps1` 默认为 `-Mode Release`，缺失 `keystore.properties`（或环境变量）及目标 `.keystore` 文件时会在镜像与打包之前**直接硬失败退出**。
   - `apps/mobile/android/app/build.gradle` 同步在 `gradle.taskGraph.whenReady` 校验所有 Release 任务，缺失发布签名配置时直接抛出 `GradleException`。
   - 仅当开源贡献者本地试编且**显式**运行 `.\scripts\build-apk.ps1 -Mode Debug` 或传 `-AllowDebugSigning`（对应 Gradle `-PallowDebugSigning=true`）时，才允许使用 `debug.keystore` 签名，且控制台会输出显眼 `[DEBUG SIGNING]` 警告。

### 2. Keystore 异地加密备份清单（双备份 SOP）

> ⚠️ **丢失发布 Keystore 或口令的后果**：Android 禁止不同签名证书覆盖安装，旧设备只能卸载重装，**本机全部门店酒架、私有配方与 SOP 将被清空**。请在生成 Keystore 当天完成以下双通道备份：

- [ ] **备份四要素完整记录**：① `.keystore` 二进制文件；② `storePassword`；③ `keyAlias`；④ `keyPassword`；外加⑤ 证书 `SHA-256` 指纹摘要（用于后续每次发版核对）。
- [ ] **通道 A（密码管理器）**：将四要素及证书 `SHA-256` 指纹作为独立条目存入主密码管理器（如 1Password / Bitwarden / KeePassXC 加密库），并将 `.keystore` 作为加密附件保存。
- [ ] **通道 B（离线加密归档）**：使用 AES-256（如 7-Zip 加密压缩包或 VeraCrypt 加密卷）将 `.keystore` 与恢复说明打包，离线保存至至少两份物理隔离介质（如加密 U 盘 + 异地安全存储），归档密码不与文件存放在同一介质。
- [ ] **恢复演练**：首次备份后在临时目录解压并执行下方 `keytool -list` 命令，确认口令与指纹可正常读取，演练完毕彻底删除临时解压文件。
- [ ] **防泄密复查**：切勿将 `.keystore`、`keystore.properties` 放入云盘未加密目录或项目 Git 仓库；提交前始终运行 `pnpm verify:hygiene`。

### 3. 发版与安装前签名 SHA-256 指纹核对步骤

每次产出 Release APK 准备分发或覆盖安装前，务必核对证书 `SHA-256` 指纹与已发布/已备份指纹完全一致：

1. **查看构建脚本输出**：`.\scripts\build-apk.ps1` 结束时会自动打印 `versionName`、`versionCode`、`签名状态`、`签名证书 DN` 与 `证书 SHA-256`。若需脚本自动拦截不匹配的证书，设置环境变量 `LIQUID_EXPECTED_CERT_SHA256` 或传 `-ExpectedCertSha256`。
2. **人工二次核对（可选）**：
   ```powershell
   # 方式 A：使用 Android Build-Tools apksigner 校验 APK 签名并打印证书摘要
   & "$env:ANDROID_HOME\build-tools\35.0.0\apksigner.bat" verify --print-certs dist\LiquidEngine-<version>.apk

   # 方式 B：使用 JDK keytool 查看 APK 证书指纹
   keytool -printcert -jarfile dist\LiquidEngine-<version>.apk

   # 方式 C：对比本地 keystore 原文件指纹（不要在命令行明文写密码，运行后交互输入）
   keytool -list -v -keystore <path-to-release.keystore> -alias <your-alias>
   ```
3. **核对判定**：
   - `SHA-256` 指纹与备份记录逐字节一致，且证书 DN **不是** `CN=Android Debug` → 允许覆盖安装（`adb install -r`）。
   - 指纹不一致或出现 `[DEBUG SIGNING]` → **立即中止分发与安装**，排查 `keystore.properties` / 环境变量后重新构建。

---

## 安装到手机

```bash
adb install -r dist/LiquidEngine-<version>.apk
```

# 或直接把 APK 传到手机点安装（需允许「安装未知来源应用」）
```

首次启动不需要任何危险权限，应用**不联网**，所有计算和持久化都在本机。

---

## 版本号

**两个地方都要改，漏一个就会出现「三版全是 0.1.0」**：

| 文件 | 字段 | 作用 |
|---|---|---|
| `apps/mobile/android/app/build.gradle` | `versionCode` / `versionName` | **真正编进 APK 的**，决定能不能覆盖安装 |
| `apps/mobile/app.json` | `expo.version` / `expo.android.versionCode` | Expo 工具链读的，构建脚本用来命名产物 |

```gradle
// android/app/build.gradle
versionCode 3
versionName "0.2.1"
```

```json
// app.json
"version": "0.2.1",
"android": { "versionCode": 3 }
```

为什么必须改两处：我们是**直接用 Gradle 构建**，没跑 `expo prebuild`，所以 `app.json`
**不会**传导到 `build.gradle`。只改 `app.json` 的结果是文件名变成新版、装进手机还是旧号，
而 `versionCode` 没变 Android 会直接拒绝覆盖安装。

`versionCode` 每次发版必须 +1（只增不减），`versionName` 给人看。

### 构建脚本已经帮你把关

`build-apk.ps1` 现在会做三重校验，任一不符直接 **fail**，不会产出半吊子包：

1. `build.gradle` 的 `versionName` == `app.json` 的 `expo.version`
2. `build.gradle` 的 `versionCode` == `app.json` 的 `expo.android.versionCode`
3. 用 `aapt dump badging` 从**实际产物**里读出 `versionName`/`versionCode`，再比一遍

第 3 条最关键 —— 前两个文件写对了，也不代表打进包里的就是新号（Gradle 缓存 stale 时会翻车）。

---

## 升级安装

`versionCode` 递增之后才能覆盖安装，否则报 `INSTALL_FAILED_VERSION_DOWNGRADE`
或 `INSTALL_FAILED_ALREADY_EXISTS`：

```bash
adb install -r dist/LiquidEngine-<version>.apk
```

签名必须和旧版一致（同一个 keystore），否则 Android 拒绝覆盖，只能先卸载
—— 卸载会**清掉应用本地数据**（酒架、自制配方都在里面）。签名信息见上面的「签名」章节。
