param([Parameter(Mandatory=$true)][string]$BuildRoot)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($BuildRoot).TrimEnd('\')
if((Split-Path -Leaf $root) -notmatch '^le-test-[0-9]{8}-[0-9]{6}$'){throw 'Unexpected mirror root'}
foreach($item in @(
  @('node_modules\@liquid','app','..\..\apps\mobile'),
  @('node_modules\@liquid','core','..\..\packages\core'),
  @('node_modules\@liquid','state','..\..\packages\state'),
  @('node_modules\@liquid','types','..\..\packages\types'),
  @('apps\mobile\node_modules\@liquid','core','..\..\..\..\packages\core'),
  @('apps\mobile\node_modules\@liquid','state','..\..\..\..\packages\state'),
  @('apps\mobile\node_modules\@liquid','types','..\..\..\..\packages\types')
)) {
  $parent=Join-Path $root $item[0]
  New-Item -ItemType Directory -Path $parent -Force | Out-Null
  $link=Join-Path $parent $item[1]
  if(-not(Test-Path -LiteralPath $link)) {
    if(Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue){throw "Existing broken link: $link"}
    Push-Location $parent
    try { & cmd /c "mklink /D $($item[1]) $($item[2])";if($LASTEXITCODE -ne 0){throw 'mklink failed'} } finally {Pop-Location}
  }
}
