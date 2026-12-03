#!/usr/bin/env python3
"""Static Performance & Bundle Analyzer for TennoLedger.

Scans frontend bundles/assets, React/TS anti-patterns, CSS compositor/layout
hazards, and synchronous Tauri commands that block the WebView2 UI thread.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import sys
from dataclasses import asdict, dataclass
from typing import Any, Dict, List


@dataclass
class Finding:
    rule_id: str
    severity: str
    file: str
    line: int
    message: str
    detail: str = ""


MAIN_JS_BUDGET_BYTES = 800 * 1024
MAIN_CSS_BUDGET_BYTES = 500 * 1024
VENDOR_CHUNK_BUDGET_BYTES = 600 * 1024
PUBLIC_JSON_BUDGET_BYTES = 1024 * 1024

EAGER_PAGE_NAMES = {
    "Market",
    "RivenMarket",
    "RelicPlanner",
    "ModPlanner",
    "Resources",
    "Arbitrations",
    "ArbitrationRuns",
    "ArbitrationLive",
    "ArbitrationDataTools",
    "Bounties",
    "AssetHistory",
    "TradeRankings",
    "TradeInbox",
    "Settings",
    "Help",
    "WorldPanel",
    "RoutinePanel",
    "GameOverlay",
    "OrdisCompanion",
    "CommandPalette",
    "ItemDetails",
    "WelcomeTour",
}

RE_SET_INTERVAL = re.compile(r"\b(?:window\.)?setInterval\s*\(")
RE_UNMEMO_PROVIDER = re.compile(r"\.Provider\s+value=\{\{")
RE_EAGER_ECHARTS = re.compile(r"""import\s+\*\s+as\s+echarts\s+from\s+['"]echarts['"]""")
RE_STATIC_IMPORT = re.compile(r"""^\s*import\s+(.+?)\s+from\s+['"](\./[^'"]+)['"]""")
RE_INLINE_COMPONENT = re.compile(
    r"^[ \t]+(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*=\s*(?:\([^)]*\)|[A-Za-z0-9_]+)\s*=>\s*(?:<|\{[^}]*\breturn\s*<)"
)
RE_INLINE_FN_COMPONENT = re.compile(r"^[ \t]+function\s+([A-Z][A-Za-z0-9_]*)\s*\(")
RE_TAURI_CMD = re.compile(r"#\[tauri::command\]")
RE_RUST_FN = re.compile(r"^\s*(?:pub(?:\([^)]*\))?\s+)?(async\s+)?fn\s+([A-Za-z0-9_]+)\s*\(")
RE_BLOCKING_IO = re.compile(
    r"\b(?:AppState|Mutex|std::fs|fs::|query_row|execute|execute_batch|prepare|serde_json|reqwest|blocking|Store::open|open_db)\b|\.lock\s*\("
)
RE_BACKDROP_FILTER = re.compile(r"backdrop-filter\s*:\s*(?!none\b)([^;}{]+)", re.IGNORECASE)
RE_FILTER_BLUR = re.compile(r"(?<!backdrop-)filter\s*:\s*[^;}{]*\bblur\s*\(", re.IGNORECASE)
RE_INFINITE_ANIM = re.compile(r"animation[^:]*:[^;}{]*\binfinite\b", re.IGNORECASE)
RE_BOX_SHADOW_TRANSITION = re.compile(r"transition[^:]*:[^;}{]*\bbox-shadow\b", re.IGNORECASE)


def _kb(size_bytes: int) -> float:
    return round(size_bytes / 1024.0, 1)


def _strip_interval_delay(snippet: str) -> int | None:
    """Extract numeric ms literal from setInterval(cb, DELAY) snippet when static."""
    depth = 0
    in_str: str | None = None
    escaped = False
    args_start = snippet.find("(")
    if args_start < 0:
        return None
    comma_top = -1
    for i in range(args_start, len(snippet)):
        ch = snippet[i]
        if in_str:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == in_str:
                in_str = None
            continue
        if ch in ("'", '"', "`"):
            in_str = ch
        elif ch in ("(", "[", "{"):
            depth += 1
        elif ch in (")", "]", "}"):
            depth -= 1
            if depth == 0:
                if comma_top >= 0:
                    arg2 = snippet[comma_top + 1 : i].strip()
                    arg2_clean = arg2.split(",")[0].strip().replace("_", "")
                    if re.fullmatch(r"\d+", arg2_clean):
                        return int(arg2_clean)
                return None
        elif ch == "," and depth == 1 and comma_top < 0:
            comma_top = i
    return None


