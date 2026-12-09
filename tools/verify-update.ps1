param([Parameter(Mandatory=$true)][string]$Manifest,[string]$Python,[switch]$UseCargoTest)
$ErrorActionPreference='Stop'
if($Python -and $Python -match '[/\\]'){$Python=[IO.Path]::GetFullPath($Python)}
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pythonBin=if($Python){$Python}elseif(Test-Path -LiteralPath (Join-Path $root '.venv/Scripts/python.exe')){Join-Path $root '.venv/Scripts/python.exe'}else{'python'}
$previous=$env:MYFRAME_UPDATE_MANIFEST
try {
 $manifestPath=(Resolve-Path -LiteralPath $Manifest).Path
 $folder=Split-Path $manifestPath
 $utf8=[Text.UTF8Encoding]::new($false)
 $version=([IO.File]::ReadAllText($manifestPath,$utf8)|ConvertFrom-Json).version
 $tauriConfPath=Join-Path $root 'desktop/src-tauri/tauri.conf.json'
 if($UseCargoTest){
  . (Join-Path $PSScriptRoot 'import-msvc.ps1')
  $env:MYFRAME_UPDATE_MANIFEST=$manifestPath
  Push-Location "$root/desktop/src-tauri"
  try {
   $testNames=@('actual_signed_installer_accepts_original_and_rejects_tampering')
   if(Test-Path -LiteralPath (Join-Path $folder 'incremental.json')){
    $testNames+='actual_signed_incremental_manifest_and_archive'
   }
   $cargoArguments=@('test','--bin','myframe-desktop','--offline','--','--ignored')+$testNames
   & cargo @cargoArguments
   if($LASTEXITCODE -ne 0){throw 'Signed update verification failed'}
  } finally {Pop-Location}
 }else{
  & $pythonBin (Join-Path $PSScriptRoot 'verify_release_crypto.py') --manifest $manifestPath --tauri-conf $tauriConfPath
  if($LASTEXITCODE -ne 0){throw 'Signed update verification failed'}
 }
 $portableArchive=Join-Path $folder "TennoLedger_${version}_x64-portable.zip"
 if(Test-Path -LiteralPath $portableArchive){
  $portableArgs=@((Join-Path $PSScriptRoot 'build_portable.py'),'--verify','--output',$folder,'--version',$version)
  $acceptanceExe=Join-Path $folder 'acceptance/myframe-desktop.exe'
  if(Test-Path -LiteralPath $acceptanceExe){$portableArgs+=@('--exe',$acceptanceExe)}
  & $pythonBin @portableArgs
  if($LASTEXITCODE -ne 0){throw 'Portable archive verification failed'}
 }
 $sumsPath=Join-Path $folder 'SHA256SUMS.txt'
 if(Test-Path -LiteralPath $sumsPath){
  $tauriConf=Get-Content -LiteralPath $tauriConfPath -Raw -Encoding UTF8|ConvertFrom-Json
  $pubkey=[string]$tauriConf.plugins.updater.pubkey
  $sha256=[Security.Cryptography.SHA256]::Create()
  try {
   $pubkeyHash=([BitConverter]::ToString($sha256.ComputeHash($utf8.GetBytes($pubkey)))).Replace('-','').ToLowerInvariant()
  } finally {$sha256.Dispose()}
  $sumsHash=(Get-FileHash -LiteralPath $sumsPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $receipt=[ordered]@{
   version=$version
   sha256sums=$sumsHash
   pubkey_sha256=$pubkeyHash
  }
  [IO.File]::WriteAllText((Join-Path $folder '.verified.sha256'),($receipt|ConvertTo-Json -Compress)+"`n",$utf8)
 }
} finally {$env:MYFRAME_UPDATE_MANIFEST=$previous}
