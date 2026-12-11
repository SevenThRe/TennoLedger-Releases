# PowerShell Verification Script for MyFrame / TennoLedger
# Enforces all 7 verification stages with root cause fix instructions.

$ErrorActionPreference = "Stop"
$env:CARGO_INCREMENTAL = "0"
$ROOT_DIR = $PSScriptRoot

function Fail-WithFix {
    param(
        [string]$Stage,
        [string]$Fix
    )
    Write-Host ""
    Write-Host "[VERIFY FAILED] $Stage" -ForegroundColor Red
    Write-Host "HOW TO FIX ROOT CAUSE: $Fix" -ForegroundColor Yellow
    exit 1
}

# Resolve Python executable
$PYTHON = "python"
if (Test-Path "$ROOT_DIR\.venv\Scripts\python.exe") {
    $PYTHON = "$ROOT_DIR\.venv\Scripts\python.exe"
}

# Resolve Ruff executable (fail loudly if missing; never silently pass)
$RUFF_MODE = $null
$RUFF_BIN = $null
if (Test-Path "$ROOT_DIR\.venv\Scripts\ruff.exe") {
    $RUFF_MODE = "direct"
    $RUFF_BIN = "$ROOT_DIR\.venv\Scripts\ruff.exe"
} elseif (Get-Command ruff -ErrorAction SilentlyContinue) {
    $RUFF_MODE = "direct"
    $RUFF_BIN = (Get-Command ruff).Source
} elseif (Get-Command uvx -ErrorAction SilentlyContinue) {
    $RUFF_MODE = "uvx"
    $RUFF_BIN = (Get-Command uvx).Source
} else {
    Fail-WithFix "Python Static Lint (ruff)" "Install ruff in .venv or PATH (or install uv/uvx) so Stage 3 can run Python static linting."
}

# Verify Node.js >= 24.7 (required for node:test, --experimental-strip-types, and ML-KEM crypto.encapsulate/decapsulate)
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Fail-WithFix "Node.js Toolchain" "Install Node.js >= 24.7 (or switch nvm to a v24.7+ release) before running verify.ps1."
}
$nodeVersionRaw = (& node -v).Trim()
if ($nodeVersionRaw -match '^v(\d+)\.(\d+)\.') {
    $nodeMajor = [int]$matches[1]
    $nodeMinor = [int]$matches[2]
    if ($nodeMajor -lt 24 -or ($nodeMajor -eq 24 -and $nodeMinor -lt 7)) {
        Fail-WithFix "Node.js Toolchain" "Found Node $nodeVersionRaw, but TennoLedger requires Node >= 24.7 with crypto.encapsulate/decapsulate. Switch nvm or prepend Node 24.7+ to PATH."
    }
} else {
    Fail-WithFix "Node.js Toolchain" "Could not parse 'node -v' output: $nodeVersionRaw"
}
& node -e "const c=require('node:crypto'); process.exit(typeof c.encapsulate==='function'&&typeof c.decapsulate==='function'?0:1);"
if ($LASTEXITCODE -ne 0) {
    Fail-WithFix "Node.js Toolchain" "Found Node $nodeVersionRaw, but crypto.encapsulate/decapsulate (ML-KEM) is missing; upgrade to Node >= 24.7."
}

Write-Host "=== [1/7] Hard Architectural Boundaries & Lint Checks ===" -ForegroundColor Cyan
& $PYTHON "$ROOT_DIR\tools\check_boundaries.py" "$ROOT_DIR"
if ($LASTEXITCODE -ne 0) {
    Fail-WithFix "Hard Architectural Boundaries" "Fix boundary violations reported above by tools/check_boundaries.py (pure model isolation, no .no_proxy() in production, no silent lint suppressions, no raw credential leaks, valid skill hygiene)."
}

