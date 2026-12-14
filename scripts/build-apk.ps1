# 一键构建 Android APK。
#
# 为什么不是简单跑 gradlew：当仓库位于含中文/非 ASCII 路径时，AGP / Gradle / Metro
# 三处都会出问题（详见 docs/BUILD-APK.md）。标准流程是：
#   0. Release 模式前置签名防呆校验（缺 keystore 立即硬失败，绝不静默回退 Debug 签名）
#   1. robocopy 镜像到纯 ASCII 路径
#   2. 在镜像里重装依赖（重建 workspace 符号链接）
#   3. 在 apps/mobile 作为 cwd 预打包 JS
#   4. gradlew assembleRelease / assembleDebug
#   5. 校验版本号一致性、验签并提取证书 SHA-256 指纹，把 APK 拷回 dist/
#
# 用法：
#   .\scripts\build-apk.ps1                                 # 默认 Release（严格校验 Release Keystore）
#   .\scripts\build-apk.ps1 -Mode Debug                     # 构建 Debug APK（不校验 Release Keystore）
#   .\scripts\build-apk.ps1 -Mode Release -AllowDebugSigning # 开源贡献者本地显式允许 debug.keystore 签名
#   .\scripts\build-apk.ps1 -SkipMirror                     # 跳过镜像与依赖重装，只重打包 JS 和 APK

[CmdletBinding()]
param(
    [ValidateSet('Release', 'Debug')]
    [string]$Mode = 'Release',
    [switch]$AllowDebugSigning,
    [switch]$SkipMirror,
    [string]$ExpectedCertSha256 = $(if ($env:LIQUID_EXPECTED_CERT_SHA256) { $env:LIQUID_EXPECTED_CERT_SHA256 } else { "" }),
    [string]$SourceRoot         = "",
    [string]$BuildRoot          = $(if ($env:LIQUID_BUILD_ROOT) { $env:LIQUID_BUILD_ROOT } else { Join-Path $env:TEMP "le-build" }),
    [string]$JavaHome           = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { "C:\Program Files\Java\jdk-17" }),
    [string]$AndroidHome        = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { "" }),
    [string]$GradleUserHome     = $(if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { "" }),
    [string]$NodeExe            = $(if ($env:NODE_EXE) { $env:NODE_EXE } else { (Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source) }),
    [string]$PnpmCmd            = $(if ($env:PNPM_CMD) { $env:PNPM_CMD } else { (Get-Command pnpm -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source) })
)

$ErrorActionPreference = "Stop"

if (-not $SourceRoot) {
    $SourceRoot = Split-Path -Parent $PSScriptRoot
}

function Step($msg) { Write-Host "`n=== $msg ===" -ForegroundColor Cyan }

function Format-Sha256Fingerprint([string]$rawHex) {
    if (-not $rawHex) { return "" }
    $clean = ($rawHex -replace '[^0-9a-fA-F]', '').ToUpperInvariant()
    if ($clean.Length -ne 64) { return $clean }
    $pairs = New-Object System.Collections.Generic.List[string]
    for ($i = 0; $i -lt $clean.Length; $i += 2) {
        $pairs.Add($clean.Substring($i, 2))
    }
    return ($pairs -join ':')
}

function Normalize-Sha256Hex([string]$rawHex) {
    if (-not $rawHex) { return "" }
    return ($rawHex -replace '[^0-9a-fA-F]', '').ToUpperInvariant()
}

function Resolve-BuildToolsDir([string]$sdkRoot) {
    $preferred = Join-Path $sdkRoot "build-tools\35.0.0"
    if (Test-Path $preferred) { return $preferred }
    $btRoot = Join-Path $sdkRoot "build-tools"
    if (-not (Test-Path $btRoot)) { return "" }
    $candidates = Get-ChildItem -Path $btRoot -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending
    if ($candidates -and $candidates.Count -gt 0) {
        return $candidates[0].FullName
    }
    return ""
}

