param(
 [switch]$SkipTypecheck,
 [switch]$FrontendOnly,
 [switch]$StopRunning,
 [switch]$SkipShortcutUpdate
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$desktopDir = Join-Path $root 'desktop'
$manifestPath = Join-Path $root 'desktop/src-tauri/Cargo.toml'
$targetDir = if ($env:CARGO_TARGET_DIR) { [IO.Path]::GetFullPath($env:CARGO_TARGET_DIR) } else { Join-Path $root 'desktop/src-tauri/target-pre' }
$builtExe = Join-Path $targetDir 'release/myframe-desktop.exe'
$preExe = Join-Path $targetDir 'release/TennoLedger-Pre.exe'
$legacyReleaseExe = Join-Path $root 'desktop/src-tauri/target/release/myframe-desktop.exe'

# Ensure Node >= 20 is active on PATH (auto-select latest nvm install if system default is legacy Node).
$nodeMajor = 0
$nodeVer = ''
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
  $nodeMajor = $bestVer.Major
  Write-Output "Selected Node v$bestVer from $bestNode"
 }
}
if ($nodeMajor -lt 20) {
 $detected = if ($nodeVer) { $nodeVer } else { 'not found' }
 throw "Node.js >= 20 is required (detected: $detected). Install Node 20+ or activate it via nvm before running build-pre.ps1."
}

if (-not $FrontendOnly) {
 $allDesktop = @(Get-Process -Name 'TennoLedger-Pre','myframe-desktop' -ErrorAction SilentlyContinue)
 $runningPre = @()
 $runningRelease = @()
 $resolvedPreExe = [IO.Path]::GetFullPath($preExe)
 $resolvedBuiltExe = [IO.Path]::GetFullPath($builtExe)
 foreach ($proc in $allDesktop) {
  $procPath = $null
  try {
   if ($proc.Path) { $procPath = [IO.Path]::GetFullPath($proc.Path) }
  } catch { $procPath = $null }
  if ($procPath -and (($procPath -ieq $resolvedPreExe) -or ($procPath -ieq $resolvedBuiltExe))) {
   $runningPre += $proc
  } elseif ($procPath) {
   $runningRelease += $procPath
  }
 }
 if ($runningRelease.Count -gt 0) {
  Write-Output "Detected running Release instance(s) untouched: $($runningRelease -join ', ')"
  Write-Output "Pre uses dedicated target dir ($targetDir), isolated profile 'org.myframe.desktop.pre', and runs safely side-by-side with Release."
 }
 if ($runningPre.Count -gt 0) {
  if ($StopRunning) {
   Write-Output "Stopping running Pre instance(s) under $targetDir (Release untouched)..."
   foreach ($proc in $runningPre) {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
   }
   $resolvedTargetPrefix = ([IO.Path]::GetFullPath($targetDir)).TrimEnd('\', '/') + '\'
   foreach ($cProc in @(Get-Process -Name 'myframe-collector' -ErrorAction SilentlyContinue)) {
    try {
     if ($cProc.Path -and ([IO.Path]::GetFullPath($cProc.Path)).StartsWith($resolvedTargetPrefix, [StringComparison]::OrdinalIgnoreCase)) {
      Stop-Process -Id $cProc.Id -Force -ErrorAction SilentlyContinue
     }
    } catch {}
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

Write-Output "=== [2/2] Building Pre Tauri release binary into dedicated target dir ($targetDir) ==="
& python (Join-Path $PSScriptRoot 'build_reference_pack.py')
if ($LASTEXITCODE -ne 0) { throw 'Reference artwork pack build failed' }
. (Join-Path $PSScriptRoot 'import-msvc.ps1')
$prevTargetDir = $env:CARGO_TARGET_DIR
$env:CARGO_TARGET_DIR = $targetDir
try {
 & cargo build --manifest-path $manifestPath --release --features custom-protocol,pre-build --bin myframe-desktop --locked
 if ($LASTEXITCODE -ne 0) { throw 'Cargo release build failed for myframe-desktop (pre-build)' }
} finally {
 if ($null -eq $prevTargetDir) {
  Remove-Item Env:CARGO_TARGET_DIR -ErrorAction SilentlyContinue
 } else {
  $env:CARGO_TARGET_DIR = $prevTargetDir
 }
}

if (-not (Test-Path -LiteralPath $builtExe -PathType Leaf)) {
 throw "Expected built Pre binary not found: $builtExe"
}

Copy-Item -LiteralPath $builtExe -Destination $preExe -Force
if (-not (Test-Path -LiteralPath $preExe -PathType Leaf)) {
 throw "Expected Pre executable not found after copy: $preExe"
}

$collectorBuildScript = Join-Path $root 'collector-rs/build-collector.ps1'
if (Test-Path -LiteralPath $collectorBuildScript -PathType Leaf) {
 $preCollectorDir = Join-Path $targetDir 'release/collector'
 Write-Output "=== Staging updated myframe-collector sidecar into $preCollectorDir ==="
 & powershell -NoProfile -ExecutionPolicy Bypass -File $collectorBuildScript -OutDir $preCollectorDir -SkipSelfTest
 if ($LASTEXITCODE -ne 0) { throw 'Failed to stage myframe-collector sidecar for Pre build' }
}

$info = Get-Item -LiteralPath $preExe
$sizeMb = [Math]::Round($info.Length / 1MB, 1)
$shortcutUpdated = $false
$shortcutPath = $null
if (-not $SkipShortcutUpdate) {
 $desktopCandidates = @(
  [Environment]::GetFolderPath('Desktop'),
  (Join-Path $env:USERPROFILE 'Desktop')
 ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique
 foreach ($deskDir in $desktopCandidates) {
  $candidateLnk = Join-Path $deskDir 'TennoLedger (Pre).lnk'
  if (Test-Path -LiteralPath $candidateLnk -PathType Leaf) {
   try {
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($candidateLnk)
    $lnk.TargetPath = $info.FullName
    $lnk.WorkingDirectory = $info.DirectoryName
    $lnk.Save()
    $shortcutUpdated = $true
    $shortcutPath = $candidateLnk
   } catch {
    Write-Warning "Failed to retarget shortcut '$candidateLnk': $($_.Exception.Message)"
   }
  }
 }
}

Write-Output "Pre preview build ready for side-by-side verification:"
Write-Output "  dist        : $(Join-Path $desktopDir 'dist')"
Write-Output "  pre exe     : $($info.FullName) ($sizeMb MB, updated $($info.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')))"
Write-Output "  target dir  : $targetDir (Release target/release/myframe-desktop.exe untouched)"
Write-Output "  profile id  : org.myframe.desktop.pre (isolated AppData, LocalAppData/WebView2, SQLite DBs, DPAPI vaults, catalog cache, notifications)"
Write-Output "  window title: TennoLedger Preview · 天诺手账 (never collides with installed v0.1.20 Release)"
Write-Output "  mutex       : Local\TennoLedger.Desktop.Pre.Singleton.v1"
Write-Output "  updater     : disabled (pre-build)"
Write-Output "  side-by-side: safe to run simultaneously alongside installed Release TennoLedger"
if ($shortcutUpdated) {
 Write-Output "  shortcut    : updated '$shortcutPath' -> $($info.FullName)"
} else {
 Write-Output "  shortcut tip: if your 'TennoLedger (Pre)' shortcut still points to $legacyReleaseExe, update its target to $($info.FullName)"
}