# PowerShell 5.1 AST syntax check across verify.ps1 and all tools/**/*.ps1 scripts
$psFiles = @((Get-Item -LiteralPath "$ROOT_DIR\verify.ps1"))
if (Test-Path -LiteralPath "$ROOT_DIR\tools") {
    $psFiles += Get-ChildItem -Path "$ROOT_DIR\tools" -Filter "*.ps1" -Recurse -File
}
$psAstErrors = @()
foreach ($psFile in $psFiles) {
    $tokens = $null
    $parseErrors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($psFile.FullName, [ref]$tokens, [ref]$parseErrors)
    if ($parseErrors -and $parseErrors.Count -gt 0) {
        foreach ($err in $parseErrors) {
            $psAstErrors += "$($psFile.FullName):$($err.Extent.StartLineNumber): $($err.Message)"
        }
    }
}
if ($psAstErrors.Count -gt 0) {
    $psAstErrors | ForEach-Object { Write-Host $_ -ForegroundColor Red }
    Fail-WithFix "PowerShell 5.1 AST Syntax Check" "Fix the Windows PowerShell 5.1 syntax errors reported above in verify.ps1 or tools/**/*.ps1 (and keep scripts pure ASCII)."
}
Write-Host "OK: Verified PowerShell 5.1 AST across $($psFiles.Count) scripts."

# Pure domain module & strict TS check (bounty and navigation modules)
$pureCheckCode = @'
import pathlib, re, sys

root = pathlib.Path(sys.argv[1])
pure_modules = [
    root / "desktop/src/bountyModel.ts",
    root / "desktop/src/notificationSound.ts",
    root / "desktop/src/worldModel.ts",
    root / "desktop/src/navigationModel.ts",
]
forbidden_imports = re.compile(r"""(?:from|import)\s+['"](?:react(?:/|$)|react-dom(?:/|$)|@tauri-apps/|[^'"]*\.css['"])""")

errors = []
for path in pure_modules:
    if not path.is_file():
        errors.append(f"Missing pure domain module: {path}")
        continue
    text = path.read_text(encoding="utf-8")
    for idx, line in enumerate(text.splitlines(), 1):
        if forbidden_imports.search(line):
            errors.append(f"{path}:{idx}: forbidden UI/framework import in pure module -> {line.strip()}")

bounty_ts_files = [
    root / "desktop/src/bountyModel.ts",
    root / "desktop/src/notificationSound.ts",
    root / "desktop/src/useBounties.ts",
    root / "desktop/src/Bounties.tsx",
    root / "desktop/tests/bountyModel.test.ts",
    root / "desktop/tests/notificationSound.test.ts",
]
forbidden_lint = re.compile(r"@ts-ignore|@ts-nocheck|@ts-expect-error|(?::\s*any\b|\bas\s+any\b)")

for path in bounty_ts_files:
    if not path.is_file():
        errors.append(f"Missing bounty file: {path}")
        continue
    text = path.read_text(encoding="utf-8")
    for idx, line in enumerate(text.splitlines(), 1):
        if forbidden_lint.search(line):
            errors.append(f"{path}:{idx}: forbidden suppression or weak any type -> {line.strip()}")

if errors:
    print("\n".join(errors), file=sys.stderr)
    sys.exit(1)
print("OK: All pure domain boundaries and strict TS checks passed.")
'@
$pureCheckCode | & $PYTHON - "$ROOT_DIR"
if ($LASTEXITCODE -ne 0) {
    Fail-WithFix "Pure Domain Boundaries & Strict TS" "Move UI/framework imports (react, react-dom, @tauri-apps, .css) out of pure domain modules and remove any @ts-ignore/@ts-nocheck/@ts-expect-error/any usages from bounty modules."
}

Write-Host "=== [2/7] Bounty Catalog Reference Integrity ===" -ForegroundColor Cyan
$bountyCheckCode = @'
import json, pathlib, sys

root = pathlib.Path(sys.argv[1])
catalog_path = root / "desktop/public/bounty-catalog.json"
if not catalog_path.is_file():
    print(f"Missing catalog file: {catalog_path}", file=sys.stderr)
    sys.exit(1)

