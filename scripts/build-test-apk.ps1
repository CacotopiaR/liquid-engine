# Supervisor test build: fresh ASCII mirror, no removal of existing directories.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$BuildRoot,
  [string]$SourceRoot = '',
  [string]$NodeExe = $env:NODE_EXE,
  [string]$JavaHome = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'C:\Program Files\Java\jdk-17' }),
  [string]$AndroidHome = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { '' }),
  [string]$GradleUserHome = $(if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { '' }),
  [string]$BuildToolsVersion = '35.0.0',
  [string]$BaselineFile = 'docs\build-input-baseline-0.2.8.json',
  [string]$ExpectedVersion = '',
  [string]$ExpectedVersionCode = '',
  [switch]$PrepareOnly
)
$ErrorActionPreference = 'Stop'
if (-not $AndroidHome) { throw 'Please set ANDROID_HOME or pass -AndroidHome' }
if (-not $SourceRoot) { $SourceRoot = Split-Path -Parent $PSScriptRoot }
$source = [IO.Path]::GetFullPath($SourceRoot).TrimEnd('\')
$target = [IO.Path]::GetFullPath($BuildRoot).TrimEnd('\')
if (-not (Test-Path -LiteralPath (Join-Path $source 'apps\mobile\app.json'))) {
  throw "Invalid source root (missing apps\mobile\app.json): $source"
}
if ((Split-Path -Leaf $target) -notmatch '^le-test-[0-9]{8}-[0-9]{6}$') {
  throw 'Build root directory name must match le-test-YYYYMMDD-HHMMSS'
}
if (Test-Path -LiteralPath $target) {
  throw "Refusing existing build root: $target"
}
if (-not $NodeExe) {
  $NodeExe = (Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
}
if (-not $NodeExe) { throw 'Unable to locate node.exe; add Node.js to PATH or pass -NodeExe' }
$node = $NodeExe
$nodeBin = Split-Path -Parent $node
$buildToolsDir = Join-Path $AndroidHome "build-tools\$BuildToolsVersion"
$platformToolsDir = Join-Path $AndroidHome 'platform-tools'
$env:JAVA_HOME = $JavaHome
$env:ANDROID_HOME = $AndroidHome
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
if ($GradleUserHome) { $env:GRADLE_USER_HOME = $GradleUserHome }
$env:NODE_EXE = $node
$env:NODE_ENV = 'production'
$env:PATH = "$nodeBin;$env:JAVA_HOME\bin;$platformToolsDir;$buildToolsDir;$env:PATH"
foreach ($p in @($node, "$env:JAVA_HOME\bin\java.exe")) {
  if (-not (Test-Path -LiteralPath $p)) { throw "Missing build tool: $p" }
}
foreach ($dir in @('node_modules\@liquid','apps\mobile\node_modules\@liquid')) {
  $full = Join-Path $source $dir
  if (Test-Path -LiteralPath $full) {
    foreach ($link in Get-ChildItem -LiteralPath $full -Force) {
      if ($link.LinkType -ne 'SymbolicLink') { throw "Unexpected workspace link: $($link.FullName)" }
    }
  }
}
Write-Output "Fresh mirror: $source -> $target"
# Copy dependency files as-is, preserve symlinks, exclude junctions, never invoke pnpm/install scripts.
& robocopy $source $target /E /SL /XJ /NFL /NDL /NJH /NJS /XD .git .expo build .gradle dist dist-web dist-verify .shots4 .tmp-shots '.backup-*' .acl-recovery /XF '*.log'
if ($LASTEXITCODE -gt 7) { throw "Mirror failed: $LASTEXITCODE" }
# Package build/ directories contain shipped JS (not app build outputs); restore them intact.
& robocopy (Join-Path $source 'node_modules') (Join-Path $target 'node_modules') /E /SL /XJ /NFL /NDL /NJH /NJS /XD .cache .gradle
if ($LASTEXITCODE -gt 7) { throw "Dependency mirror failed: $LASTEXITCODE" }
& $node (Join-Path $source 'scripts\verify-build-input.cjs') $target $BaselineFile
if ($LASTEXITCODE -ne 0) { throw 'Mirrored business sources differ from tested inputs' }
& (Join-Path $source 'scripts\prepare-mirror-links.ps1') -BuildRoot $target
# Validate all runtime/build resolutions are contained by this mirror, not the original source.
Push-Location $target
try {
  & $node (Join-Path $source 'scripts\verify-mirror-dependencies.cjs')
  if ($LASTEXITCODE -ne 0) { throw 'Dependency resolution escapes build mirror' }
} finally { Pop-Location }
$appDir = Join-Path $target 'apps\mobile'
$androidDir = Join-Path $appDir 'android'
$app = Get-Content -LiteralPath (Join-Path $appDir 'app.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$pkg = Get-Content -LiteralPath (Join-Path $appDir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$gradle = Get-Content -LiteralPath (Join-Path $androidDir 'app\build.gradle') -Raw
$name = [regex]::Match($gradle, 'versionName\s+"([^"]+)"').Groups[1].Value
$code = [regex]::Match($gradle, 'versionCode\s+(\d+)').Groups[1].Value
if ($name -ne $app.expo.version -or $name -ne $pkg.version -or $code -ne [string]$app.expo.android.versionCode) {
  throw "Version configuration differs: build.gradle=$name($code), app.json=$($app.expo.version)($($app.expo.android.versionCode)), package.json=$($pkg.version)"
}
$targetVersion = if ($ExpectedVersion) { $ExpectedVersion } else { [string]$app.expo.version }
$targetCode = if ($ExpectedVersionCode) { $ExpectedVersionCode } else { [string]$app.expo.android.versionCode }
if ($name -ne $targetVersion -or $code -ne $targetCode) {
  throw "Expected release $targetVersion / code $targetCode, got $name / code $code"
}
if ($PrepareOnly) { Write-Output "PREPARED_ONLY=$target"; exit 0 }
Push-Location $appDir
try {
  $assets = Join-Path $androidDir 'app\src\main\assets'
  New-Item -ItemType Directory -Path $assets -Force | Out-Null
  $bundleJsTmp = Join-Path $target 'index.android.bundle.js'
  $bundleOut = Join-Path $assets 'index.android.bundle'
  & $node (Join-Path $target 'node_modules\@expo\cli\build\bin\cli') export:embed --entry-file (Join-Path $appDir 'index.js') --platform android --dev false --reset-cache --bundle-output $bundleJsTmp --assets-dest $assets
  if ($LASTEXITCODE -ne 0) { throw 'Android JS bundle failed' }
  $hermescExe = Join-Path $target 'node_modules\react-native\sdks\hermesc\win64-bin\hermesc.exe'
  if (-not (Test-Path -LiteralPath $hermescExe)) { throw "Missing hermesc compiler: $hermescExe" }
  & $hermescExe -emit-binary -O -w -out $bundleOut $bundleJsTmp
  if ($LASTEXITCODE -ne 0) { throw 'Hermes bytecode compilation failed' }
  Remove-Item -LiteralPath $bundleJsTmp -Force -ErrorAction SilentlyContinue
} finally { Pop-Location }
Push-Location $androidDir
try {
  $env:PATH = "$androidDir;$env:PATH"
  & cmd /c 'gradlew.bat assembleRelease --no-daemon'
  if ($LASTEXITCODE -ne 0) { throw 'Gradle assembleRelease failed' }
} finally { Pop-Location }
$apk = Join-Path $androidDir 'app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path -LiteralPath $apk)) { throw 'No release APK produced' }
$aapt = Join-Path $buildToolsDir 'aapt.exe'
$badging = & $aapt dump badging $apk
if ($LASTEXITCODE -ne 0) { throw 'aapt failed' }
$text = $badging -join "`n"
if ($text -notmatch "versionName='$([regex]::Escape($name))'" -or $text -notmatch "versionCode='$([regex]::Escape($code))'") {
  throw "APK actual version differs from expected $name ($code)"
}
$apksigner = Join-Path $buildToolsDir 'apksigner.bat'
& $apksigner verify --verbose --print-certs $apk
if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed' }
$dist = Join-Path $source 'dist'
New-Item -ItemType Directory -Path $dist -Force | Out-Null
$final = Join-Path $dist "LiquidEngine-$name.apk"
if (Test-Path -LiteralPath $final) { throw "Refusing to overwrite existing $name APK: $final" }
Copy-Item -LiteralPath $apk -Destination $final
Get-FileHash -LiteralPath $final -Algorithm SHA256
Write-Output "APK_READY=$final"
exit 0