function Get-ReleaseSigningConfig([string]$androidRootDir) {
    $propsPath = Join-Path $androidRootDir "keystore.properties"
    $props = @{}
    $propsExists = Test-Path -LiteralPath $propsPath -PathType Leaf
    if ($propsExists) {
        $lines = Get-Content -LiteralPath $propsPath -Encoding UTF8
        foreach ($line in $lines) {
            $trimmed = $line.Trim()
            if (-not $trimmed) { continue }
            if ($trimmed.StartsWith('#') -or $trimmed.StartsWith('!')) { continue }
            if ($trimmed -match '^([^=:#!]+?)\s*[:=]\s*(.*)$') {
                $k = $Matches[1].Trim()
                $v = $Matches[2].Trim()
                # 兼容 Java .properties 中 Windows 路径双反斜杠转义
                if ($k -eq 'storeFile') {
                    $v = $v -replace '\\\\', '\'
                }
                $props[$k] = $v
            }
        }
    }

    $storeFile     = if ($env:LIQUID_KEYSTORE_FILE)     { $env:LIQUID_KEYSTORE_FILE.Trim() }     elseif ($props.ContainsKey('storeFile'))     { $props['storeFile'].Trim() }     else { "" }
    $storePassword = if ($env:LIQUID_KEYSTORE_PASSWORD) { $env:LIQUID_KEYSTORE_PASSWORD.Trim() } elseif ($props.ContainsKey('storePassword')) { $props['storePassword'].Trim() } else { "" }
    $keyAlias      = if ($env:LIQUID_KEY_ALIAS)         { $env:LIQUID_KEY_ALIAS.Trim() }         elseif ($props.ContainsKey('keyAlias'))      { $props['keyAlias'].Trim() }      else { "" }
    $keyPassword   = if ($env:LIQUID_KEY_PASSWORD)      { $env:LIQUID_KEY_PASSWORD.Trim() }      elseif ($props.ContainsKey('keyPassword'))   { $props['keyPassword'].Trim() }   else { "" }

    $resolvedStoreFile = ""
    $checkedPaths = New-Object System.Collections.Generic.List[string]
    if ($storeFile) {
        if ([System.IO.Path]::IsPathRooted($storeFile)) {
            $checkedPaths.Add($storeFile)
            if (Test-Path -LiteralPath $storeFile -PathType Leaf) {
                $resolvedStoreFile = (Resolve-Path -LiteralPath $storeFile).Path
            }
        } else {
            # 与 apps/mobile/android/app/build.gradle 保持一致：优先相对 android/app/，兼容相对 android/
            $appCandidate = Join-Path (Join-Path $androidRootDir "app") $storeFile
            $rootCandidate = Join-Path $androidRootDir $storeFile
            $checkedPaths.Add($appCandidate)
            $checkedPaths.Add($rootCandidate)
            if (Test-Path -LiteralPath $appCandidate -PathType Leaf) {
                $resolvedStoreFile = (Resolve-Path -LiteralPath $appCandidate).Path
            } elseif (Test-Path -LiteralPath $rootCandidate -PathType Leaf) {
                $resolvedStoreFile = (Resolve-Path -LiteralPath $rootCandidate).Path
            }
        }
    }

    $reasons = New-Object System.Collections.Generic.List[string]
    $hasAnyEnv = [bool]($env:LIQUID_KEYSTORE_FILE -or $env:LIQUID_KEYSTORE_PASSWORD -or $env:LIQUID_KEY_ALIAS -or $env:LIQUID_KEY_PASSWORD)
    if ((-not $propsExists) -and (-not $hasAnyEnv)) {
        $reasons.Add("未找到签名配置文件 $propsPath，且未设置 LIQUID_KEYSTORE_* 环境变量")
    }
    if (-not $storeFile) {
        $reasons.Add("缺少 storeFile（或环境变量 LIQUID_KEYSTORE_FILE）")
    } elseif (-not $resolvedStoreFile) {
        $reasons.Add("Keystore 文件不存在：$storeFile（已检查：$($checkedPaths -join ' ; ')）")
    }
    if (-not $storePassword) {
        $reasons.Add("缺少 storePassword（或环境变量 LIQUID_KEYSTORE_PASSWORD）")
    } elseif ($storePassword -eq 'CHANGE_ME_STORE_PASSWORD') {
        $reasons.Add("storePassword 仍为模板占位符 CHANGE_ME_STORE_PASSWORD")
    }
    if (-not $keyAlias) {
        $reasons.Add("缺少 keyAlias（或环境变量 LIQUID_KEY_ALIAS）")
    }
    if (-not $keyPassword) {
        $reasons.Add("缺少 keyPassword（或环境变量 LIQUID_KEY_PASSWORD）")
    } elseif ($keyPassword -eq 'CHANGE_ME_KEY_PASSWORD') {
        $reasons.Add("keyPassword 仍为模板占位符 CHANGE_ME_KEY_PASSWORD")
    }

    return [PSCustomObject]@{
        IsValid           = ($reasons.Count -eq 0)
        PropsExists       = $propsExists
        PropsPath         = $propsPath
        StoreFile         = $storeFile
        ResolvedStoreFile = $resolvedStoreFile
        StorePassword     = $storePassword
        KeyAlias          = $keyAlias
        KeyPassword       = $keyPassword
        Reasons           = $reasons.ToArray()
    }
}

