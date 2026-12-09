param(
 [Parameter(Mandatory=$true)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
 [string]$NotesFile,
 [string]$OutputDirectory,
 [string]$ResourceArchive,
 [string]$Python,
 [string]$KeyDirectory=(Join-Path $env:USERPROFILE '.tauri/TennoLedger'),
 [switch]$SkipPrepare
)
function Resolve-CachedResourceArchive {
 param(
  [Parameter(Mandatory=$true)][string]$RootDir,
  [Parameter(Mandatory=$true)]$ResourcesInfo,
  [string]$ExplicitArchive
 )
 if($ExplicitArchive){
  $resolved=(Resolve-Path -LiteralPath $ExplicitArchive).Path
  if((Get-FileHash -LiteralPath $resolved -Algorithm SHA256).Hash.ToLowerInvariant() -ne $ResourcesInfo.sha256){
   throw 'Build resource archive mismatch'
  }
  return $resolved
 }
 $expected=[string]$ResourcesInfo.sha256
 $expectedBytes=$null
 if($ResourcesInfo.PSObject.Properties['bytes'] -and $null -ne $ResourcesInfo.bytes){
  $expectedBytes=[long]$ResourcesInfo.bytes
 }
 $deps=Join-Path $RootDir 'builds/dependencies'
 $candidates=[Collections.Generic.List[string]]::new()
 $candidates.Add((Join-Path $deps "resources-$expected.zip"))
 if($ResourcesInfo.version){
  $verName="TennoLedger_$($ResourcesInfo.version)_build-resources.zip"
  $candidates.Add((Join-Path $deps $verName))
  $candidates.Add((Join-Path $RootDir "builds/updates/$($ResourcesInfo.version)/$verName"))
 }
 if(Test-Path -LiteralPath $deps -PathType Container){
  foreach($zipItem in (Get-ChildItem -LiteralPath $deps -Filter '*.zip' -File | Sort-Object Name)){
   $candidates.Add($zipItem.FullName)
  }
 }
 $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
 foreach($candidate in $candidates){
  if(-not $seen.Add($candidate)){ continue }
  if(-not (Test-Path -LiteralPath $candidate -PathType Leaf)){ continue }
  $item=Get-Item -LiteralPath $candidate -Force
  if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){ continue }
  if($null -ne $expectedBytes -and $item.Length -ne $expectedBytes){ continue }
  if((Get-FileHash -LiteralPath $candidate -Algorithm SHA256).Hash.ToLowerInvariant() -eq $expected){
   return $candidate
  }
 }
 throw "Build resource archive matching SHA-256 $expected not found in $deps"
}

$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$psExe=if(Get-Command pwsh -ErrorAction SilentlyContinue){'pwsh'}else{'powershell'}
if(-not $Python){$venvPy=Join-Path $root '.venv/Scripts/python.exe';$Python=if(Test-Path -LiteralPath $venvPy){$venvPy}else{'python'}}
elseif($Python -match '[/\\]'){$Python=[IO.Path]::GetFullPath($Python)}
. (Join-Path $PSScriptRoot 'import-msvc.ps1')

# Ensure Node >= 20 is active on PATH (auto-select latest nvm install if system default is legacy Node).
$nodeMajor=0
$nodeVer=''
if(Get-Command node -ErrorAction SilentlyContinue){
 $nodeVer=(& node -v 2>$null)
 if($nodeVer -match '^v(\d+)\.'){$nodeMajor=[int]$matches[1]}
}
if($nodeMajor -lt 20){
 $nvmRoots=@($env:NVM_HOME,(Join-Path $env:LOCALAPPDATA 'Author Software/nvm/installs'),(Join-Path $env:APPDATA 'nvm'))|Where-Object {$_ -and (Test-Path -LiteralPath $_)}
 $bestNode=$null;$bestVer=[Version]'0.0.0'
 foreach($nvmRoot in $nvmRoots){
  foreach($dir in Get-ChildItem -LiteralPath $nvmRoot -Directory -ErrorAction SilentlyContinue){
   if($dir.Name -match '^v?(\d+\.\d+\.\d+)$' -and (Test-Path -LiteralPath (Join-Path $dir.FullName 'node.exe'))){
    $parsed=[Version]$matches[1]
    if($parsed.Major -ge 20 -and $parsed -gt $bestVer){$bestVer=$parsed;$bestNode=$dir.FullName}
   }
  }
 }
 if($bestNode){
  $env:PATH="$bestNode;$env:PATH"
  $nodeMajor=$bestVer.Major
  Write-Output "Selected Node v$bestVer from $bestNode"
 }
}
if($nodeMajor -lt 20){
 $detected=if($nodeVer){$nodeVer}else{'not found'}
 throw "Node.js >= 20 is required (detected: $detected). Install Node 20+ or activate it via nvm before running build-update.ps1."
}