data = json.loads(catalog_path.read_text(encoding="utf-8"))
expected_syndicates = {
    "CetusSyndicate",
    "SolarisSyndicate",
    "EntratiSyndicate",
    "ZarimanSyndicate",
    "EntratiLabSyndicate",
    "HexSyndicate",
}
syndicates = {s.get("tag") for s in data.get("syndicates", [])}
if not expected_syndicates.issubset(syndicates):
    print(f"Missing syndicates: {sorted(expected_syndicates - syndicates)}", file=sys.stderr)
    sys.exit(1)

decks = data.get("decks", {})
if len(decks) < 70:
    print(f"Expected >= 70 bounty decks, found {len(decks)}", file=sys.stderr)
    sys.exit(1)

valid_rarities = {"common", "uncommon", "rare"}
bad = []
for deck_id, deck in decks.items():
    rewards = deck.get("rewards", [])
    if not rewards:
        bad.append(f"{deck_id}: empty rewards")
    for item in rewards:
        if item.get("rarity") not in valid_rarities:
            bad.append(f"{deck_id}: invalid rarity {item.get('rarity')!r}")
        for lang in ("zh", "en"):
            val = item.get(lang, "")
            if not val or "/Lotus/" in val:
                bad.append(f"{deck_id}: unresolved {lang} name {val!r} for {item.get('itemId')}")

if bad:
    print("\n".join(bad[:20]), file=sys.stderr)
    sys.exit(1)

print(f"OK: Verified {len(syndicates)} syndicates and {len(decks)} decks in bounty-catalog.json.")
'@
$bountyCheckCode | & $PYTHON - "$ROOT_DIR"
if ($LASTEXITCODE -ne 0) {
    Fail-WithFix "Bounty Catalog Reference Integrity" "Run 'python tools/build_bounty_reference.py' to regenerate desktop/public/bounty-catalog.json and verify all 6 syndicates, >= 70 decks, valid rarities, and zero unresolved /Lotus/ strings."
}

Write-Host "=== [3/7] Python Static Lint, Unit Tests & Services Tests ===" -ForegroundColor Cyan
if ($RUFF_MODE -eq "uvx") {
    & $RUFF_BIN ruff check "$ROOT_DIR\collector" "$ROOT_DIR\tools"
} else {
    & $RUFF_BIN check "$ROOT_DIR\collector" "$ROOT_DIR\tools"
}
if ($LASTEXITCODE -ne 0) {
    Fail-WithFix "Python Static Lint (ruff)" "Fix Python syntax, undefined variables, or correctness errors in collector/ and tools/ reported by ruff check."
}

& $PYTHON -m unittest discover -s "$ROOT_DIR\collector" -p "test_*.py"
if ($LASTEXITCODE -ne 0) {
    Fail-WithFix "Collector Unit Tests" "Fix failing Python test assertions in collector/test_*.py."
}

Push-Location "$ROOT_DIR"
try {
    & $PYTHON -m unittest discover -s "$ROOT_DIR\tools" -p "test_*.py"
    $toolsExit = $LASTEXITCODE
} finally {
    Pop-Location
}
if ($toolsExit -ne 0) {
    Fail-WithFix "Tools Unit Tests" "Fix failing Python test assertions in tools/test_*.py."
}

& node "$ROOT_DIR\services\run-all-tests.mjs"
if ($LASTEXITCODE -ne 0) {
    Fail-WithFix "Backend Node Services Tests" "Fix failing Node.js assertions in services/*/test.mjs."
}

& node --test "$ROOT_DIR\tools\test_static_data_feed.mjs"
if ($LASTEXITCODE -ne 0) {
    Fail-WithFix "Static Data Feed Tests" "Fix failing Node.js assertions in tools/test_static_data_feed.mjs."
}