# ---------------------------------------------------------------- 0. Release 签名防呆预检（最优先，毫秒级失败）
$signingCheckAndroidDir = if ($SkipMirror) { Join-Path $BuildRoot "apps\mobile\android" } else { Join-Path $SourceRoot "apps\mobile\android" }
$signingConfig = Get-ReleaseSigningConfig -androidRootDir $signingCheckAndroidDir

if ($Mode -eq 'Release') {
    if (-not $AllowDebugSigning) {
        Step "Release 签名防呆预检"
        if (-not $signingConfig.IsValid) {
            $reasonLines = ($signingConfig.Reasons | ForEach-Object { "  - $_" }) -join "`n"
            throw @"
[SIGNING GUARD] Release 模式缺少有效的发布签名配置，已中止构建（绝不静默回退 debug.keystore）。

检测到以下问题：
$reasonLines

修复方式：
  1. 复制 apps/mobile/android/keystore.properties.example 为 apps/mobile/android/keystore.properties 并填入真实签名信息；
     或设置四个环境变量：LIQUID_KEYSTORE_FILE、LIQUID_KEYSTORE_PASSWORD、LIQUID_KEY_ALIAS、LIQUID_KEY_PASSWORD。
  2. 若仅为开源贡献者本地调试、无需正式发布签名，请改用：
       .\scripts\build-apk.ps1 -Mode Debug
     或显式允许 Debug 签名构建独立 Release 包（严禁覆盖安装到正式生产设备）：
       .\scripts\build-apk.ps1 -Mode Release -AllowDebugSigning

详细配置与 Keystore 异地备份 SOP 见：docs/BUILD-APK.md
"@
        }
        Write-Host "  Release 签名预检通过：$($signingConfig.ResolvedStoreFile) (alias: $($signingConfig.KeyAlias))" -ForegroundColor Green
    } else {
        if ($signingConfig.IsValid) {
            Write-Host "`n[INFO] 已传入 -AllowDebugSigning，但检测到有效 Release Keystore，将优先使用 Release 签名。" -ForegroundColor Cyan
        } else {
            Write-Host ""
            Write-Host "========================================================================" -ForegroundColor Yellow
            Write-Host "[WARNING] 已显式开启 -AllowDebugSigning（将传递 -PallowDebugSigning=true）" -ForegroundColor Yellow
            Write-Host "[WARNING] 产物将使用 debug.keystore 签名，严禁对外分发或覆盖正式 Release 安装！" -ForegroundColor Yellow
            Write-Host "========================================================================" -ForegroundColor Yellow
        }
    }
} else {
    Write-Host "`n[INFO] 当前为 Debug 模式（assembleDebug）：不校验 Release Keystore，使用 debug.keystore 签名。" -ForegroundColor Cyan
}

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

