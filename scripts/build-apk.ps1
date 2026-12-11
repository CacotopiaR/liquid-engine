# 一键构建 Android APK。
#
# 为什么不是简单跑 gradlew：这个工程的路径含中文，AGP / Gradle / Metro 三处
# 都会因此出问题（详见 docs/BUILD-APK.md）。所以流程是
#   1. robocopy 镜像到纯 ASCII 路径
#   2. 在镜像里重装依赖（重建 workspace 符号链接）
#   3. 在 apps/mobile 作为 cwd 预打包 JS
#   4. gradlew assembleRelease
#   5. 把 APK 拷回 dist/
#
# 用法：  .\scripts\build-apk.ps1
#         .\scripts\build-apk.ps1 -SkipMirror     # 只重打包 JS 和 APK

[CmdletBinding()]
param(
    [switch]$SkipMirror,
    [string]$SourceRoot     = (Split-Path -Parent $PSScriptRoot),
    [string]$BuildRoot      = $(if ($env:LIQUID_BUILD_ROOT) { $env:LIQUID_BUILD_ROOT } else { Join-Path $env:TEMP "le-build" }),
    [string]$JavaHome       = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { "C:\Program Files\Java\jdk-17" }),
    [string]$AndroidHome    = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { "" }),
    [string]$GradleUserHome = $(if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { "" }),
    [string]$NodeExe        = $(if ($env:NODE_EXE) { $env:NODE_EXE } else { (Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source) }),
    [string]$PnpmCmd        = $(if ($env:PNPM_CMD) { $env:PNPM_CMD } else { (Get-Command pnpm -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source) })
)

$ErrorActionPreference = "Stop"

# ---------------------------------------------------------------- 环境
if (-not $AndroidHome) { throw "请先设置 ANDROID_HOME 环境变量或传入 -AndroidHome 参数" }
if (-not $NodeExe)     { throw "找不到 node.exe，请将 Node.js 加入 PATH 或设置 NODE_EXE 环境变量" }
if (-not $PnpmCmd)     { throw "找不到 pnpm，请先安装 pnpm（如 corepack enable）或传入 -PnpmCmd 参数" }

$env:JAVA_HOME        = $JavaHome
$env:ANDROID_HOME     = $AndroidHome
$env:ANDROID_SDK_ROOT = $AndroidHome
if ($GradleUserHome) { $env:GRADLE_USER_HOME = $GradleUserHome }
# Gradle 的 RN 插件会检查这个变量，缺了直接报错退出
$env:NODE_ENV         = "production"

$nodeBin = Split-Path -Parent $NodeExe
$node    = $NodeExe
$pnpm    = $PnpmCmd
$androidDirLocal = Join-Path $SourceRoot "apps\mobile\android"
$env:PATH = "$androidDirLocal;$nodeBin;$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:ANDROID_HOME\build-tools\35.0.0;$env:PATH"

foreach ($p in @($node, "$env:JAVA_HOME\bin\javac.exe", "$env:ANDROID_HOME\platform-tools\adb.exe")) {
    if (-not (Test-Path $p)) { throw "缺少必需组件：$p" }
}

function Step($msg) { Write-Host "`n=== $msg ===" -ForegroundColor Cyan }