def scan_bundles_and_assets(root: pathlib.Path) -> tuple[Dict[str, Any], List[Finding]]:
    findings: List[Finding] = []
    dist_assets_dir = root / "desktop" / "dist" / "assets"
    public_dir = root / "desktop" / "public"

    dist_assets: List[Dict[str, Any]] = []
    if dist_assets_dir.is_dir():
        for p in sorted(dist_assets_dir.iterdir(), key=lambda x: x.stat().st_size if x.is_file() else 0, reverse=True):
            if not p.is_file():
                continue
            size = p.stat().st_size
            rel = p.relative_to(root).as_posix()
            ext = p.suffix.lower()
            dist_assets.append({"name": p.name, "path": rel, "ext": ext, "bytes": size, "kb": _kb(size)})
            if ext == ".js":
                if p.name.startswith("index-") and size > MAIN_JS_BUDGET_BYTES:
                    findings.append(
                        Finding(
                            rule_id="PERF_BUNDLE_MAIN_JS",
                            severity="high",
                            file=rel,
                            line=1,
                            message=f"Main JS bundle {p.name} is {_kb(size)} KB (> {_kb(MAIN_JS_BUDGET_BYTES)} KB budget)",
                        )
                    )
                elif not p.name.startswith("index-") and size > VENDOR_CHUNK_BUDGET_BYTES:
                    findings.append(
                        Finding(
                            rule_id="PERF_BUNDLE_VENDOR_JS",
                            severity="medium",
                            file=rel,
                            line=1,
                            message=f"Vendor/async JS chunk {p.name} is {_kb(size)} KB (> {_kb(VENDOR_CHUNK_BUDGET_BYTES)} KB budget)",
                        )
                    )
            elif ext == ".css" and p.name.startswith("index-") and size > MAIN_CSS_BUDGET_BYTES:
                findings.append(
                    Finding(
                        rule_id="PERF_BUNDLE_MAIN_CSS",
                        severity="medium",
                        file=rel,
                        line=1,
                        message=f"Main CSS bundle {p.name} is {_kb(size)} KB (> {_kb(MAIN_CSS_BUDGET_BYTES)} KB budget)",
                    )
                )

    public_assets: List[Dict[str, Any]] = []
    if public_dir.is_dir():
        all_public = [p for p in public_dir.rglob("*") if p.is_file()]
        all_public.sort(key=lambda x: x.stat().st_size, reverse=True)
        for p in all_public:
            size = p.stat().st_size
            rel = p.relative_to(root).as_posix()
            if size >= 256 * 1024 or p.suffix.lower() == ".json":
                public_assets.append({"name": p.name, "path": rel, "ext": p.suffix.lower(), "bytes": size, "kb": _kb(size)})
            if p.suffix.lower() == ".json" and p.parent == public_dir and size > PUBLIC_JSON_BUDGET_BYTES:
                findings.append(
                    Finding(
                        rule_id="PERF_LARGE_PUBLIC_JSON",
                        severity="info",
                        file=rel,
                        line=1,
                        message=f"Public JSON payload {p.name} is {_kb(size)} KB (> {_kb(PUBLIC_JSON_BUDGET_BYTES)} KB; defer parse if non-critical)",
                    )
                )

    return {
        "distAssetsAvailable": dist_assets_dir.is_dir(),
        "topDistAssets": dist_assets[:20],
        "topPublicJson": [a for a in public_assets if a["ext"] == ".json"][:15],
        "topPublicAssets": public_assets[:15],
    }, findings