$buildToolsDir = Resolve-BuildToolsDir -sdkRoot $env:ANDROID_HOME
if (-not $buildToolsDir) { throw "在 $env:ANDROID_HOME\build-tools 下未找到任何 Android Build-Tools 版本" }

$nodeBin = Split-Path -Parent $NodeExe
$node    = $NodeExe
$pnpm    = $PnpmCmd
$androidDirLocal = Join-Path $SourceRoot "apps\mobile\android"
$env:PATH = "$androidDirLocal;$nodeBin;$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$buildToolsDir;$env:PATH"

foreach ($p in @($node, "$env:JAVA_HOME\bin\javac.exe", "$env:ANDROID_HOME\platform-tools\adb.exe")) {
    if (-not (Test-Path $p)) { throw "缺少必需组件：$p" }
}

# ---------------------------------------------------------------- 1. 镜像前置检查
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

# ---------------------------------------------------------------- 2. 镜像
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
    throw "缺少 $androidDir —— apps/mobile/android/ 是仓库追踪的 Bare 原生唯一真源，严禁执行 expo prebuild（含 --clean），请检查 git 工作树完整性（如 git status / git checkout -- apps/mobile/android）。"
}

# ---------------------------------------------------------------- 3. 预打包 JS + 编译 Hermes 字节码（HBC）
# 必须在 apps/mobile 作为 cwd 下跑：Expo CLI 是按 cwd 找 package.json 的。
# 说明：
# - Release 模式：apps/mobile/android/app/build.gradle 已禁用 createBundleReleaseJsAndAssets，
#   依赖此处预打包的 index.android.bundle；启用 hermesEnabled=true 时必须同步通过 hermesc
#   预编译为 Hermes 字节码（HBC），避免真机每次冷启动在主线程实时解析/编译数 MB 明文 JS。
# - Debug 模式：MainApplication.kt 在 BuildConfig.DEBUG=true 时默认优先连接 Metro Dev Server（热重载），
#   此处同时写入最新的 index.android.bundle 到 assets，避免残留旧 bundle 并验证 JS 可正常打包。
Step "预打包 JS bundle 并编译 Hermes 字节码 ($Mode)"
$assetsDir = Join-Path $androidDir "app\src\main\assets"
New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null
$bundleOut = Join-Path $assetsDir "index.android.bundle"
$bundleJsTmp = Join-Path $BuildRoot "index.android.bundle.js"
if (Test-Path $bundleOut) { Remove-Item $bundleOut -Force }
if (Test-Path $bundleJsTmp) { Remove-Item $bundleJsTmp -Force }

$gradlePropsText = Get-Content (Join-Path $androidDir "gradle.properties") -Raw
$useHermes = ($gradlePropsText -match '(?m)^\s*hermesEnabled\s*=\s*true\s*$')
$hermescExe = Join-Path $BuildRoot "node_modules\react-native\sdks\hermesc\win64-bin\hermesc.exe"
$compileHermes = $useHermes -and ($Mode -eq 'Release')
if ($compileHermes -and (-not (Test-Path -LiteralPath $hermescExe))) {
    throw "未找到 Hermes 编译器：$hermescExe（无法生成 HBC 字节码）"
}

$exportTarget = if ($compileHermes) { $bundleJsTmp } else { $bundleOut }

Push-Location $appDir
try {
    $cli = Join-Path $BuildRoot "node_modules\@expo\cli\build\bin\cli"
    & $node $cli export:embed `
        --entry-file (Join-Path $appDir "index.js") `
        --platform android `
        --dev false `
        --reset-cache `
        --bundle-output $exportTarget `
        --assets-dest $assetsDir
    if ($LASTEXITCODE -ne 0) { throw "JS 预打包失败" }
} finally { Pop-Location }

