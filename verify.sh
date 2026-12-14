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
elif [ -x "$ROOT_DIR/.venv/bin/python" ]; then
  PYTHON="$ROOT_DIR/.venv/bin/python"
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
elif [ -x "$ROOT_DIR/.venv/bin/ruff" ]; then
  RUFF=("$ROOT_DIR/.venv/bin/ruff")
elif command -v ruff >/dev/null 2>&1; then
  RUFF=("ruff")
elif command -v uvx >/dev/null 2>&1; then
  RUFF=("uvx" "ruff")
else
  fail_with_fix "Python Static Lint (ruff)" "Install ruff in .venv or PATH (or install uv/uvx) so Stage 3 can run Python static linting."
fi

# Match path style (POSIX vs Windows) to the resolved Python/Ruff executable so WSL Linux binaries
# receive POSIX $ROOT_DIR instead of C:/... while Git Bash / Windows .exe binaries receive $WIN_ROOT_DIR.
is_win_bin() {
  case "$1" in
    *.exe|*.EXE) return 0 ;;
  esac
  local resolved
  resolved="$(command -v "$1" 2>/dev/null || printf '%s' "$1")"
  case "$resolved" in
    *.exe|*.EXE) return 0 ;;
  esac
  [ -n "${MSYSTEM:-}" ]
}

if is_win_bin "$PYTHON"; then
  PY_ROOT_DIR="$WIN_ROOT_DIR"
else
  PY_ROOT_DIR="$ROOT_DIR"
fi

if is_win_bin "${RUFF[0]}"; then
  RUFF_ROOT_DIR="$WIN_ROOT_DIR"
else
  RUFF_ROOT_DIR="$ROOT_DIR"
fi

# Verify Node.js >= 24.7 (with ML-KEM crypto.encapsulate / crypto.decapsulate)
if ! command -v node >/dev/null 2>&1; then
  fail_with_fix "Node.js Toolchain" "Install Node.js >= 24.7 before running verify.sh."
fi
NODE_VER="$(node -v | tr -d '\r\n')"
if ! node -e 'const c = require("node:crypto"); const [maj, min] = process.versions.node.split(".").map(Number); const ok = maj > 24 || (maj === 24 && min >= 7); process.exit(ok && typeof c.encapsulate === "function" && typeof c.decapsulate === "function" ? 0 : 1);'; then
  fail_with_fix "Node.js Toolchain" "Found Node $NODE_VER, but TennoLedger requires Node >= 24.7 with crypto.encapsulate and crypto.decapsulate for node:test, --experimental-strip-types, and ML-KEM services."
fi

echo "=== [1/7] Hard Architectural Boundaries & Lint Checks ==="
"$PYTHON" "$PY_ROOT_DIR/tools/check_boundaries.py" "$PY_ROOT_DIR" || fail_with_fix "Hard Architectural Boundaries" "Fix boundary violations reported above by tools/check_boundaries.py (pure model isolation, no .no_proxy() in production, no silent lint suppressions, no raw credential leaks, valid skill hygiene)."

# Pure domain module & strict TS check (bounty and navigation modules)
"$PYTHON" - "$PY_ROOT_DIR" <<'PY' || fail_with_fix "Pure Domain Boundaries & Strict TS" "Move UI/framework imports (react, react-dom, @tauri-apps, .css) out of pure domain modules and remove any @ts-ignore/@ts-nocheck/@ts-expect-error/any usages from bounty modules."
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
"$PYTHON" - "$PY_ROOT_DIR" <<'PY' || fail_with_fix "Bounty Catalog Reference Integrity" "Run 'python tools/build_bounty_reference.py' to regenerate desktop/public/bounty-catalog.json and verify all 6 syndicates, >= 70 decks, valid rarities, and zero unresolved /Lotus/ strings."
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
"${RUFF[@]}" check "$RUFF_ROOT_DIR/collector" "$RUFF_ROOT_DIR/tools" || fail_with_fix "Python Static Lint (ruff)" "Fix Python syntax, undefined variables, or correctness errors in collector/ and tools/ reported by ruff check."

"$PYTHON" -m unittest discover -s "$PY_ROOT_DIR/collector" -p "test_*.py" || fail_with_fix "Collector Unit Tests" "Fix failing Python test assertions in collector/test_*.py."

(cd "$ROOT_DIR" && "$PYTHON" -m unittest discover -s "$PY_ROOT_DIR/tools" -p "test_*.py") || fail_with_fix "Tools Unit Tests" "Fix failing Python test assertions in tools/test_*.py."

node "$ROOT_DIR/services/run-all-tests.mjs" || fail_with_fix "Backend Node Services Tests" "Fix failing Node.js assertions in services/*/test.mjs."