def scan_frontend_ts(root: pathlib.Path) -> tuple[Dict[str, Any], List[Finding]]:
    findings: List[Finding] = []
    src_dir = root / "desktop" / "src"
    counts = {
        "files": 0,
        "createContext": 0,
        "memo": 0,
        "lazy": 0,
        "useDeferredValue": 0,
        "hotIntervals": 0,
        "unmemoProviders": 0,
        "eagerEcharts": 0,
        "eagerPages": 0,
        "inlineComponents": 0,
    }
    if not src_dir.is_dir():
        return counts, findings

    ts_files = sorted(list(src_dir.rglob("*.ts")) + list(src_dir.rglob("*.tsx")))
    counts["files"] = len(ts_files)

    for p in ts_files:
        try:
            text = p.read_text(encoding="utf-8")
        except OSError:
            continue
        rel = p.relative_to(root).as_posix()
        lines = text.splitlines()

        counts["createContext"] += len(re.findall(r"\bcreateContext\b", text))
        counts["memo"] += len(re.findall(r"\b(?:React\.)?memo\s*\(", text))
        counts["lazy"] += len(re.findall(r"\b(?:React\.)?lazy\s*\(", text))
        counts["useDeferredValue"] += len(re.findall(r"\buseDeferredValue\b", text))

        for idx, line in enumerate(lines, 1):
            stripped = line.strip()
            if stripped.startswith("//") or stripped.startswith("/*") or stripped.startswith("*"):
                continue

            # 1. Hot setInterval <= 2000ms
            for m in RE_SET_INTERVAL.finditer(line):
                window_slice = "\n".join(lines[idx - 1 : min(len(lines), idx + 4)])
                sub = window_slice[m.start() :]
                delay = _strip_interval_delay(sub)
                if delay is not None and delay <= 2000:
                    counts["hotIntervals"] += 1
                    findings.append(
                        Finding(
                            rule_id="PERF_TIMER_HOT",
                            severity="high",
                            file=rel,
                            line=idx,
                            message=f"High-frequency setInterval ({delay} ms <= 2000 ms)",
                            detail=stripped[:140],
                        )
                    )

            # 2. Inline .Provider value={{ ... }}
            if RE_UNMEMO_PROVIDER.search(line):
                counts["unmemoProviders"] += 1
                findings.append(
                    Finding(
                        rule_id="PERF_UNMEMO_PROVIDER",
                        severity="medium",
                        file=rel,
                        line=idx,
                        message="Context Provider passes inline object literal value={{...}}, causing consumer re-renders",
                        detail=stripped[:140],
                    )
                )

            # 3. Full ECharts namespace import
            if RE_EAGER_ECHARTS.search(line):
                counts["eagerEcharts"] += 1
                findings.append(
                    Finding(
                        rule_id="PERF_EAGER_ECHARTS",
                        severity="high",
                        file=rel,
                        line=idx,
                        message="Imports entire 'echarts' bundle instead of modular 'echarts/core'",
                        detail=stripped[:140],
                    )
                )

            # 4. Eager page/overlay imports in main.tsx
            if p.name == "main.tsx":
                imp = RE_STATIC_IMPORT.match(line)
                if imp:
                    clause = imp.group(1)
                    imported_names = re.findall(r"\b([A-Z][A-Za-z0-9_]*)\b", clause)
                    for name in imported_names:
                        if name in EAGER_PAGE_NAMES:
                            counts["eagerPages"] += 1
                            findings.append(
                                Finding(
                                    rule_id="PERF_EAGER_PAGES",
                                    severity="high",
                                    file=rel,
                                    line=idx,
                                    message=f"Eagerly imports heavy route/overlay '{name}' in main.tsx instead of React.lazy()",
                                    detail=stripped[:140],
                                )
                            )

            # 5. Inline component declarations inside render bodies (indented inside a function/component)
            if p.suffix == ".tsx":
                m_arrow = RE_INLINE_COMPONENT.match(line)
                m_fn = RE_INLINE_FN_COMPONENT.match(line)
                comp_name = m_arrow.group(1) if m_arrow else (m_fn.group(1) if m_fn else None)
                if comp_name and comp_name != "Component":
                    counts["inlineComponents"] += 1
                    findings.append(
                        Finding(
                            rule_id="PERF_INLINE_COMPONENT",
                            severity="medium",
                            file=rel,
                            line=idx,
                            message=f"Inline React component '{comp_name}' declared inside render body (remounts every render)",
                            detail=stripped[:140],
                        )
                    )

    return counts, findings


