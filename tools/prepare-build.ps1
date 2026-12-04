param(
 [string]$ResourceArchive,
 [string]$Python='python',
 [switch]$RebuildCollector
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$psExe=if(Get-Command pwsh -ErrorAction SilentlyContinue){'pwsh'}else{'powershell'}
$arguments=@((Join-Path $PSScriptRoot 'prepare_resources.py'))
if($ResourceArchive){$arguments+=@('--archive',(Resolve-Path -LiteralPath $ResourceArchive).Path)}
& $Python @arguments
if($LASTEXITCODE -ne 0){throw 'Build resource preparation failed'}
& $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'fetch_helper.ps1')
if($LASTEXITCODE -ne 0){throw 'Helper preparation failed'}
& $Python (Join-Path $PSScriptRoot 'build_reference_pack.py')
if($LASTEXITCODE -ne 0){throw 'Reference artwork pack build failed'}
$collectorDir=Join-Path $root 'desktop/src-tauri/collector-bin/myframe-collector'
$collector=Join-Path $collectorDir 'myframe-collector.exe'
$legacyInternal=Join-Path $collectorDir '_internal'
if($RebuildCollector -or -not(Test-Path -LiteralPath $collector) -or (Test-Path -LiteralPath $legacyInternal)){
 & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'collector-rs/build-collector.ps1') -OutDir $collectorDir
 if($LASTEXITCODE -ne 0){throw 'Rust collector compilation or self-test failed'}
}
Write-Output 'Build resources, pinned helper, notification dependency and collector are ready.'
