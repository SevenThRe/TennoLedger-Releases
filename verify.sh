#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WIN_ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && (pwd -W 2>/dev/null || (command -v wslpath >/dev/null 2>&1 && wslpath -m "$(pwd)" 2>/dev/null) || pwd))"
export CARGO_INCREMENTAL=0

fail_with_fix() {
  local stage="$1"
  local fix="$2"
  echo "" >&2
  echo "[VERIFY FAILED] $stage" >&2
  echo "HOW TO FIX ROOT CAUSE: $fix" >&2
  exit 1
}

# Resolve Python executable
if [ -x "$ROOT_DIR/.venv/Scripts/python.exe" ]; then
  PYTHON="$ROOT_DIR/.venv/Scripts/python.exe"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON="python"
else
  fail_with_fix "Python Environment" "Ensure Python 3 is installed and added to PATH or virtual environment exists at .venv/."
fi

# Resolve Ruff executable (fail loudly if missing)
if [ -x "$ROOT_DIR/.venv/Scripts/ruff.exe" ]; then
  RUFF=("$ROOT_DIR/.venv/Scripts/ruff.exe")
elif command -v ruff >/dev/null 2>&1; then
  RUFF=("ruff")
elif command -v uvx >/dev/null 2>&1; then
  RUFF=("uvx" "ruff")
else
  fail_with_fix "Python Static Lint (ruff)" "Install ruff in .venv or PATH (or install uv/uvx) so Stage 3 can run Python static linting."
fi

# Verify Node.js >= 22.6
if ! command -v node >/dev/null 2>&1; then
  fail_with_fix "Node.js Toolchain" "Install Node.js >= 22.6 before running verify.sh."
fi
NODE_VER="$(node -v | tr -d '\r\n')"
if ! node -e 'const [maj, min] = process.versions.node.split(".").map(Number); process.exit(maj > 22 || (maj === 22 && min >= 6) ? 0 : 1);'; then
  fail_with_fix "Node.js Toolchain" "Found Node $NODE_VER, but TennoLedger requires Node >= 22.6 for node:test and --experimental-strip-types."
fi

echo "=== [1/7] Hard Architectural Boundaries & Lint Checks ==="
"$PYTHON" "$WIN_ROOT_DIR/tools/check_boundaries.py" "$WIN_ROOT_DIR" || fail_with_fix "Hard Architectural Boundaries" "Fix boundary violations reported above by tools/check_boundaries.py (pure model isolation, no .no_proxy() in production, no silent lint suppressions, no raw credential leaks, valid skill hygiene)."

# Pure domain module & strict TS check (bounty and navigation modules)
"$PYTHON" - "$WIN_ROOT_DIR" <<'PY' || fail_with_fix "Pure Domain Boundaries & Strict TS" "Move UI/framework imports (react, react-dom, @tauri-apps, .css) out of pure domain modules and remove any @ts-ignore/@ts-nocheck/@ts-expect-error/any usages from bounty modules."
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
PY

echo "=== [2/7] Bounty Catalog Reference Integrity ==="
"$PYTHON" - "$WIN_ROOT_DIR" <<'PY' || fail_with_fix "Bounty Catalog Reference Integrity" "Run 'python tools/build_bounty_reference.py' to regenerate desktop/public/bounty-catalog.json and verify all 6 syndicates, >= 70 decks, valid rarities, and zero unresolved /Lotus/ strings."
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
PY

echo "=== [3/7] Python Static Lint, Unit Tests & Services Tests ==="
"${RUFF[@]}" check "$WIN_ROOT_DIR/collector" "$WIN_ROOT_DIR/tools" || fail_with_fix "Python Static Lint (ruff)" "Fix Python syntax, undefined variables, or correctness errors in collector/ and tools/ reported by ruff check."

"$PYTHON" -m unittest discover -s "$WIN_ROOT_DIR/collector" -p "test_*.py" || fail_with_fix "Collector Unit Tests" "Fix failing Python test assertions in collector/test_*.py."

(cd "$ROOT_DIR" && "$PYTHON" -m unittest discover -s "$WIN_ROOT_DIR/tools" -p "test_*.py") || fail_with_fix "Tools Unit Tests" "Fix failing Python test assertions in tools/test_*.py."

if [ -f "$ROOT_DIR/services/stats-share/test.mjs" ]; then
  node "$ROOT_DIR/services/stats-share/test.mjs" || fail_with_fix "Stats Share Service Tests" "Fix failing Node.js assertions in services/stats-share/test.mjs."
fi

echo "=== [4/7] TypeScript Typecheck, Unit & Mounted Tests, Vite Build ==="
(
  cd "$ROOT_DIR/desktop" &&
  npx tsc --noEmit &&
  npm test &&
  npm run test:mounted &&
  npm run test:evals:mock &&
  npm run build
) || fail_with_fix "Frontend TypeScript / Tests / Mounted / Build" "Resolve TypeScript compile errors, failing unit/mounted tests in desktop/tests/, or Vite build bundle errors without using any or suppression comments."