node --test "$ROOT_DIR/tools/test_static_data_feed.mjs" || fail_with_fix "Static Data Feed Tests" "Fix failing Node.js assertions in tools/test_static_data_feed.mjs."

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
  (
    cd "$ROOT_DIR/desktop/src-tauri"
    mkdir -p collector-bin/myframe-collector
    if [ ! -f icons/icon.png ] && [ -f icons/tenno-ledger.png ]; then
      cp icons/tenno-ledger.png icons/icon.png
    fi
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
  ) &&
  if [ -f "$ROOT_DIR/collector-rs/Cargo.toml" ]; then
    (
      cd "$ROOT_DIR/collector-rs"
      COLLECTOR_TEST_ARGS=(--lib --bins --test ported_tests)
      if [ -f "$ROOT_DIR/collector/onnxruntime.dll" ] || [ -f "$ROOT_DIR/.venv/Lib/site-packages/onnxruntime/capi/onnxruntime.dll" ]; then
        COLLECTOR_TEST_ARGS=()
      fi
      if [ -n "${VSCMD_VER:-}" ]; then
        cargo test "${COLLECTOR_TEST_ARGS[@]}" &&
        cargo clippy --all-targets -- -D clippy::correctness
      elif command -v powershell.exe >/dev/null 2>&1; then
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/tools/with-msvc.ps1" cargo test "${COLLECTOR_TEST_ARGS[@]}" &&
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/tools/with-msvc.ps1" cargo clippy --all-targets -- -D clippy::correctness
      else
        cargo test "${COLLECTOR_TEST_ARGS[@]}" &&
        cargo clippy --all-targets -- -D clippy::correctness
      fi
    )
  fi
) || fail_with_fix "Rust Backend Tests & Clippy" "Fix failing cargo test assertions, clippy::correctness errors, or broken targets in desktop/src-tauri/ or collector-rs/ with CARGO_INCREMENTAL=0."

echo "=== [6/7] Windows C# Hosts Compilation & Incremental Updater Acceptance ==="
if command -v powershell.exe >/dev/null 2>&1; then
  STAGE6_TEMP="$(mktemp -d)"
  trap 'rm -rf "$STAGE6_TEMP"' EXIT
  WIN_STAGE6_TEMP="$( (command -v cygpath >/dev/null 2>&1 && cygpath -w "$STAGE6_TEMP") || (command -v wslpath >/dev/null 2>&1 && wslpath -w "$STAGE6_TEMP") || printf '%s' "$STAGE6_TEMP" )"
  if is_win_bin "$PYTHON"; then
    PY_STAGE6_TEMP="$WIN_STAGE6_TEMP"
  else
    PY_STAGE6_TEMP="$STAGE6_TEMP"
  fi
  VERIFY_WIN_ROOT_DIR="$WIN_ROOT_DIR" VERIFY_WIN_STAGE6_TEMP="$WIN_STAGE6_TEMP" powershell.exe -NoProfile -ExecutionPolicy Bypass -Command '
    $ErrorActionPreference = "Stop"
    $csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    if (-not (Test-Path -LiteralPath $csc)) { throw "Missing csc.exe at $csc" }
    $outExe = Join-Path $env:VERIFY_WIN_STAGE6_TEMP "TennoLedger.Update.check.exe"
    $srcCs = Join-Path $env:VERIFY_WIN_ROOT_DIR "desktop\src-tauri\update-host\Program.cs"
    & $csc /nologo /nowarn:0649 /target:winexe /reference:System.Web.Extensions.dll "/out:$outExe" $srcCs
    if ($LASTEXITCODE -ne 0) { throw "update-host compilation failed" }
    $notifyBuild = Join-Path $env:VERIFY_WIN_ROOT_DIR "tools\notifications\build-host.ps1"
    $notifyOut = Join-Path $env:VERIFY_WIN_STAGE6_TEMP "notification-host"
    & powershell -NoProfile -ExecutionPolicy Bypass -File $notifyBuild -OutputDirectory $notifyOut
    if ($LASTEXITCODE -ne 0) { throw "notification-host compilation failed" }
  ' || fail_with_fix "Windows C# Hosts Compilation" "Fix C# compilation errors in update-host/Program.cs or notification-host/Program.cs."
  "$PYTHON" "$PY_ROOT_DIR/tools/test_incremental_update.py" --output "$PY_STAGE6_TEMP/updater-acceptance" || fail_with_fix "Incremental Updater Acceptance" "Fix failing scenarios in tools/test_incremental_update.py."
  rm -rf "$STAGE6_TEMP"
  trap - EXIT
else
  echo "INFO: Non-Windows environment without powershell.exe; skipping Windows-only C# host & updater acceptance."
fi

TLA_VERSION="1.7.4"
TLA_URL="https://github.com/tlaplus/tlaplus/releases/download/v${TLA_VERSION}/tla2tools.jar"
TLA_SHA256="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"

