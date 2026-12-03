"""Unit tests for tools/perf_static_audit.py."""

import json
import pathlib
import tempfile
import unittest

from tools.perf_static_audit import render_markdown, run_audit


class TestPerfStaticAudit(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        (self.root / "desktop" / "src").mkdir(parents=True)
        (self.root / "desktop" / "src-tauri" / "src").mkdir(parents=True)
        (self.root / "desktop" / "dist" / "assets").mkdir(parents=True)
        (self.root / "desktop" / "public").mkdir(parents=True)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_detects_frontend_css_bundle_and_rust_issues(self) -> None:
        (self.root / "desktop" / "dist" / "assets" / "index-abc.js").write_bytes(b"x" * (900 * 1024))
        (self.root / "desktop" / "public" / "big.json").write_bytes(b"{}" * (600 * 1024))

        (self.root / "desktop" / "src" / "main.tsx").write_text(
            "import Market from './Market';\nexport default Market;\n",
            encoding="utf-8",
        )
        (self.root / "desktop" / "src" / "Demo.tsx").write_text(
            "import * as echarts from 'echarts';\n"
            "import { createContext, useEffect } from 'react';\n"
            "const Ctx = createContext({ a: 1 });\n"
            "export function Demo({ children }: any) {\n"
            "  const StatusIcon = () => <svg />;\n"
            "  useEffect(() => {\n"
            "    const t = setInterval(() => {}, 1000);\n"
            "    return () => clearInterval(t);\n"
            "  }, []);\n"
            "  return <Ctx.Provider value={{ a: 2 }}><StatusIcon />{children}</Ctx.Provider>;\n"
            "}\n",
            encoding="utf-8",
        )
        (self.root / "desktop" / "src" / "demo.css").write_text(
            ".card { backdrop-filter: blur(8px); transition: box-shadow 0.2s; animation: spin 1s infinite; }\n",
            encoding="utf-8",
        )
        (self.root / "desktop" / "src-tauri" / "src" / "lib.rs").write_text(
            "#[tauri::command]\n"
            "pub fn blocking_cmd(state: tauri::State<AppState>) -> Result<(), String> {\n"
            "    let _g = state.0.lock().unwrap();\n"
            "    Ok(())\n"
            "}\n"
            "#[tauri::command]\n"
            "pub async fn nonblocking_cmd() -> Result<(), String> {\n"
            "    Ok(())\n"
            "}\n",
            encoding="utf-8",
        )

        report = run_audit(self.root)
        rules = report["summary"]["byRule"]
        self.assertGreaterEqual(rules.get("PERF_BUNDLE_MAIN_JS", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_LARGE_PUBLIC_JSON", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_TIMER_HOT", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_UNMEMO_PROVIDER", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_EAGER_ECHARTS", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_EAGER_PAGES", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_INLINE_COMPONENT", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_CSS_BACKDROP_FILTER", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_CSS_BOX_SHADOW_TRANSITION", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_CSS_NO_CONTENT_VISIBILITY", 0), 1)
        self.assertGreaterEqual(rules.get("PERF_SYNC_TAURI_CMD", 0), 1)

        md = render_markdown(report)
        self.assertIn("TennoLedger Static Performance Audit", md)
        json.dumps(report)

    def test_clean_repo_passes_core_rules(self) -> None:
        (self.root / "desktop" / "src" / "main.tsx").write_text(
            "import React from 'react';\nconst Market = React.lazy(() => import('./Market'));\n",
            encoding="utf-8",
        )
        (self.root / "desktop" / "src" / "inventory.css").write_text(
            ".itemGrid > .itemCard { content-visibility: auto; }\n",
            encoding="utf-8",
        )
        report = run_audit(self.root)
        rules = report["summary"]["byRule"]
        self.assertEqual(rules.get("PERF_EAGER_PAGES", 0), 0)
        self.assertEqual(rules.get("PERF_CSS_NO_CONTENT_VISIBILITY", 0), 0)
        self.assertEqual(rules.get("PERF_SYNC_TAURI_CMD", 0), 0)


if __name__ == "__main__":
    unittest.main()