if (-not (Test-Path $exportTarget)) { throw "预打包没产出 bundle" }

if ($compileHermes) {
    $jsSizeMb = [math]::Round((Get-Item $bundleJsTmp).Length / 1MB, 2)
    & $hermescExe -emit-binary -O -w -out $bundleOut $bundleJsTmp
    if ($LASTEXITCODE -ne 0) { throw "Hermes 字节码编译失败（hermesc exit $LASTEXITCODE）" }
    Remove-Item $bundleJsTmp -Force -ErrorAction SilentlyContinue
    if (-not (Test-Path $bundleOut)) { throw "hermesc 未产出字节码文件 $bundleOut" }
    # 校验 Hermes HBC 魔数头（c6 1f bc 03 c1 03 19 1f）
    $header = [System.IO.File]::ReadAllBytes($bundleOut)[0..7]
    $magicHex = ($header | ForEach-Object { $_.ToString("x2") }) -join ""
    if ($magicHex -ne "c61fbc03c103191f") {
        throw "Hermes 字节码魔数校验失败（actual=$magicHex）"
    }
    Write-Host "bundle: $([math]::Round((Get-Item $bundleOut).Length/1MB,2)) MB (Hermes HBC, from $jsSizeMb MB JS)" -ForegroundColor Green
} else {
    Write-Host "bundle: $([math]::Round((Get-Item $bundleOut).Length/1MB,2)) MB (JS)"
}

# ---------------------------------------------------------------- 4. 编译
$gradleTask = if ($Mode -eq 'Debug') { "assembleDebug" } else { "assembleRelease" }
$gradleArgs = if (($Mode -eq 'Release') -and $AllowDebugSigning) { "-PallowDebugSigning=true" } else { "" }

Step "Gradle $gradleTask $gradleArgs"
Push-Location $androidDir
try {
    # android/node-utf8.cmd 是 Bare 仓库维护的 Windows UTF-8 转码壳子。
    # settings.gradle 用 `cmd /c node-utf8.cmd --print ...` 调它解析
    # react-native / expo 的安装路径。壳子里写的是 "%NODE_EXE%" %* ——
    # 这个变量不设，命令就变成 ""，Gradle 拿到空路径后报
    #   Included build '...\android\null' does not exist
    # 壳子同时会 chcp 65001，否则非 ASCII 路径经 GBK 会乱码，autolinking 得到空列表。
    $env:NODE_EXE = $node
    $gradlewCmd = "gradlew.bat $gradleTask --no-daemon"
    if ($gradleArgs) {
        $gradlewCmd = "$gradlewCmd $gradleArgs"
    }
    & cmd /c $gradlewCmd
    if ($LASTEXITCODE -ne 0) { throw "Gradle 构建失败（$gradleTask）" }
} finally { Pop-Location }

# ---------------------------------------------------------------- 5. 取产物与版本一致性校验
Step "校验版本、提取签名指纹并复制 APK 到 dist/"
$builtApk = if ($Mode -eq 'Debug') {
    Join-Path $androidDir "app\build\outputs\apk\debug\app-debug.apk"
} else {
    Join-Path $androidDir "app\build\outputs\apk\release\app-release.apk"
}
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
# aapt/aapt2 不认中文路径，所以读镜像树里的 $builtApk（ASCII），不能读 dist/ 下的副本。
$aaptTool = Join-Path $buildToolsDir "aapt2.exe"
if (-not (Test-Path $aaptTool)) {
    $aaptTool = Join-Path $buildToolsDir "aapt.exe"
}
if (-not (Test-Path $aaptTool)) {
    throw "在 $buildToolsDir 下找不到 aapt2.exe 或 aapt.exe"
}
$badging = & $aaptTool dump badging $builtApk 2>&1 | Out-String
$apkName = [regex]::Match($badging, "versionName='([^']+)'").Groups[1].Value
$apkCode = [regex]::Match($badging, "versionCode='(\d+)'").Groups[1].Value
if ($apkName -ne $version -or $apkCode -ne "$appCode") {
    throw "APK 内实际版本不对：期望 $version (versionCode $appCode)，实际 $apkName (versionCode $apkCode)。多半是 Gradle 用了缓存，先 clean 再构建。"
}