Write-Host "=== [4/7] TypeScript Typecheck, Unit & Mounted Tests, Vite Build ===" -ForegroundColor Cyan
Push-Location "$ROOT_DIR\desktop"
try {
    npx tsc --noEmit
    if ($LASTEXITCODE -ne 0) { throw "TypeScript typecheck failed" }
    npm test
    if ($LASTEXITCODE -ne 0) { throw "Frontend unit tests failed" }
    npm run test:mounted
    if ($LASTEXITCODE -ne 0) { throw "Frontend mounted React DOM tests failed (run 'npm ci' inside desktop/tests/mounted if jsdom is missing)" }
    npm run test:evals:mock
    if ($LASTEXITCODE -ne 0) { throw "Assistant mock eval suite failed" }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Vite production build failed" }
} catch {
    Pop-Location
    Fail-WithFix "Frontend TypeScript / Tests / Mounted / Build" "Resolve TypeScript compile errors, failing unit/mounted tests in desktop/tests/, or Vite build bundle errors without using any or suppression comments."
}
Pop-Location

Write-Host "=== [5/7] Rust Backend Unit Tests, Clippy & Diagnostic Bins ===" -ForegroundColor Cyan
if (-not $env:VSCMD_VER) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path -LiteralPath $vswhere) {
        $vsInstall = & $vswhere -latest -products "*" -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        $vsdev = Join-Path ([string]$vsInstall) "Common7\Tools\VsDevCmd.bat"
        if (Test-Path -LiteralPath $vsdev) {
            $vsVars = & cmd.exe /d /c ('call "' + $vsdev + '" -arch=x64 -host_arch=x64 >nul && set')
            if ($LASTEXITCODE -eq 0) {
                foreach ($line in $vsVars) {
                    if ($line -match '^([^=]+)=(.*)$') {
                        [Environment]::SetEnvironmentVariable($matches[1], $matches[2], "Process")
                    }
                }
            }
        }
    }
}
Push-Location "$ROOT_DIR\desktop\src-tauri"
try {
    & cargo test --bin myframe-desktop
    if ($LASTEXITCODE -ne 0) { throw "cargo test --bin myframe-desktop failed" }
    & cargo clippy --bin myframe-desktop -- -D clippy::correctness
    if ($LASTEXITCODE -ne 0) { throw "cargo clippy --bin myframe-desktop failed" }
    & cargo test --features diagnostics --bin helper-probe
    if ($LASTEXITCODE -ne 0) { throw "cargo test --features diagnostics --bin helper-probe failed" }
    & cargo clippy --features diagnostics --bin helper-probe -- -D clippy::correctness
    if ($LASTEXITCODE -ne 0) { throw "cargo clippy --features diagnostics --bin helper-probe failed" }
    & cargo check --features diagnostics --bins
    if ($LASTEXITCODE -ne 0) { throw "cargo check --features diagnostics --bins failed" }
} catch {
    Pop-Location
    Fail-WithFix "Rust Backend Tests & Clippy" "Fix failing cargo test assertions, clippy::correctness errors, or broken diagnostic binaries in desktop/src-tauri/src/ with CARGO_INCREMENTAL=0. Error: $_"
}
Pop-Location
if (Test-Path "$ROOT_DIR\collector-rs\Cargo.toml") {
    Push-Location "$ROOT_DIR\collector-rs"
    try {
        $hasOrt = (Test-Path "$ROOT_DIR\collector\onnxruntime.dll") -or (Test-Path "$ROOT_DIR\.venv\Lib\site-packages\onnxruntime\capi\onnxruntime.dll")
        if ($hasOrt) {
            & cargo test
        } else {
            & cargo test --lib --bins --test ported_tests
        }
        if ($LASTEXITCODE -ne 0) { throw "collector-rs cargo test failed" }
        & cargo clippy --all-targets -- -D clippy::correctness
        if ($LASTEXITCODE -ne 0) { throw "collector-rs cargo clippy failed" }
    } catch {
        Pop-Location
        Fail-WithFix "Rust Collector Tests & Clippy" "Fix failing cargo test assertions or clippy::correctness errors in collector-rs/src/ with CARGO_INCREMENTAL=0. Error: $_"
    }
    Pop-Location
}

Write-Host "=== [6/7] Windows C# Hosts Compilation & Incremental Updater Acceptance ===" -ForegroundColor Cyan
$cscPath = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path -LiteralPath $cscPath)) {
    Fail-WithFix "Windows C# Hosts & Updater Acceptance" "Missing .NET Framework csc.exe at $cscPath. Windows C# verification cannot silently skip."
}

