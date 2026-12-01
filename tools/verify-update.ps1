param([Parameter(Mandatory=$true)][string]$Manifest,[string]$Python)
$ErrorActionPreference='Stop'
$psExe=if(Get-Command pwsh -ErrorAction SilentlyContinue){'pwsh'}else{'powershell'}
if($Python -and $Python -match '[/\\]'){$Python=[IO.Path]::GetFullPath($Python)}
if(-not $env:VSCMD_VER){
 $rerun=@('-NoProfile','-ExecutionPolicy','Bypass','-File',$PSCommandPath,'-Manifest',[IO.Path]::GetFullPath($Manifest))
 if($Python){$rerun+=@('-Python',$Python)}
 & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'with-msvc.ps1') $psExe @rerun
 exit $LASTEXITCODE
}
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pythonBin=if($Python){$Python}elseif(Test-Path -LiteralPath (Join-Path $root '.venv/Scripts/python.exe')){Join-Path $root '.venv/Scripts/python.exe'}else{'python'}
$previous=$env:MYFRAME_UPDATE_MANIFEST
try {
 $manifestPath=(Resolve-Path -LiteralPath $Manifest).Path
 $folder=Split-Path $manifestPath
 $version=(Get-Content -LiteralPath $manifestPath -Raw|ConvertFrom-Json).version
 $env:MYFRAME_UPDATE_MANIFEST=$manifestPath
 Push-Location "$root/desktop/src-tauri"
 try {
  $cargoArguments=@('test','--bin','myframe-desktop','--offline','actual_signed_installer_accepts_original_and_rejects_tampering','--','--ignored')
  & cargo @cargoArguments
  if($LASTEXITCODE -ne 0){throw 'Signed update verification failed'}
  if(Test-Path -LiteralPath (Join-Path $folder 'incremental.json')){
   $incArgs=@('test','--bin','myframe-desktop','--offline','actual_signed_incremental_manifest_and_archive','--','--ignored')
   & cargo @incArgs
   if($LASTEXITCODE -ne 0){throw 'Signed incremental update verification failed'}
  }
  $portableArchive=Join-Path $folder "TennoLedger_${version}_x64-portable.zip"
  if(Test-Path -LiteralPath $portableArchive){
   $portableArgs=@((Join-Path $PSScriptRoot 'build_portable.py'),'--verify','--output',$folder,'--version',$version)
   $acceptanceExe=Join-Path $folder 'acceptance/myframe-desktop.exe'
   if(Test-Path -LiteralPath $acceptanceExe){$portableArgs+=@('--exe',$acceptanceExe)}
   & $pythonBin @portableArgs
   if($LASTEXITCODE -ne 0){throw 'Portable archive verification failed'}
  }

 } finally {Pop-Location}
} finally {$env:MYFRAME_UPDATE_MANIFEST=$previous}