# ---------------------------------------------------------------- 0. 镜像前置检查
#
# robocopy 默认**跟随 junction**、但**不跟随符号链接**。
# pnpm 的 workspace 链接正常是相对符号链接（SYMLINKD），一旦被换成了 junction，
# robocopy 就会顺着
#     node_modules\@liquid\app -> apps\mobile
# 进去，那里又有 node_modules\@liquid\app，**无限递归**。
# 表现不是报错，是镜像静默卡死几十分钟、CPU 几乎不动 —— 极难排查。
#
# 所以镜像前先扫一遍。LinkType 属性只有 PowerShell 7 才有，这里用 dir /AL，
# 在 5.1 和 7 上都能稳定判定。
function Assert-NoJunction([string]$dir) {
    if (-not (Test-Path $dir)) { return }
    $listing = cmd /c "dir /AL `"$dir`"" 2>&1 | Out-String
    if ($listing -match 'JUNCTION') {
        Write-Host $listing -ForegroundColor DarkYellow
        throw @"
$dir 下有 junction 链接，robocopy 会跟进去导致镜像无限递归（表现为构建静默卡死）。

把它们改成相对符号链接再构建：
    cmd /c rmdir "$dir\app"
    cmd /c mklink /D "$dir\app" "..\..\apps\mobile"
（core / state / types 同理，目标分别是 ..\..\packages\<name>）

注意：删除 junction 必须用 rmdir，不能用 Remove-Item -Recurse ——
后者会穿过链接把真实目录里的文件删掉。
"@
    }
}

if (-not $SkipMirror) {
    Assert-NoJunction (Join-Path $SourceRoot 'node_modules\@liquid')
    Assert-NoJunction (Join-Path $SourceRoot 'apps\mobile\node_modules\@liquid')
}

# ---------------------------------------------------------------- 1. 镜像
if (-not $SkipMirror) {
    Step "镜像到 ASCII 路径 $BuildRoot"
    if (Test-Path $BuildRoot) {
        Write-Host "清理旧的 $BuildRoot ..."
        Remove-Item $BuildRoot -Recurse -Force
    }
    # robocopy 退出码 0-7 都算成功
    $null = robocopy $SourceRoot $BuildRoot /MIR /NFL /NDL /NJH /NJS `
        /XD ".git" ".expo" "build" ".gradle" "dist-verify" ".acl-recovery" "dist" "dist-web" ".tmp-shots" /XF "*.log"
    if ($LASTEXITCODE -gt 7) { throw "robocopy 失败，退出码 $LASTEXITCODE" }

    Step "重装依赖（重建符号链接）"
    Push-Location $BuildRoot
    try {
        # 镜像过来的 node_modules 是直接复制而非 pnpm 建链，pnpm 判定要重装并弹出确认；
        # 本脚本非交互运行，没有 TTY 会直接中止（ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY）。
        # CI=true 让它按无人值守模式自行清空重装。
        $env:CI = "true"
        if ($pnpm.EndsWith(".mjs") -or $pnpm.EndsWith(".cjs") -or $pnpm.EndsWith(".js")) {
            & $node $pnpm install --config.confirmModulesPurge=false
        } else {
            & $pnpm install --config.confirmModulesPurge=false
        }
        # pnpm 在「有被忽略的构建脚本」时会返回非零，但安装本身是成功的
        # （ERR_PNPM_IGNORED_BUILDS: esbuild）。这里不能只看退出码 ——
        # 真正要确认的是关键包有没有装到位。
        Remove-Item Env:\CI -ErrorAction SilentlyContinue
        $mustExist = @(
            "node_modules\react-native\package.json",
            "node_modules\expo\package.json",
            "node_modules\fuse.js\package.json",
            "node_modules\tsx\package.json",
            "node_modules\@liquid\core"
        )
        foreach ($rel in $mustExist) {
            $full = Join-Path $BuildRoot $rel
            if (-not (Test-Path $full)) { throw "依赖缺失：$rel（pnpm exit $LASTEXITCODE）" }
        }
    } finally { Pop-Location }
}

$appDir = Join-Path $BuildRoot "apps\mobile"
$androidDir = Join-Path $appDir "android"
if (-not (Test-Path $androidDir)) {
    throw "缺少 $androidDir —— 先跑一次 npx expo prebuild --platform android"
}

# ---------------------------------------------------------------- 2. 预打包 JS
# 必须在 apps/mobile 作为 cwd 下跑：Expo CLI 是按 cwd 找 package.json 的。
Step "预打包 JS bundle"
$assetsDir = Join-Path $androidDir "app\src\main\assets"
New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null
$bundleOut = Join-Path $assetsDir "index.android.bundle"
if (Test-Path $bundleOut) { Remove-Item $bundleOut -Force }

Push-Location $appDir
try {
    $cli = Join-Path $BuildRoot "node_modules\@expo\cli\build\bin\cli"
    & $node $cli export:embed `
        --entry-file (Join-Path $appDir "index.js") `
        --platform android `
        --dev false `
        --reset-cache `
        --bundle-output $bundleOut `
        --assets-dest $assetsDir
    if ($LASTEXITCODE -ne 0) { throw "JS 预打包失败" }
} finally { Pop-Location }

if (-not (Test-Path $bundleOut)) { throw "预打包没产出 bundle" }
Write-Host "bundle: $([math]::Round((Get-Item $bundleOut).Length/1MB,2)) MB"

# ---------------------------------------------------------------- 3. 编译
Step "Gradle assembleRelease"
Push-Location $androidDir
try {
    # android/node-utf8.cmd 是 Expo 预构建时放进去的转码壳子。
    # settings.gradle 用 `cmd /c node-utf8.cmd --print ...` 调它解析
    # react-native / expo 的安装路径。壳子里写的是 "%NODE_EXE%" %* ——
    # 这个变量不设，命令就变成 ""，Gradle 拿到空路径后报
    #   Included build '...\android\null' does not exist
    # 壳子同时会 chcp 65001，否则非 ASCII 路径经 GBK 会乱码，autolinking 得到空列表。
    $env:NODE_EXE = $node
    & cmd /c "gradlew.bat assembleRelease --no-daemon"
    if ($LASTEXITCODE -ne 0) { throw "Gradle 构建失败" }
} finally { Pop-Location }