$stage6Temp = Join-Path ([IO.Path]::GetTempPath()) ("tennoledger-verify-stage6-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $stage6Temp -Force | Out-Null
try {
    $updateHostCs = "$ROOT_DIR\desktop\src-tauri\update-host\Program.cs"
    if (-not (Test-Path -LiteralPath $updateHostCs)) {
        throw "Missing update-host source: $updateHostCs"
    }
    $updateOut = Join-Path $stage6Temp "TennoLedger.Update.check.exe"
    & $cscPath /nologo /nowarn:0649 /target:winexe /reference:System.Web.Extensions.dll "/out:$updateOut" $updateHostCs
    if ($LASTEXITCODE -ne 0) { throw "update-host/Program.cs compilation failed" }
    Write-Host "OK: C# update-host/Program.cs compiled cleanly."

    $notifyTemp = Join-Path $stage6Temp "notification-host"
    & powershell -NoProfile -ExecutionPolicy Bypass -File "$ROOT_DIR\tools\notifications\build-host.ps1" -OutputDirectory $notifyTemp
    if ($LASTEXITCODE -ne 0) { throw "notification-host/Program.cs compilation failed" }
    Write-Host "OK: C# notification-host/Program.cs compiled cleanly."

    $updaterAcceptOut = Join-Path $stage6Temp "updater-acceptance"
    & $PYTHON "$ROOT_DIR\tools\test_incremental_update.py" --output $updaterAcceptOut
    if ($LASTEXITCODE -ne 0) { throw "tools/test_incremental_update.py failed" }
    Write-Host "OK: Incremental updater acceptance suite passed."
} catch {
    Fail-WithFix "Windows C# Hosts & Updater Acceptance" "Fix C# compilation errors in update-host/notification-host or failing incremental updater scenarios in tools/test_incremental_update.py. Error: $_"
} finally {
    if (Test-Path -LiteralPath $stage6Temp) {
        Remove-Item -LiteralPath $stage6Temp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Write-Host "=== [7/7] Formal Verification TLC Checks (Incremental Update & Assistant Session) ===" -ForegroundColor Cyan
$tlcUpdaterRunner = "$ROOT_DIR\tools\formal\incremental-update\run-check.ps1"
$tlcAssistantRunner = "$ROOT_DIR\tools\formal\assistant-session\run-check.ps1"
if ($env:SKIP_TLC -eq "1") {
    Write-Host "WARNING: SKIP_TLC=1 set; skipping TLC model checks (non-authoritative run)." -ForegroundColor Yellow
} else {
    if (Test-Path -LiteralPath $tlcUpdaterRunner) {
        & powershell -NoProfile -ExecutionPolicy Bypass -File $tlcUpdaterRunner
        if ($LASTEXITCODE -ne 0) {
            Fail-WithFix "Formal Verification (Incremental Update)" "IncrementalUpdate.tla violated safety or liveness properties. Inspect counterexamples and align Rust/C#/TS transitions with .agents/skills/verify-incremental-update/SKILL.md."
        }
    } else {
        Fail-WithFix "Formal Verification (Incremental Update)" "Missing formal verification runner at tools/formal/incremental-update/run-check.ps1."
    }
    if (Test-Path -LiteralPath $tlcAssistantRunner) {
        & powershell -NoProfile -ExecutionPolicy Bypass -File $tlcAssistantRunner
        if ($LASTEXITCODE -ne 0) {
            Fail-WithFix "Formal Verification (Assistant Session)" "AssistantSession.tla violated safety or liveness properties. Inspect counterexamples and align AssistantDrawer.tsx, assistantClient.ts, assistant_proxy.rs, and assistant_sessions.rs."
        }
    } else {
        Fail-WithFix "Formal Verification (Assistant Session)" "Missing formal verification runner at tools/formal/assistant-session/run-check.ps1."
    }
}

Write-Host ""
Write-Host "[VERIFY PASSED] All 7 verification stages succeeded." -ForegroundColor Green