echo "=== [5/7] Rust Backend Unit Tests, Clippy & Diagnostic Bins ==="
(
  cd "$ROOT_DIR/desktop/src-tauri"
  if [ -n "${VSCMD_VER:-}" ]; then
    cargo test --bin myframe-desktop &&
    cargo clippy --bin myframe-desktop -- -D clippy::correctness &&
    cargo test --features diagnostics --bin helper-probe &&
    cargo clippy --features diagnostics --bin helper-probe -- -D clippy::correctness &&
    cargo check --features diagnostics --bins
  elif command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/tools/with-msvc.ps1" cargo test --bin myframe-desktop &&
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/tools/with-msvc.ps1" cargo clippy --bin myframe-desktop -- -D clippy::correctness &&
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/tools/with-msvc.ps1" cargo test --features diagnostics --bin helper-probe &&
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/tools/with-msvc.ps1" cargo clippy --features diagnostics --bin helper-probe -- -D clippy::correctness &&
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/tools/with-msvc.ps1" cargo check --features diagnostics --bins
  else
    cargo test --bin myframe-desktop &&
    cargo clippy --bin myframe-desktop -- -D clippy::correctness &&
    cargo test --features diagnostics --bin helper-probe &&
    cargo clippy --features diagnostics --bin helper-probe -- -D clippy::correctness &&
    cargo check --features diagnostics --bins
  fi
) || fail_with_fix "Rust Backend Tests & Clippy" "Fix failing cargo test assertions, clippy::correctness errors, or broken diagnostic binaries in desktop/src-tauri/src/ with CARGO_INCREMENTAL=0."

echo "=== [6/7] Windows C# Hosts Compilation & Incremental Updater Acceptance ==="
if command -v powershell.exe >/dev/null 2>&1; then
  STAGE6_TEMP="$(mktemp -d)"
  trap 'rm -rf "$STAGE6_TEMP"' EXIT
  WIN_STAGE6_TEMP="$( (command -v cygpath >/dev/null 2>&1 && cygpath -w "$STAGE6_TEMP") || (command -v wslpath >/dev/null 2>&1 && wslpath -w "$STAGE6_TEMP") || printf '%s' "$STAGE6_TEMP" )"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "
    \$ErrorActionPreference = 'Stop'
    \$csc = Join-Path \$env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (-not (Test-Path -LiteralPath \$csc)) { throw \"Missing csc.exe at \$csc\" }
    & \$csc /nologo /nowarn:0649 /target:winexe /reference:System.Web.Extensions.dll \"/out:$WIN_STAGE6_TEMP\TennoLedger.Update.check.exe\" \"$WIN_ROOT_DIR\desktop\src-tauri\update-host\Program.cs\"
    if (\$LASTEXITCODE -ne 0) { throw 'update-host compilation failed' }
    & powershell -NoProfile -ExecutionPolicy Bypass -File \"$WIN_ROOT_DIR\tools\notifications\build-host.ps1\" -OutputDirectory \"$WIN_STAGE6_TEMP\notification-host\"
    if (\$LASTEXITCODE -ne 0) { throw 'notification-host compilation failed' }
  " || fail_with_fix "Windows C# Hosts Compilation" "Fix C# compilation errors in update-host/Program.cs or notification-host/Program.cs."
  "$PYTHON" "$WIN_ROOT_DIR/tools/test_incremental_update.py" --output "$WIN_STAGE6_TEMP/updater-acceptance" || fail_with_fix "Incremental Updater Acceptance" "Fix failing scenarios in tools/test_incremental_update.py."
  rm -rf "$STAGE6_TEMP"
  trap - EXIT
else
  echo "INFO: Non-Windows environment without powershell.exe; skipping Windows-only C# host & updater acceptance."
fi

echo "=== [7/7] Formal Verification TLC Check (Incremental Update Protocol) ==="
if [ "${SKIP_TLC:-0}" = "1" ]; then
  echo "WARNING: SKIP_TLC=1 set; skipping TLC model check (non-authoritative run)."
elif [ -f "$ROOT_DIR/tools/formal/incremental-update/run-check.ps1" ]; then
  if command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/tools/formal/incremental-update/run-check.ps1" || fail_with_fix "Formal Verification (Incremental Update)" "IncrementalUpdate.tla violated safety invariants. Inspect counterexamples with /statechart."
  elif command -v pwsh >/dev/null 2>&1; then
    pwsh -NoProfile -File "$ROOT_DIR/tools/formal/incremental-update/run-check.ps1" || fail_with_fix "Formal Verification (Incremental Update)" "IncrementalUpdate.tla violated safety invariants. Inspect counterexamples with /statechart."
  else
    fail_with_fix "Formal Verification (Incremental Update)" "PowerShell (powershell.exe or pwsh) is required to run tools/formal/incremental-update/run-check.ps1."
  fi
else
  fail_with_fix "Formal Verification (Incremental Update)" "Missing formal verification runner at tools/formal/incremental-update/run-check.ps1."
fi

echo ""
echo "[VERIFY PASSED] All 7 verification stages succeeded."