$output=if($OutputDirectory){[IO.Path]::GetFullPath($OutputDirectory)}else{Join-Path $root "builds/updates/$Version"}
if(Test-Path -LiteralPath $output){throw "Preserve existing signed build: $output. Use -OutputDirectory for a fresh candidate."}
& node (Join-Path $PSScriptRoot 'set-version.mjs') $Version
if($LASTEXITCODE -ne 0){throw 'Version synchronization failed'}
if(-not $SkipPrepare){
 $prepare=@('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $PSScriptRoot 'prepare-build.ps1'),'-Python',$Python,'-RebuildCollector')
 if($ResourceArchive){$prepare+=@('-ResourceArchive',(Resolve-Path -LiteralPath $ResourceArchive).Path)}
 & $psExe @prepare
 if($LASTEXITCODE -ne 0){throw 'Build preparation failed'}
}else{
 & $Python (Join-Path $PSScriptRoot 'build_reference_pack.py')
 if($LASTEXITCODE -ne 0){throw 'Reference artwork pack build failed'}
 & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'collector-rs/build-collector.ps1') -OutDir (Join-Path $root 'desktop/src-tauri/collector-bin/myframe-collector')
 if($LASTEXITCODE -ne 0){throw 'Rust collector compilation or self-test failed'}
}
if(-not(Test-Path -LiteralPath (Join-Path $root 'desktop/node_modules'))){
 Push-Location (Join-Path $root 'desktop');try{& npm ci;if($LASTEXITCODE -ne 0){throw 'npm ci failed'}}finally{Pop-Location}
}
$config=Get-Content -LiteralPath (Join-Path $root 'desktop/src-tauri/tauri.conf.json') -Raw -Encoding UTF8|ConvertFrom-Json
if(-not $config.plugins.updater.endpoints.Count){throw 'Update endpoint is missing'}
$oldKey=$env:TAURI_SIGNING_PRIVATE_KEY;$oldPassword=$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
$oldProxy=$env:CARGO_HTTP_PROXY
$tempKeyPath=$null
if(-not [string]::IsNullOrWhiteSpace($oldKey)){
 # CI mode: accept TAURI_SIGNING_PRIVATE_KEY (either existing file path or raw key material) + TAURI_SIGNING_PRIVATE_KEY_PASSWORD
 if(Test-Path -LiteralPath $oldKey){
  $key=(Resolve-Path -LiteralPath $oldKey).Path
 }else{
  $tempKeyPath=Join-Path ([IO.Path]::GetTempPath()) ("tennoledger-updater-"+[Guid]::NewGuid().ToString('N')+".key")
  [IO.File]::WriteAllText($tempKeyPath,$oldKey.Trim()+"`n",[Text.UTF8Encoding]::new($false))
  $key=$tempKeyPath
 }
 $password=[string]$oldPassword
}else{
 $key=Join-Path $KeyDirectory 'updater.key'
 $pubkey=(Get-Content -LiteralPath "$key.pub" -Raw).Trim()
 if($config.plugins.updater.pubkey -ne $pubkey){throw 'Signing key does not match embedded public key; do not rotate it during release'}
 $secure=Import-Clixml -LiteralPath (Join-Path $KeyDirectory 'password.dpapi.xml')
 $password=[Net.NetworkCredential]::new('', $secure).Password
}
$target=if($env:CARGO_TARGET_DIR){[IO.Path]::GetFullPath($env:CARGO_TARGET_DIR)}else{Join-Path $root 'desktop/src-tauri/target'}
try {
 $env:TAURI_SIGNING_PRIVATE_KEY=$key;$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD=$password;$env:CARGO_HTTP_PROXY=''
 Push-Location (Join-Path $root 'desktop')
 try{& (Join-Path $root 'desktop/node_modules/.bin/tauri.cmd') build --features custom-protocol --bundles nsis --ci '--' --locked;if($LASTEXITCODE -ne 0){throw 'Tauri signed NSIS build failed'}}finally{Pop-Location}
 $installer=Get-Item -LiteralPath (Join-Path $target "release/bundle/nsis/TennoLedger_${Version}_x64-setup.exe")
 $nsis=Get-Content -LiteralPath (Join-Path $target 'release/nsis/x64/installer.nsi') -Raw
 foreach($tool in Get-ChildItem -LiteralPath (Join-Path $root 'desktop/src-tauri/src/bin') -Filter '*.rs'){
  if($nsis -match ('File\s+/a\s+"/oname='+[regex]::Escape($tool.BaseName+'.exe')+'"')){throw "Diagnostic executable leaked into installer: $($tool.BaseName)"}
 }
 if(-not(Test-Path -LiteralPath ($installer.FullName+'.sig'))){throw 'Updater signature missing'}
 New-Item -ItemType Directory -Path $output|Out-Null
 Copy-Item -LiteralPath $installer.FullName,($installer.FullName+'.sig') -Destination $output
 New-Item -ItemType Directory -Path (Join-Path $output 'acceptance')|Out-Null
 Copy-Item -LiteralPath (Join-Path $target 'release/myframe-desktop.exe') -Destination (Join-Path $output 'acceptance/myframe-desktop.exe')
 # Tauri restores UNK after bundling; NSIS embeds NSS. Preserve the exact installed EXE for acceptance.
 @'
from pathlib import Path
import sys
p = Path(sys.argv[1])
b = p.read_bytes()
old = b"__TAURI_BUNDLE_TYPE_VAR_UNK"
new = b"__TAURI_BUNDLE_TYPE_VAR_NSS"
assert b.count(old) == 1, "Unexpected Tauri bundle marker"
p.write_bytes(b.replace(old, new))
'@ | & $Python - (Join-Path $output 'acceptance/myframe-desktop.exe')
 if($LASTEXITCODE -ne 0){throw 'Installed binary acceptance baseline preparation failed'}
 $url="https://github.com/SevenThRe/TennoLedger-Releases/releases/download/v$Version/$($installer.Name)"
 $arguments=@((Join-Path $PSScriptRoot 'update-manifest.mjs'),$Version,$url,($installer.FullName+'.sig'),(Join-Path $output 'latest.json'))
 if($NotesFile){$arguments+=(Resolve-Path -LiteralPath $NotesFile).Path}
 & node @arguments
 if($LASTEXITCODE -ne 0){throw 'Update manifest generation failed'}
 $assets=@($installer.Name,($installer.Name+'.sig'),'latest.json')
 $resources=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'build-resources.json') -Raw|ConvertFrom-Json
 if($resources.version -eq $Version){
  $resource=Resolve-CachedResourceArchive -RootDir $root -ResourcesInfo $resources -ExplicitArchive $ResourceArchive
  $resourceName="TennoLedger_${Version}_build-resources.zip";Copy-Item -LiteralPath $resource -Destination (Join-Path $output $resourceName);$assets+=$resourceName
 }
 & $Python (Join-Path $PSScriptRoot 'build_incremental.py') --exe (Join-Path $output 'acceptance/myframe-desktop.exe') --output $output --version $Version
 if($LASTEXITCODE -ne 0){throw 'Incremental range archive generation failed'}
 & $Python (Join-Path $PSScriptRoot 'build_portable.py') --exe (Join-Path $output 'acceptance/myframe-desktop.exe') --output $output --version $Version
 if($LASTEXITCODE -ne 0){throw 'Portable archive generation failed'}
 $portableName="TennoLedger_${Version}_x64-portable.zip"
 $signingPath=$env:TAURI_SIGNING_PRIVATE_KEY
 try {
  $env:TAURI_SIGNING_PRIVATE_KEY=$null
  & (Join-Path $root 'desktop/node_modules/.bin/tauri.cmd') signer sign -f $key (Join-Path $output 'incremental.json') | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Incremental manifest signing failed'}
 } finally {$env:TAURI_SIGNING_PRIVATE_KEY=$signingPath}
 $assets+=@($portableName,'incremental.json','incremental.json.sig','incremental.bin')
 $lines=@($assets|ForEach-Object {"$((Get-FileHash -LiteralPath (Join-Path $output $_) -Algorithm SHA256).Hash.ToLowerInvariant())  $_"})
 [IO.File]::WriteAllText((Join-Path $output 'SHA256SUMS.txt'),($lines -join "`n")+"`n")
 & $psExe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'verify-update.ps1') -Manifest (Join-Path $output 'latest.json') -Python $Python
 if($LASTEXITCODE -ne 0){throw 'Signed installer failed cryptographic verification'}
 Write-Output "Signed standalone installer, portable archive, and updater artifacts verified: $output"
} finally {$env:TAURI_SIGNING_PRIVATE_KEY=$oldKey;$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD=$oldPassword;$env:CARGO_HTTP_PROXY=$oldProxy;$password=$null;if($tempKeyPath -and (Test-Path -LiteralPath $tempKeyPath)){Remove-Item -LiteralPath $tempKeyPath -Force -ErrorAction SilentlyContinue}}