def scan_css(root: pathlib.Path) -> tuple[Dict[str, Any], List[Finding]]:
    findings: List[Finding] = []
    src_dir = root / "desktop" / "src"
    stats = {
        "cssFiles": 0,
        "backdropFilter": 0,
        "filterBlur": 0,
        "infiniteAnimations": 0,
        "boxShadowTransitions": 0,
        "contentVisibilityRules": 0,
        "gridHasContentVisibility": False,
    }
    if not src_dir.is_dir():
        return stats, findings

    css_files = sorted(src_dir.rglob("*.css"))
    stats["cssFiles"] = len(css_files)

    for p in css_files:
        try:
            text = p.read_text(encoding="utf-8")
        except OSError:
            continue
        rel = p.relative_to(root).as_posix()
        lines = text.splitlines()

        if "content-visibility" in text:
            stats["contentVisibilityRules"] += len(re.findall(r"content-visibility\s*:", text))
            if re.search(r"(?:\.itemGrid|\.inventoryGrid)[^{]*\{[^}]*content-visibility\s*:\s*auto", text, re.S):
                stats["gridHasContentVisibility"] = True

        in_comment = False
        for idx, line in enumerate(lines, 1):
            clean = line
            if in_comment:
                end = clean.find("*/")
                if end < 0:
                    continue
                clean = clean[end + 2 :]
                in_comment = False
            while "/*" in clean:
                start = clean.find("/*")
                end = clean.find("*/", start + 2)
                if end < 0:
                    clean = clean[:start]
                    in_comment = True
                    break
                clean = clean[:start] + clean[end + 2 :]

            if RE_BACKDROP_FILTER.search(clean):
                stats["backdropFilter"] += 1
                findings.append(
                    Finding(
                        rule_id="PERF_CSS_BACKDROP_FILTER",
                        severity="info",
                        file=rel,
                        line=idx,
                        message="CSS backdrop-filter blur increases GPU compositor cost",
                        detail=clean.strip()[:140],
                    )
                )
            if RE_FILTER_BLUR.search(clean):
                stats["filterBlur"] += 1
            if RE_INFINITE_ANIM.search(clean):
                stats["infiniteAnimations"] += 1
            if RE_BOX_SHADOW_TRANSITION.search(clean):
                stats["boxShadowTransitions"] += 1
                findings.append(
                    Finding(
                        rule_id="PERF_CSS_BOX_SHADOW_TRANSITION",
                        severity="medium",
                        file=rel,
                        line=idx,
                        message="Animating/transitioning box-shadow forces per-frame repaint",
                        detail=clean.strip()[:140],
                    )
                )

    if not stats["gridHasContentVisibility"]:
        findings.append(
            Finding(
                rule_id="PERF_CSS_NO_CONTENT_VISIBILITY",
                severity="medium",
                file="desktop/src/inventory.css",
                line=1,
                message="Large collection grids (.itemGrid / .inventoryGrid) lack content-visibility: auto",
            )
        )

    return stats, findings


def scan_rust_tauri(root: pathlib.Path) -> tuple[Dict[str, Any], List[Finding]]:
    findings: List[Finding] = []
    rust_dir = root / "desktop" / "src-tauri" / "src"
    stats = {
        "rustFiles": 0,
        "totalCommands": 0,
        "asyncCommands": 0,
        "syncCommands": 0,
        "syncBlockingCommands": 0,
    }
    if not rust_dir.is_dir():
        return stats, findings

    rs_files = sorted(rust_dir.rglob("*.rs"))
    stats["rustFiles"] = len(rs_files)

    for p in rs_files:
        try:
            text = p.read_text(encoding="utf-8")
        except OSError:
            continue
        rel = p.relative_to(root).as_posix()
        lines = text.splitlines()

        i = 0
        while i < len(lines):
            if RE_TAURI_CMD.search(lines[i]):
                # Find the fn signature in the same line or subsequent attribute lines
                j = i
                sig_line = None
                while j < min(len(lines), i + 8):
                    candidate = lines[j]
                    if j == i:
                        candidate = RE_TAURI_CMD.sub("", candidate)
                    m = RE_RUST_FN.match(candidate)
                    if m:
                        sig_line = j
                        is_async = bool(m.group(1))
                        fn_name = m.group(2)
                        break
                    j += 1
                if sig_line is not None:
                    stats["totalCommands"] += 1
                    if is_async:
                        stats["asyncCommands"] += 1
                    else:
                        stats["syncCommands"] += 1
                        # Scan body slice up to next command or 45 lines / balanced braces
                        body_lines: List[str] = []
                        brace_depth = 0
                        saw_open = False
                        for k in range(sig_line, min(len(lines), sig_line + 80)):
                            ln = lines[k]
                            body_lines.append(ln)
                            brace_depth += ln.count("{") - ln.count("}")
                            if "{" in ln:
                                saw_open = True
                            if saw_open and brace_depth <= 0:
                                break
                        body_text = "\n".join(body_lines)
                        if RE_BLOCKING_IO.search(body_text):
                            stats["syncBlockingCommands"] += 1
                            findings.append(
                                Finding(
                                    rule_id="PERF_SYNC_TAURI_CMD",
                                    severity="high",
                                    file=rel,
                                    line=sig_line + 1,
                                    message=f"Synchronous #[tauri::command] '{fn_name}' performs lock/SQLite/IO work on the UI thread",
                                    detail=lines[sig_line].strip()[:140],
                                )
                            )
                    i = sig_line + 1
                    continue
            i += 1

    return stats, findings