# ---------------------------------------------------------------- 4. 取产物
Step "复制 APK 到 dist/"
$builtApk = Join-Path $androidDir "app\build\outputs\apk\release\app-release.apk"
if (-not (Test-Path $builtApk)) { throw "找不到构建产物 $builtApk" }

# 版本号有**两个互相独立**的来源，改漏一个就会出现「文件名是新的、装上去还是旧的」：
#   android/app/build.gradle —— 真正编进 APK 的 versionName / versionCode
#   app.json                —— Expo 工具链读的，脚本用来命名产物
# 我们直接用 Gradle 构建、没跑 expo prebuild，所以 app.json **不会**传导到 build.gradle。
# 这里强制校验三者（两个源 + 实际产物）一致，不一致直接失败。
$appJson = Get-Content (Join-Path $appDir "app.json") -Raw | ConvertFrom-Json
$gradleText = Get-Content (Join-Path $androidDir "app\build.gradle") -Raw

$mName = [regex]::Match($gradleText, 'versionName\s+"([^"]+)"')
if (-not $mName.Success) { throw "build.gradle 里找不到 versionName" }
$gradleName = $mName.Groups[1].Value

$mCode = [regex]::Match($gradleText, 'versionCode\s+(\d+)')
if (-not $mCode.Success) { throw "build.gradle 里找不到 versionCode" }
$gradleCode = [int]$mCode.Groups[1].Value

$version = $appJson.expo.version
$appCode = [int]$appJson.expo.android.versionCode

if ($gradleName -ne $version) {
  throw "版本号不同步：app.json = $version，build.gradle versionName = $gradleName。两处必须一致，否则 APK 里写进去的还是旧号。"
}
if ($gradleCode -ne $appCode) {
  throw "versionCode 不同步：app.json = $appCode，build.gradle = $gradleCode。versionCode 不递增，Android 会拒绝覆盖安装。"
}

# 再从**实际产物**里读一遍。上面两个文件写对了，也不代表打进包里的就是新号。
# aapt 不认中文路径，所以读镜像树里的 $builtApk（ASCII），不能读 dist/ 下的副本。
$aapt = Join-Path $env:ANDROID_HOME "build-tools\35.0.0\aapt.exe"
$badging = & $aapt dump badging $builtApk 2>&1 | Out-String
$apkName = [regex]::Match($badging, "versionName='([^']+)'").Groups[1].Value
$apkCode = [regex]::Match($badging, "versionCode='(\d+)'").Groups[1].Value
if ($apkName -ne $version -or $apkCode -ne "$appCode") {
  throw "APK 内实际版本不对：期望 $version (versionCode $appCode)，实际 $apkName (versionCode $apkCode)。多半是 Gradle 用了缓存，先 clean 再构建。"
}

$distDir = Join-Path $SourceRoot "dist"
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
$finalApk = Join-Path $distDir "LiquidEngine-$version.apk"
Copy-Item $builtApk $finalApk -Force

# 旧版本的产物不自动删，只提示。装错版本比多占几十 MB 麻烦得多。
Get-ChildItem $distDir -Filter "LiquidEngine-*.apk" | Where-Object { $_.Name -ne (Split-Path $finalApk -Leaf) } | ForEach-Object {
  Write-Host "  提示：dist 里还有旧产物 $($_.Name)，确认不用了再手工删" -ForegroundColor DarkYellow
}

$sizeMb = [math]::Round((Get-Item $finalApk).Length / 1MB, 2)
$sha256 = (Get-FileHash $finalApk -Algorithm SHA256).Hash

# 验签
$verified = $true
& "$env:ANDROID_HOME\build-tools\35.0.0\apksigner.bat" verify $finalApk 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { $verified = $false }

Write-Host ""
Write-Host "构建完成" -ForegroundColor Green
Write-Host "  路径   $finalApk"
Write-Host "  版本   $version  (versionCode $appCode)"
Write-Host "  大小   $sizeMb MB"
Write-Host "  SHA256 $sha256"
Write-Host "  验签   $(if ($verified) { '通过' } else { '失败' })" -ForegroundColor $(if ($verified) { "Green" } else { "Red" })

if (-not $verified) { exit 1 }

# 显式表态。不写这一行时，powershell -File 的退出码可能取决于脚本里最后一个
# 原生命令的 $LASTEXITCODE，出现「明明构建成功却报 exit 1」的假失败。
exit 0