$isFallbackDebugSigned = ($Mode -eq 'Release') -and $AllowDebugSigning -and (-not $signingConfig.IsValid)
$apkFileName = if ($Mode -eq 'Debug') {
    "LiquidEngine-$version-debug.apk"
} elseif ($isFallbackDebugSigned) {
    "LiquidEngine-$version-debugsigned.apk"
} else {
    "LiquidEngine-$version.apk"
}

$distDir = Join-Path $SourceRoot "dist"
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
$finalApk = Join-Path $distDir $apkFileName
Copy-Item $builtApk $finalApk -Force

# 旧版本的产物不自动删，只提示。装错版本比多占几十 MB 麻烦得多。
Get-ChildItem $distDir -Filter "LiquidEngine-*.apk" | Where-Object { $_.Name -ne (Split-Path $finalApk -Leaf) } | ForEach-Object {
    Write-Host "  提示：dist 里还有旧产物 $($_.Name)，确认不用了再手工删" -ForegroundColor DarkYellow
}

$sizeMb = [math]::Round((Get-Item $finalApk).Length / 1MB, 2)
$fileSha256 = (Get-FileHash $finalApk -Algorithm SHA256).Hash

# ---------------------------------------------------------------- 6. 验签与证书 SHA-256 指纹核对
$verified = $true
$signerDn = ""
$certSha256Raw = ""
$apksigner = Join-Path $buildToolsDir "apksigner.bat"
$keytool = Join-Path $env:JAVA_HOME "bin\keytool.exe"

if (Test-Path $apksigner) {
    # 对镜像树中的 ASCII 路径产物执行 apksigner，避免 Windows 路径编码问题
    $verifyOut = & $apksigner verify --print-certs $builtApk 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { $verified = $false }
    $mDn = [regex]::Match($verifyOut, 'Signer #1 certificate DN:\s*(.+)')
    if ($mDn.Success) { $signerDn = $mDn.Groups[1].Value.Trim() }
    $mCert = [regex]::Match($verifyOut, 'Signer #1 certificate SHA-256 digest:\s*([0-9a-fA-F:]+)')
    if ($mCert.Success) { $certSha256Raw = Normalize-Sha256Hex $mCert.Groups[1].Value }
} elseif (Test-Path $keytool) {
    $ktOut = & $keytool -printcert -jarfile $builtApk 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { $verified = $false }
    $mDn = [regex]::Match($ktOut, 'Owner:\s*(.+)')
    if ($mDn.Success) { $signerDn = $mDn.Groups[1].Value.Trim() }
    $mCert = [regex]::Match($ktOut, 'SHA256:\s*([0-9a-fA-F:]+)')
    if ($mCert.Success) { $certSha256Raw = Normalize-Sha256Hex $mCert.Groups[1].Value }
} else {
    $verified = $false
}

$certSha256Formatted = Format-Sha256Fingerprint $certSha256Raw
$isDebugCert = ($Mode -eq 'Debug') -or $isFallbackDebugSigned -or ($signerDn -match 'Android Debug')

# 如果配置了 Release Keystore，使用 keytool 读取其证书指纹用于交叉比对（通过环境变量传口令，不暴露于命令行参数）
$configuredKeystoreSha256 = ""
if ((-not $isDebugCert) -and $signingConfig.IsValid -and (Test-Path $keytool)) {
    try {
        $env:LIQUID_KEYTOOL_STOREPASS = $signingConfig.StorePassword
        $ksOut = & $keytool -list -v -keystore $signingConfig.ResolvedStoreFile -alias $signingConfig.KeyAlias -storepass:env LIQUID_KEYTOOL_STOREPASS 2>&1 | Out-String
        $mKs = [regex]::Match($ksOut, 'SHA256:\s*([0-9a-fA-F:]+)')
        if ($mKs.Success) { $configuredKeystoreSha256 = Normalize-Sha256Hex $mKs.Groups[1].Value }
    } finally {
        Remove-Item Env:\LIQUID_KEYTOOL_STOREPASS -ErrorAction SilentlyContinue
    }
}