def run_audit(root: pathlib.Path) -> Dict[str, Any]:
    bundle_stats, bundle_findings = scan_bundles_and_assets(root)
    fe_stats, fe_findings = scan_frontend_ts(root)
    css_stats, css_findings = scan_css(root)
    rust_stats, rust_findings = scan_rust_tauri(root)
    all_findings = bundle_findings + fe_findings + css_findings + rust_findings

    by_rule: Dict[str, int] = {}
    for f in all_findings:
        by_rule[f.rule_id] = by_rule.get(f.rule_id, 0) + 1

    return {
        "bundles": bundle_stats,
        "frontend": fe_stats,
        "css": css_stats,
        "rust": rust_stats,
        "summary": {
            "totalFindings": len(all_findings),
            "high": sum(1 for f in all_findings if f.severity == "high"),
            "medium": sum(1 for f in all_findings if f.severity == "medium"),
            "info": sum(1 for f in all_findings if f.severity == "info"),
            "byRule": by_rule,
        },
        "findings": [asdict(f) for f in all_findings],
    }


def render_markdown(report: Dict[str, Any]) -> str:
    lines: List[str] = [
        "# TennoLedger Static Performance Audit",
        "",
        "## Summary",
        f"- Total findings: **{report['summary']['totalFindings']}** "
        f"(high: {report['summary']['high']}, medium: {report['summary']['medium']}, info: {report['summary']['info']})",
        f"- Frontend memoization: `React.memo`={report['frontend']['memo']}, "
        f"`React.lazy`={report['frontend']['lazy']}, `useDeferredValue`={report['frontend']['useDeferredValue']}, "
        f"`createContext`={report['frontend']['createContext']}",
        f"- Frontend hazards: hot timers={report['frontend']['hotIntervals']}, "
        f"unmemoized providers={report['frontend']['unmemoProviders']}, "
        f"eager echarts={report['frontend']['eagerEcharts']}, "
        f"eager pages={report['frontend']['eagerPages']}, "
        f"inline components={report['frontend']['inlineComponents']}",
        f"- CSS hazards: `backdrop-filter`={report['css']['backdropFilter']}, "
        f"`blur()`={report['css']['filterBlur']}, "
        f"`infinite` animations={report['css']['infiniteAnimations']}, "
        f"`box-shadow` transitions={report['css']['boxShadowTransitions']}, "
        f"`gridHasContentVisibility`={report['css']['gridHasContentVisibility']}",
        f"- Rust Tauri commands: total={report['rust']['totalCommands']} "
        f"(async={report['rust']['asyncCommands']}, sync={report['rust']['syncCommands']}, "
        f"sync-blocking={report['rust']['syncBlockingCommands']})",
        "",
    ]

    if report["bundles"]["topDistAssets"]:
        lines.extend(["## Top `desktop/dist/assets`", "", "| File | Size (KB) |", "| --- | ---: |"])
        for asset in report["bundles"]["topDistAssets"][:12]:
            lines.append(f"| `{asset['name']}` | {asset['kb']} |")
        lines.append("")

    if report["bundles"]["topPublicJson"]:
        lines.extend(["## Top `desktop/public/*.json`", "", "| File | Size (KB) |", "| --- | ---: |"])
        for asset in report["bundles"]["topPublicJson"][:10]:
            lines.append(f"| `{asset['name']}` | {asset['kb']} |")
        lines.append("")

    lines.extend(["## Findings", ""])
    for f in report["findings"]:
        lines.append(f"- **[{f['severity'].upper()}] {f['rule_id']}** `{f['file']}:{f['line']}` — {f['message']}")
    lines.append("")
    return "\n".join(lines)


def main(argv: List[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Static performance & bundle analyzer for TennoLedger")
    parser.add_argument("--root", default=".", help="Repository root path (default: .)")
    parser.add_argument("--json", dest="json_out", help="Write full JSON report to this file")
    parser.add_argument("--md", dest="md_out", help="Write Markdown report to this file")
    args = parser.parse_args(argv)

    root = pathlib.Path(args.root).resolve()
    report = run_audit(root)
    md = render_markdown(report)

    if args.json_out:
        out_p = pathlib.Path(args.json_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    if args.md_out:
        out_p = pathlib.Path(args.md_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(md, encoding="utf-8")

    print(md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
