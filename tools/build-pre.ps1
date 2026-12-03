param(
 [switch]$SkipTypecheck,
 [switch]$FrontendOnly,
 [switch]$StopRunning
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$desktopDir = Join-Path $root 'desktop'
$manifestPath = Join-Path $root 'desktop/src-tauri/Cargo.toml'
$targetDir = if ($env:CARGO_TARGET_DIR) { [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR) } else { Join-Path $root 'desktop/src-tauri/target' }
$preExe = Join-Path $targetDir 'release/myframe-desktop.exe'

# Ensure Node >= 20 is active on PATH (auto-select latest nvm install if system default is legacy Node).
$nodeMajor = 0
if (Get-Command node -ErrorAction SilentlyContinue) {
 $nodeVer = (& node -v 2>$null)
 if ($nodeVer -match '^v(\d+)\.') { $nodeMajor = [int]$matches[1] }
}
if ($nodeMajor -lt 20) {
 $nvmRoots = @($env:NVM_HOME, (Join-Path $env:LOCALAPPDATA 'Author Software/nvm/installs'), (Join-Path $env:APPDATA 'nvm')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
 $bestNode = $null
 $bestVer = [Version]'0.0.0'
 foreach ($nvmRoot in $nvmRoots) {
  foreach ($dir in Get-ChildItem -LiteralPath $nvmRoot -Directory -ErrorAction SilentlyContinue) {
   if ($dir.Name -match '^v?(\d+\.\d+\.\d+)$' -and (Test-Path -LiteralPath (Join-Path $dir.FullName 'node.exe'))) {
    $parsed = [Version]$matches[1]
    if ($parsed.Major -ge 20 -and $parsed -gt $bestVer) {
     $bestVer = $parsed
     $bestNode = $dir.FullName
    }
   }
  }
 }
 if ($bestNode) {
  $env:PATH = "$bestNode;$env:PATH"
  Write-Output "Selected Node v$bestVer from $bestNode"
 }
}

if (-not $FrontendOnly) {
 $runningPre = @(Get-Process -Name 'myframe-desktop' -ErrorAction SilentlyContinue | Where-Object {
  try { $_.Path -and ([IO.Path]::GetFullPath($_.Path) -ieq [IO.Path]::GetFullPath($preExe)) } catch { $false }
 })
 if ($runningPre.Count -gt 0) {
  if ($StopRunning) {
   Write-Output "Stopping running Pre instance(s) of myframe-desktop.exe..."
   foreach ($proc in $runningPre) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
   }
   Start-Sleep -Milliseconds 600
  } else {
   throw "Pre executable is currently running ($preExe). Close 'TennoLedger (Pre)' or re-run with -StopRunning."
  }
 }
}

Write-Output '=== [1/2] Building frontend dist (desktop/dist) ==='
Push-Location $desktopDir
try {
 if (-not $SkipTypecheck) {
  & npx tsc --noEmit
  if ($LASTEXITCODE -ne 0) { throw 'TypeScript typecheck failed (tsc --noEmit)' }
 }
 & npx vite build
 if ($LASTEXITCODE -ne 0) { throw 'Frontend Vite build failed' }
} finally {
 Pop-Location
}

if ($FrontendOnly) {
 Write-Output "Pre frontend dist ready: $(Join-Path $desktopDir 'dist')"
 exit 0
}

Write-Output '=== [2/2] Building Pre Tauri release binary (custom-protocol) ==='
& python (Join-Path $PSScriptRoot 'build_reference_pack.py')
if ($LASTEXITCODE -ne 0) { throw 'Reference artwork pack build failed' }
. (Join-Path $PSScriptRoot 'import-msvc.ps1')
& cargo build --manifest-path $manifestPath --release --features custom-protocol,pre-build --bin myframe-desktop --locked
if ($LASTEXITCODE -ne 0) { throw 'Cargo release build failed for myframe-desktop' }

if (-not (Test-Path -LiteralPath $preExe -PathType Leaf)) {
 throw "Expected Pre binary not found: $preExe"
}

$info = Get-Item -LiteralPath $preExe
$sizeMb = [Math]::Round($info.Length / 1MB, 1)
Write-Output "Pre build ready for desktop shortcut verification:"
Write-Output "  dist: $(Join-Path $desktopDir 'dist')"
Write-Output "  exe : $($info.FullName) ($sizeMb MB, updated $($info.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')))"