$signingStatusText = ""
$signingStatusColor = "Green"
$signingMismatch = $false

if ($isDebugCert) {
    if (($Mode -eq 'Release') -and (-not $AllowDebugSigning)) {
        $signingStatusText = "[SIGNING ERROR] Release 模式检测到 Debug 证书签名，拒绝放行！"
        $signingStatusColor = "Red"
        $signingMismatch = $true
    } else {
        $signingStatusText = "[DEBUG SIGNING] 仅限本地调试，严禁覆盖正式 Release 安装"
        $signingStatusColor = "Yellow"
    }
} else {
    $expectedNorm = Normalize-Sha256Hex $ExpectedCertSha256
    if ($expectedNorm) {
        if ($certSha256Raw -eq $expectedNorm) {
            $signingStatusText = "[RELEASE SIGNING] 已匹配预期 Release SHA-256 指纹"
            $signingStatusColor = "Green"
        } else {
            $signingStatusText = "[RELEASE SIGNING MISMATCH] 证书指纹与预期 LIQUID_EXPECTED_CERT_SHA256 不一致！"
            $signingStatusColor = "Red"
            $signingMismatch = $true
        }
    } elseif ($configuredKeystoreSha256) {
        if ($certSha256Raw -eq $configuredKeystoreSha256) {
            $signingStatusText = "[RELEASE SIGNING] 已匹配当前配置 Keystore 指纹（可设 LIQUID_EXPECTED_CERT_SHA256 做固化校验）"
            $signingStatusColor = "Green"
        } else {
            $signingStatusText = "[RELEASE SIGNING MISMATCH] APK 签名指纹与配置 Keystore 不一致！"
            $signingStatusColor = "Red"
            $signingMismatch = $true
        }
    } else {
        $signingStatusText = "[RELEASE SIGNING] 请在安装前核对下方 SHA-256 指纹是否与离线备份一致"
        $signingStatusColor = "Green"
    }
}

Write-Host ""
Write-Host "构建完成" -ForegroundColor Green
Write-Host "  模式         $Mode $(if ($isFallbackDebugSigned) { '(AllowDebugSigning)' } else { '' })"
Write-Host "  路径         $finalApk"
Write-Host "  versionName  $apkName"
Write-Host "  versionCode  $apkCode"
Write-Host "  大小         $sizeMb MB"
Write-Host "  APK SHA-256  $fileSha256"
Write-Host "  签名状态     $signingStatusText" -ForegroundColor $signingStatusColor
Write-Host "  签名证书 DN  $(if ($signerDn) { $signerDn } else { '(未能提取)' })"
Write-Host "  证书 SHA-256 $(if ($certSha256Formatted) { $certSha256Formatted } else { '(未能提取)' })" -ForegroundColor $(if ($isDebugCert) { "Yellow" } else { "Cyan" })
Write-Host "  验签结果     $(if ($verified) { '通过' } else { '失败' })" -ForegroundColor $(if ($verified) { "Green" } else { "Red" })

if ($Mode -eq 'Debug') {
    Write-Host "  调试提示     Debug 包已启用 BuildConfig.DEBUG=true，连接 Metro 热重载请执行 adb reverse tcp:8081 tcp:8081。" -ForegroundColor DarkCyan
}

if ((-not $verified) -or $signingMismatch) { exit 1 }

# 显式表态。不写这一行时，powershell -File 的退出码可能取决于脚本里最后一个
# 原生命令的 $LASTEXITCODE，出现「明明构建成功却报 exit 1」的假失败。
exit 0
