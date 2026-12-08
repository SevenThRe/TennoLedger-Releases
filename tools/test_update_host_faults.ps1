$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$programCs = Join-Path $repoRoot 'desktop\src-tauri\update-host\Program.cs'

$csc = @(
  "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
  "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $csc) { throw 'csc.exe not found' }

function Get-Sha256Hex([string]$path) {
  return (Get-FileHash -Algorithm SHA256 -Path $path).Hash.ToLowerInvariant()
}

$work = Join-Path ([System.IO.Path]::GetTempPath()) ("tl-updater-faults-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $work | Out-Null

try {
  $updateExe = Join-Path $work 'TennoLedger.Update.exe'
  & $csc /nologo /optimize+ /reference:System.Web.Extensions.dll /out:$updateExe $programCs
  if ($LASTEXITCODE -ne 0) { throw 'Failed to compile Program.cs' }

  # Build minimal stub app that writes ready and optionally holds ack.lock for 6.5s
  $stubCs = Join-Path $work 'StubApp.cs'
  @'
using System;
using System.IO;
using System.Threading;
class StubApp {
  static int Main(string[] args) {
    var token = Environment.GetEnvironmentVariable("TENNOLEDGER_UPDATE_ACK");
    var root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    if (!string.IsNullOrEmpty(token)) {
      var stage = Path.Combine(root, ".tennoledger-update", token);
      File.WriteAllText(Path.Combine(stage, "ready"), "ready");
      var marker = Path.Combine(stage, "stub-args.txt");
      File.WriteAllText(marker, string.Join(" ", args));
      var holdPath = Path.Combine(stage, "hold-ack-lock");
      if (File.Exists(holdPath)) {
        using (var fs = new FileStream(Path.Combine(stage, "ack.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) {
          Thread.Sleep(6500);
        }
      }
      Thread.Sleep(1500);
      File.WriteAllText(Path.Combine(stage, "stub-survived.txt"), "alive");
    }
    return 0;
  }
}
'@ | Set-Content -Path $stubCs -Encoding UTF8

  $oldStub = Join-Path $work 'old-stub.exe'
  $newStub = Join-Path $work 'new-stub.exe'
  & $csc /nologo /out:$oldStub $stubCs
  if ($LASTEXITCODE -ne 0) { throw 'Failed to compile old stub' }
  Copy-Item $oldStub $newStub -Force
  # Append distinct bytes after PE? Instead compile slightly different constant so PE stays valid and hash differs
  $stubNewCs = Join-Path $work 'StubAppNew.cs'
  (Get-Content $stubCs -Raw).Replace('alive', 'alive-new-v2') | Set-Content -Path $stubNewCs -Encoding UTF8
  & $csc /nologo /out:$newStub $stubNewCs
  if ($LASTEXITCODE -ne 0) { throw 'Failed to compile new stub' }

  $oldExeHash = Get-Sha256Hex $oldStub
  $newExeHash = Get-Sha256Hex $newStub

  # === FAULT 1 (RS-NET-01): --recover ack.lock timeout on mixed-version install ===
  Write-Host '[TEST 1] RS-NET-01: --recover exception must NOT mark mixed install rolled-back or delete pending'
  $root1 = Join-Path $work 'install1'
  $token1 = 'fault-recover-0001'
  $stage1 = Join-Path $root1 ".tennoledger-update\$token1"
  New-Item -ItemType Directory -Force -Path (Join-Path $root1 'helper'), (Join-Path $stage1 'backup\helper') | Out-Null

  Copy-Item $newStub (Join-Path $root1 'myframe-desktop.exe') -Force
  Copy-Item $oldStub (Join-Path $stage1 'backup\myframe-desktop.exe') -Force
  Set-Content -Path (Join-Path $root1 'helper\dep.dll') -Value 'OLD-DEP-CONTENT' -NoNewline
  Set-Content -Path (Join-Path $stage1 'backup\helper\dep.dll') -Value 'OLD-DEP-CONTENT' -NoNewline
  $oldDepHash = Get-Sha256Hex (Join-Path $root1 'helper\dep.dll')

  $plan1 = @{
    parent = 0
    root = $root1
    token = $token1
    version = '0.2.0'
    portable = $true
    files = @(
      @{ path = 'myframe-desktop.exe'; sha256 = $newExeHash; before = $oldExeHash; size = (Get-Item $newStub).Length },
      @{ path = 'helper/dep.dll'; sha256 = $oldDepHash; before = $oldDepHash; size = (Get-Item (Join-Path $root1 'helper\dep.dll')).Length }
    )
    remove = @()
  } | ConvertTo-Json -Depth 5
  Set-Content -Path (Join-Path $stage1 'plan.json') -Value $plan1 -Encoding UTF8
  Set-Content -Path (Join-Path $stage1 'state') -Value 'applying' -NoNewline
  Set-Content -Path (Join-Path $root1 '.tennoledger-update\pending') -Value $token1 -NoNewline

  $ackLock1 = [System.IO.File]::Open((Join-Path $stage1 'ack.lock'), [System.IO.FileMode]::OpenOrCreate, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
  try {
    $proc1 = Start-Process -FilePath $updateExe -ArgumentList "`"$stage1`"", '--recover' -NoNewWindow -PassThru -Wait
    $exit1 = $proc1.ExitCode
  } finally {
    $ackLock1.Dispose()
  }

  $state1 = (Get-Content (Join-Path $stage1 'state') -Raw).Trim()
  $pending1Exists = Test-Path (Join-Path $root1 '.tennoledger-update\pending')
  if ($exit1 -ne 1) { throw "RS-NET-01 failed: expected exit code 1, got $exit1" }
  if ($state1 -eq 'rolled-back') { throw 'RS-NET-01 failed: mixed install falsely marked rolled-back!' }
  if (-not $pending1Exists) { throw 'RS-NET-01 failed: pending file was deleted on mixed install!' }

  # Subsequent clean --recover MUST now restore myframe-desktop.exe back to old hash cleanly
  $proc1b = Start-Process -FilePath $updateExe -ArgumentList "`"$stage1`"", '--recover' -NoNewWindow -PassThru -Wait
  if ($proc1b.ExitCode -ne 0) { throw "RS-NET-01 retry recover failed with exit $($proc1b.ExitCode)" }
  $restoredHash1 = Get-Sha256Hex (Join-Path $root1 'myframe-desktop.exe')
  if ($restoredHash1 -ne $oldExeHash) { throw 'RS-NET-01 retry recover did not restore old exe!' }
  Write-Host '  [PASS] RS-NET-01'

  # === FAULT 2 (RS-NET-02 + RS-NET-34): post-ready ack.lock timeout must NOT kill or roll back new app, and must pass --portable ===
  Write-Host '[TEST 2] RS-NET-02 + RS-NET-34: post-ready exception must NOT kill/rollback new app, and preserves --portable'
  $root2 = Join-Path $work 'install2'
  $token2 = 'fault-commit-0002'
  $stage2 = Join-Path $root2 ".tennoledger-update\$token2"
  New-Item -ItemType Directory -Force -Path (Join-Path $stage2 'files') | Out-Null

  Copy-Item $oldStub (Join-Path $root2 'myframe-desktop.exe') -Force
  Copy-Item $newStub (Join-Path $stage2 'files\myframe-desktop.exe') -Force
  Set-Content -Path (Join-Path $stage2 'hold-ack-lock') -Value '1' -NoNewline

  $plan2 = @{
    parent = 0
    root = $root2
    token = $token2
    version = '0.2.0'
    portable = $true
    files = @(
      @{ path = 'myframe-desktop.exe'; sha256 = $newExeHash; before = $oldExeHash; size = (Get-Item $newStub).Length }
    )
    remove = @()
  } | ConvertTo-Json -Depth 5
  Set-Content -Path (Join-Path $stage2 'plan.json') -Value $plan2 -Encoding UTF8
  Set-Content -Path (Join-Path $stage2 'state') -Value 'prepared' -NoNewline
  Set-Content -Path (Join-Path $root2 '.tennoledger-update\pending') -Value $token2 -NoNewline

  $proc2 = Start-Process -FilePath $updateExe -ArgumentList "`"$stage2`"" -NoNewWindow -PassThru -Wait
  Start-Sleep -Milliseconds 3000

  $installedHash2 = Get-Sha256Hex (Join-Path $root2 'myframe-desktop.exe')
  $state2 = (Get-Content (Join-Path $stage2 'state') -Raw).Trim()
  $survived2 = Test-Path (Join-Path $stage2 'stub-survived.txt')
  $stubArgs2 = if (Test-Path (Join-Path $stage2 'stub-args.txt')) { (Get-Content (Join-Path $stage2 'stub-args.txt') -Raw).Trim() } else { '' }

  if ($installedHash2 -ne $newExeHash) { throw 'RS-NET-02 failed: confirmed new exe was rolled back to old!' }
  if ($state2 -eq 'rolled-back') { throw 'RS-NET-02 failed: state overwritten to rolled-back after ready!' }
  if (-not $survived2) { throw 'RS-NET-02 failed: confirmed new app was killed!' }
  if ($stubArgs2 -ne '--portable') { throw "RS-NET-34 failed: expected --portable arg, got '$stubArgs2'" }
  Write-Host '  [PASS] RS-NET-02 & RS-NET-34'

  Write-Host 'ALL UPDATER FAULT-INJECTION GATES PASSED'
} finally {
  Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $work
}