resolve_java_11_plus() {
  local cand
  for cand in "${JAVA:-}" "${JAVA_HOME:+$JAVA_HOME/bin/java}" "$(command -v java 2>/dev/null || true)"; do
    [ -n "$cand" ] && [ -x "$cand" ] || continue
    if "$PYTHON" - "$cand" <<'PY'
import re, subprocess, sys
out = subprocess.run([sys.argv[1], "-version"], capture_output=True, text=True, check=False)
text = (out.stdout or "") + "\n" + (out.stderr or "")
m = re.search(r'version "(\d+)', text)
sys.exit(0 if m and int(m.group(1)) >= 11 else 1)
PY
    then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

resolve_tla_jar() {
  local jar="${TLA2TOOLS:-}"
  if [ -z "$jar" ]; then
    if [ -f "/opt/tlaplus/tla2tools-${TLA_VERSION}.jar" ]; then
      jar="/opt/tlaplus/tla2tools-${TLA_VERSION}.jar"
    elif [ -f "/opt/tla2tools-${TLA_VERSION}.jar" ]; then
      jar="/opt/tla2tools-${TLA_VERSION}.jar"
    else
      jar="${XDG_CACHE_HOME:-$HOME/.cache}/tlaplus/tla2tools-${TLA_VERSION}.jar"
    fi
  fi
  if [ ! -f "$jar" ]; then
    mkdir -p "$(dirname "$jar")"
    echo "Downloading tla2tools.jar v${TLA_VERSION} to $jar ..." >&2
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL "$TLA_URL" -o "$jar" || fail_with_fix "Formal Verification (TLC)" "Download tla2tools.jar v${TLA_VERSION} from $TLA_URL to $jar (or set TLA2TOOLS)."
    else
      fail_with_fix "Formal Verification (TLC)" "curl is required to fetch tla2tools.jar v${TLA_VERSION} into $jar (or set TLA2TOOLS)."
    fi
  fi
  local actual
  actual="$("$PYTHON" - "$jar" <<'PY'
import hashlib, pathlib, sys
h = hashlib.sha256()
with pathlib.Path(sys.argv[1]).open("rb") as f:
    for chunk in iter(lambda: f.read(1048576), b""):
        h.update(chunk)
print(h.hexdigest())
PY
)"
  if [ "$actual" != "$TLA_SHA256" ]; then
    if [ -z "${TLA2TOOLS:-}" ]; then
      rm -f "$jar"
    fi
    fail_with_fix "Formal Verification (TLC)" "SHA-256 mismatch for $jar (expected $TLA_SHA256, got $actual)."
  fi
  printf '%s\n' "$jar"
}

run_tlc_spec() {
  local label="$1"
  local ps_runner="$2"
  local spec_rel="$3"
  local cfg_rel="$4"
  if command -v powershell.exe >/dev/null 2>&1; then
    [ -f "$ROOT_DIR/$ps_runner" ] || fail_with_fix "Formal Verification ($label)" "Missing formal verification runner at $ps_runner."
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$WIN_ROOT_DIR/$ps_runner" || fail_with_fix "Formal Verification ($label)" "$spec_rel violated safety or liveness properties."
  elif command -v pwsh >/dev/null 2>&1; then
    [ -f "$ROOT_DIR/$ps_runner" ] || fail_with_fix "Formal Verification ($label)" "Missing formal verification runner at $ps_runner."
    pwsh -NoProfile -File "$ROOT_DIR/$ps_runner" || fail_with_fix "Formal Verification ($label)" "$spec_rel violated safety or liveness properties."
  else
    [ -f "$ROOT_DIR/$spec_rel" ] || fail_with_fix "Formal Verification ($label)" "Missing formal spec at $spec_rel."
    [ -f "$ROOT_DIR/$cfg_rel" ] || fail_with_fix "Formal Verification ($label)" "Missing formal config at $cfg_rel."
    local java_bin tla_jar meta_dir status
    java_bin="$(resolve_java_11_plus)" || fail_with_fix "Formal Verification ($label)" "PowerShell or Java 11+ is required to run TLC ($spec_rel)."
    tla_jar="$(resolve_tla_jar)"
    meta_dir="$(mktemp -d)"
    set +e
    "$java_bin" -XX:+UseParallelGC -cp "$tla_jar" tlc2.TLC -workers 1 -fp 0 -lncheck final -metadir "$meta_dir" -config "$ROOT_DIR/$cfg_rel" "$ROOT_DIR/$spec_rel"
    status=$?
    set -e
    rm -rf "$meta_dir"
    if [ "$status" -ne 0 ]; then
      fail_with_fix "Formal Verification ($label)" "$spec_rel violated safety or liveness properties."
    fi
  fi
}

echo "=== [7/7] Formal Verification TLC Checks (Incremental Update & Assistant Session) ==="
if [ "${SKIP_TLC:-0}" = "1" ]; then
  echo "WARNING: SKIP_TLC=1 set; skipping TLC model checks (non-authoritative run)."
else
  run_tlc_spec "Incremental Update" "tools/formal/incremental-update/run-check.ps1" "tools/formal/incremental-update/IncrementalUpdate.tla" "tools/formal/incremental-update/IncrementalUpdate.cfg"
  run_tlc_spec "Assistant Session" "tools/formal/assistant-session/run-check.ps1" "tools/formal/assistant-session/AssistantSession.tla" "tools/formal/assistant-session/AssistantSession.cfg"
fi

echo ""
echo "[VERIFY PASSED] All 7 verification stages succeeded."
