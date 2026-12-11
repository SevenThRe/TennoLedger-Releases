"""Unit and integration tests for release pipeline reliability, integrity, and caching."""

from __future__ import annotations

import hashlib
import http.server
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.parse
import zipfile
from unittest import mock

from tools import build_portable, prepare_resources

REPO_ROOT = pathlib.Path(__file__).resolve().parent.parent
COMMIT_A = "a" * 40
COMMIT_B = "b" * 40


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _find_node_exe() -> str:
    candidates: list[pathlib.Path] = []
    which = shutil.which("node")
    if which:
        candidates.append(pathlib.Path(which))
    nvm_roots = [
        os.environ.get("NVM_HOME"),
        str(pathlib.Path(os.environ.get("LOCALAPPDATA", "")) / "Author Software" / "nvm" / "installs"),
        str(pathlib.Path(os.environ.get("APPDATA", "")) / "nvm"),
    ]
    for root_str in nvm_roots:
        if not root_str:
            continue
        root = pathlib.Path(root_str)
        if not root.is_dir():
            continue
        for child in sorted(root.iterdir(), reverse=True):
            exe = child / "node.exe"
            if exe.is_file():
                candidates.append(exe)
    for exe in candidates:
        res = subprocess.run([str(exe), "-v"], capture_output=True, text=True, check=False)
        if res.returncode == 0:
            ver = res.stdout.strip().lstrip("v")
            parts = ver.split(".")
            if parts and parts[0].isdigit() and int(parts[0]) >= 20:
                return str(exe)
    return "node"


def _make_release_candidate(folder: pathlib.Path, version: str, notes: str = "Release notes v1") -> dict[str, bytes]:
    """Create a minimal verified release candidate folder matching publish-update / publish-gitlab contracts."""
    folder.mkdir(parents=True, exist_ok=True)
    setup_name = f"TennoLedger_{version}_x64-setup.exe"
    sig_name = f"{setup_name}.sig"
    portable_name = f"TennoLedger_{version}_x64-portable.zip"
    sig_text = "dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Qgc2lnbmF0dXJlCg=="
    latest_obj = {
        "version": version,
        "notes": notes,
        "pub_date": "2026-04-12T10:20:30.123Z",
        "platforms": {
            "windows-x86_64": {
                "url": f"https://github.com/SevenThRe/TennoLedger-Releases/releases/download/v{version}/{setup_name}",
                "signature": sig_text,
            }
        },
    }
    assets: dict[str, bytes] = {
        setup_name: b"MZ-setup-candidate-binary",
        sig_name: (sig_text + "\n").encode("utf-8"),
        portable_name: b"PK-portable-candidate-zip",
        "latest.json": (json.dumps(latest_obj, indent=2) + "\n").encode("utf-8"),
        "incremental.json": b'{"version":"' + version.encode("ascii") + b'"}\n',
        "incremental.json.sig": b"inc-sig-fixed-length-0001\n",
        "incremental.bin": b"INCR-BINARY-PAYLOAD-0001",
    }
    sum_lines = []
    for name, payload in assets.items():
        (folder / name).write_bytes(payload)
        sum_lines.append(f"{_sha256_bytes(payload)}  {name}")
    sums_bytes = ("\n".join(sum_lines) + "\n").encode("utf-8")
    (folder / "SHA256SUMS.txt").write_bytes(sums_bytes)
    assets["SHA256SUMS.txt"] = sums_bytes

    tauri_conf = json.loads((REPO_ROOT / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))
    pubkey = str(tauri_conf["plugins"]["updater"]["pubkey"])
    receipt = {
        "version": version,
        "sha256sums": _sha256_bytes(sums_bytes),
        "pubkey_sha256": _sha256_bytes(pubkey.encode("utf-8")),
    }
    (folder / ".verified.sha256").write_text(json.dumps(receipt), encoding="utf-8")
    return assets


class TestPrepareResourcesCache(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp_dir.name)
        (self.root / "builds" / "dependencies").mkdir(parents=True)

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def _make_valid_resource_zip(self, dest: pathlib.Path, content: bytes = b"hello") -> tuple[str, int]:
        with zipfile.ZipFile(dest, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("desktop/public/sample.txt", content)
        return prepare_resources.digest(dest), dest.stat().st_size

    def test_find_cached_archive_matches_versioned_local_filename(self) -> None:
        archive = self.root / "builds" / "dependencies" / "TennoLedger_0.1.15_build-resources.zip"
        sha, size = self._make_valid_resource_zip(archive)
        info = {"version": "0.1.15", "sha256": sha, "bytes": size}
        found = prepare_resources.find_cached_archive(self.root, info)
        self.assertEqual(found, archive)

    def test_find_cached_archive_rejects_mismatched_sha256(self) -> None:
        archive = self.root / "builds" / "dependencies" / "TennoLedger_0.1.15_build-resources.zip"
        sha, size = self._make_valid_resource_zip(archive)
        bad_sha = ("0" if sha[0] != "0" else "1") + sha[1:]
        info = {"version": "0.1.15", "sha256": bad_sha, "bytes": size}
        self.assertIsNone(prepare_resources.find_cached_archive(self.root, info))

    def test_single_pass_prepare_extracts_and_rejects_corrupted_crc(self) -> None:
        archive = self.root / "builds" / "dependencies" / "good.zip"
        sha, _ = self._make_valid_resource_zip(archive, b"tenno-resource-payload")
        with mock.patch.object(prepare_resources, "ROOT", self.root):
            count = prepare_resources.prepare(archive, sha)
        self.assertEqual(count, 1)
        self.assertEqual((self.root / "desktop" / "public" / "sample.txt").read_bytes(), b"tenno-resource-payload")

        bad = self.root / "builds" / "dependencies" / "bad_crc.zip"
        raw = bytearray(archive.read_bytes())
        idx = raw.index(b"desktop/public/sample.txt") + len(b"desktop/public/sample.txt") + 1
        raw[idx] ^= 0xFF
        bad.write_bytes(raw)
        bad_outer_sha = hashlib.sha256(raw).hexdigest()
        with mock.patch.object(prepare_resources, "ROOT", self.root):
            with self.assertRaises(ValueError):
                prepare_resources.prepare(bad, bad_outer_sha)

    def test_prepare_skips_directory_entries_and_rejects_traversal_dir(self) -> None:
        archive = self.root / "builds" / "dependencies" / "with_dirs.zip"
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("desktop/public/sub/", b"")
            zf.writestr("desktop/public/sub/a.txt", b"nested-ok")
        sha = prepare_resources.digest(archive)
        with mock.patch.object(prepare_resources, "ROOT", self.root):
            count = prepare_resources.prepare(archive, sha)
        self.assertEqual(count, 1)
        self.assertEqual((self.root / "desktop" / "public" / "sub" / "a.txt").read_bytes(), b"nested-ok")

        bad_dir = self.root / "builds" / "dependencies" / "bad_dir.zip"
        with zipfile.ZipFile(bad_dir, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("desktop/public/../evil/", b"")
        bad_sha = prepare_resources.digest(bad_dir)
        with mock.patch.object(prepare_resources, "ROOT", self.root):
            with self.assertRaises(ValueError):
                prepare_resources.prepare(bad_dir, bad_sha)

    def test_prepare_skips_and_purges_obsolete_legacy_resources(self) -> None:
        stale_icon = self.root / "desktop" / "src-tauri" / "icons" / "icon.ico"
        stale_notify = self.root / "desktop" / "src-tauri" / "icons" / "notification.png"
        stale_icon.parent.mkdir(parents=True, exist_ok=True)
        stale_icon.write_bytes(b"old-ico")
        stale_notify.write_bytes(b"old-png")

        archive = self.root / "builds" / "dependencies" / "mixed_resources.zip"
        with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("desktop/src-tauri/icons/icon.ico", b"legacy-ico")
            zf.writestr("desktop/src-tauri/icons/notification.png", b"legacy-notify")
            zf.writestr("desktop/public/reference/shell/AlecaFrame.png", b"legacy-shell")
            zf.writestr("desktop/public/reference/ui/duviriCircuit.png", b"reserved-duviri")
            zf.writestr("desktop/src-tauri/icons/tenno-ledger.ico", b"new-ico")
            zf.writestr("desktop/src-tauri/icons/tenno-ledger.png", b"new-png")
        sha = prepare_resources.digest(archive)

        with mock.patch.object(prepare_resources, "ROOT", self.root):
            count = prepare_resources.prepare(archive, sha)

        self.assertEqual(count, 3)
        self.assertFalse(stale_icon.exists())
        self.assertFalse(stale_notify.exists())
        self.assertFalse((self.root / "desktop" / "public" / "reference" / "shell" / "AlecaFrame.png").exists())
        self.assertEqual(
            (self.root / "desktop" / "public" / "reference" / "ui" / "duviriCircuit.png").read_bytes(),
            b"reserved-duviri",
        )
        self.assertEqual((self.root / "desktop" / "src-tauri" / "icons" / "tenno-ledger.ico").read_bytes(), b"new-ico")
        self.assertEqual((self.root / "desktop" / "src-tauri" / "icons" / "tenno-ledger.png").read_bytes(), b"new-png")


class TestBuildPortableSinglePassVerify(unittest.TestCase):
    def test_verify_catches_corrupted_crc_in_single_pass(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            out = root / "out"
            out.mkdir()
            archive = out / "TennoLedger_0.2.0_x64-portable.zip"
            with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("myframe-desktop.exe", b"A" * 1024)
                zf.writestr("portable", "marker")
                zf.writestr("PORTABLE-README.txt", "readme")
                zf.writestr("collector/myframe-collector.exe", b"collector")
                zf.writestr("helper/warframe-api-helper.exe", b"helper")
            raw = bytearray(archive.read_bytes())
            idx = raw.index(b"myframe-desktop.exe") + len(b"myframe-desktop.exe") + 2
            raw[idx] ^= 0xFF
            archive.write_bytes(raw)
            with mock.patch.object(build_portable, "ROOT", root):
                with self.assertRaises(ValueError):
                    build_portable.verify(out, "0.2.0")


class TestPowerShellPipelineScripts(unittest.TestCase):
    def setUp(self) -> None:
        ps = shutil.which("powershell") or shutil.which("pwsh")
        if not ps:
            self.skipTest("PowerShell (powershell/pwsh) is not installed on this host")
        self._ps_exe = ps

    def _run_ps51(self, command: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
        run_env = os.environ.copy()
        if env:
            run_env.update(env)
        args = [self._ps_exe, "-NoProfile"]
        if pathlib.Path(self._ps_exe).stem.lower() == "powershell":
            args += ["-ExecutionPolicy", "Bypass"]
        args += ["-Command", command]
        return subprocess.run(
            args,
            capture_output=True,
            text=True,
            env=run_env,
            check=False,
        )

    def test_build_update_resolves_versioned_cached_resource_archive(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fake_root = pathlib.Path(tmp)
            deps = fake_root / "builds" / "dependencies"
            deps.mkdir(parents=True)
            archive = deps / "TennoLedger_0.1.99_build-resources.zip"
            archive.write_bytes(b"PK-resource-payload")
            sha = _sha256_file(archive)
            size = archive.stat().st_size

            ps_script = (
                "$ErrorActionPreference='Stop';"
                f"$tokens=$null;$errs=$null;"
                f"$ast=[Management.Automation.Language.Parser]::ParseFile('{(REPO_ROOT / 'tools' / 'build-update.ps1')}',[ref]$tokens,[ref]$errs);"
                "$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Resolve-CachedResourceArchive'},$true);"
                "Invoke-Expression $fn.Extent.Text;"
                f"$info=[pscustomobject]@{{version='0.1.99';sha256='{sha}';bytes={size}}};"
                f"Resolve-CachedResourceArchive -RootDir '{fake_root}' -ResourcesInfo $info"
            )
            res = self._run_ps51(ps_script)
            self.assertEqual(res.returncode, 0, msg=res.stderr)
            self.assertEqual(pathlib.Path(res.stdout.strip()).resolve(), archive.resolve())

            bad_sha = ("0" if sha[0] != "0" else "1") + sha[1:]
            ps_bad = ps_script.replace(sha, bad_sha)
            res_bad = self._run_ps51(ps_bad)
            self.assertNotEqual(res_bad.returncode, 0)
            self.assertIn("not found", res_bad.stderr)

    def test_import_msvc_fails_cleanly_on_empty_vswhere_output(self) -> None:
        csc = pathlib.Path(r"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe")
        if not csc.is_file():
            self.skipTest("csc.exe unavailable to compile dummy vswhere.exe")
        with tempfile.TemporaryDirectory() as tmp:
            pf86 = pathlib.Path(tmp)
            installer_dir = pf86 / "Microsoft Visual Studio" / "Installer"
            installer_dir.mkdir(parents=True)
            src = pf86 / "vswhere.cs"
            src.write_text("class P { static void Main() {} }\n", encoding="ascii")
            exe = installer_dir / "vswhere.exe"
            build = subprocess.run(
                [str(csc), "/nologo", f"/out:{exe}", str(src)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(build.returncode, 0, msg=build.stdout + build.stderr)

            env = {"VSCMD_VER": "", "ProgramFiles(x86)": str(pf86)}
            res = self._run_ps51(f". '{REPO_ROOT / 'tools' / 'import-msvc.ps1'}'", env=env)
            self.assertNotEqual(res.returncode, 0)
            self.assertIn("Visual Studio C++ Build Tools not found.", res.stderr)
            self.assertNotIn("ParameterBindingValidationException", res.stderr)

    def test_gitlab_format_rfc3339_pub_date_handles_datetime_and_strings(self) -> None:
        ps_script = (
            "$ErrorActionPreference='Stop';"
            "$tokens=$null;$errs=$null;"
            f"$ast=[Management.Automation.Language.Parser]::ParseFile('{(REPO_ROOT / 'tools' / 'publish-gitlab-release.ps1')}',[ref]$tokens,[ref]$errs);"
            "$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Format-Rfc3339PubDate'},$true);"
            "Invoke-Expression $fn.Extent.Text;"
            "$dt=[DateTime]::new(2026,4,12,10,20,30,123,[DateTimeKind]::Utc);"
            "$dto=[DateTimeOffset]::new(2026,4,12,18,20,30,123,[TimeSpan]::FromHours(8));"
            "Write-Output (Format-Rfc3339PubDate $dt);"
            "Write-Output (Format-Rfc3339PubDate $dto);"
            "Write-Output (Format-Rfc3339PubDate '2026-04-12T10:20:30.123Z');"
        )
        res = self._run_ps51(ps_script)
        self.assertEqual(res.returncode, 0, msg=res.stderr)
        self.assertEqual(
            res.stdout.strip().splitlines(),
            ["2026-04-12T10:20:30.123Z", "2026-04-12T10:20:30.123Z", "2026-04-12T10:20:30.123Z"],
        )

        bad_ps = (
            "$ErrorActionPreference='Stop';"
            "$tokens=$null;$errs=$null;"
            f"$ast=[Management.Automation.Language.Parser]::ParseFile('{(REPO_ROOT / 'tools' / 'publish-gitlab-release.ps1')}',[ref]$tokens,[ref]$errs);"
            "$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Format-Rfc3339PubDate'},$true);"
            "Invoke-Expression $fn.Extent.Text;"
            "Format-Rfc3339PubDate '04/12/2026 10:20:30'"
        )
        bad_res = self._run_ps51(bad_ps)
        self.assertNotEqual(bad_res.returncode, 0)
        self.assertIn("not valid RFC3339", bad_res.stderr)

    def test_publish_gitlab_resumes_partial_links_and_rejects_conflicts(self) -> None:
        version = "0.9.1"
        with tempfile.TemporaryDirectory() as tmp:
            candidate_dir = pathlib.Path(tmp) / "cand"
            assets = _make_release_candidate(candidate_dir, version, notes="GitLab notes")
            setup_name = f"TennoLedger_{version}_x64-setup.exe"
            state: dict[str, object] = {
                "existing_links": [],
                "uploaded_files": {},
                "posted_links": [],
                "put_release": False,
            }

            class Handler(http.server.BaseHTTPRequestHandler):
                def log_message(self, format: str, *args: object) -> None:
                    return

                def _send_json(self, code: int, payload: object) -> None:
                    raw = json.dumps(payload).encode("utf-8")
                    self.send_response(code)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)

                def do_GET(self) -> None:
                    parsed = urllib.parse.urlparse(self.path)
                    path = parsed.path
                    if path.endswith(f"/repository/commits/{COMMIT_A}"):
                        self._send_json(200, {"id": COMMIT_A})
                    elif path.endswith(f"/releases/v{version}"):
                        self._send_json(
                            200,
                            {
                                "tag_name": f"v{version}",
                                "commit": {"id": COMMIT_A},
                                "assets": {"links": state["existing_links"]},
                            },
                        )
                    elif path.endswith("/packages"):
                        self._send_json(200, [])
                    elif path.endswith(f"/repository/tags/v{version}"):
                        self._send_json(200, {"name": f"v{version}", "commit": {"id": COMMIT_A}})
                    else:
                        self._send_json(404, {"message": "not found"})

                def do_PUT(self) -> None:
                    length = int(self.headers.get("Content-Length", "0"))
                    body = self.rfile.read(length)
                    if "/packages/generic/tennoledger/" in self.path:
                        fname = self.path.rsplit("/", 1)[-1]
                        uploaded = state["uploaded_files"]
                        assert isinstance(uploaded, dict)
                        uploaded[fname] = body
                        self._send_json(201, {"message": "201 Created"})
                    elif self.path.endswith(f"/releases/v{version}"):
                        state["put_release"] = True
                        self._send_json(200, {"tag_name": f"v{version}"})
                    else:
                        self._send_json(404, {"message": "not found"})

                def do_POST(self) -> None:
                    length = int(self.headers.get("Content-Length", "0"))
                    body = json.loads(self.rfile.read(length).decode("utf-8"))
                    if self.path.endswith(f"/releases/v{version}/assets/links"):
                        posted = state["posted_links"]
                        assert isinstance(posted, list)
                        posted.append(body)
                        self._send_json(201, body)
                    else:
                        self._send_json(404, {"message": "not found"})

            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                base_pkg = f"http://127.0.0.1:{port}/api/v4/projects/SevenThRe%2FTennoLedger-Releases/packages/generic/tennoledger/{version}"
                # Scenario A: 2 existing matching links -> resume attaches only the remaining links
                state["existing_links"] = [
                    {"name": setup_name, "url": f"{base_pkg}/{setup_name}"},
                    {"name": "latest.json", "url": f"{base_pkg}/latest.json"},
                ]
                cmd = (
                    f"& '{REPO_ROOT / 'tools' / 'publish-gitlab-release.ps1'}' "
                    f"-Version '{version}' -SourceCommit '{COMMIT_A}' -Directory '{candidate_dir}' "
                    f"-GitLabHost 'http://127.0.0.1:{port}' -SkipVerify"
                )
                res = self._run_ps51(cmd, env={"GITLAB_TOKEN": "test-gl-token"})
                self.assertEqual(res.returncode, 0, msg=res.stdout + res.stderr)
                posted_names = {entry["name"] for entry in state["posted_links"]}  # type: ignore[index]
                self.assertNotIn(setup_name, posted_names)
                self.assertNotIn("latest.json", posted_names)
                self.assertEqual(len(posted_names), len(assets) - 2)
                uploaded_latest = json.loads(state["uploaded_files"]["latest.json"].decode("utf-8"))  # type: ignore[index]
                self.assertEqual(uploaded_latest["pub_date"], "2026-04-12T10:20:30.123Z")

                # Scenario B: conflicting link URL fails closed before uploading
                state["uploaded_files"] = {}
                state["posted_links"] = []
                state["existing_links"] = [
                    {"name": setup_name, "url": "https://evil.example/hijacked.exe"},
                ]
                res_conflict = self._run_ps51(cmd, env={"GITLAB_TOKEN": "test-gl-token"})
                self.assertNotEqual(res_conflict.returncode, 0)
                self.assertIn("conflicting asset link", res_conflict.stderr)
                self.assertEqual(state["uploaded_files"], {})
                self.assertEqual(state["posted_links"], [])
            finally:
                server.shutdown()
                server.server_close()

    def test_publish_update_draft_resume_digest_commitish_pagination_and_gh_errors(self) -> None:
        version = "0.9.2"
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = pathlib.Path(tmp)
            candidate_dir = tmp_path / "cand"
            assets = _make_release_candidate(candidate_dir, version, notes="Candidate 2 notes")
            setup_sig = f"TennoLedger_{version}_x64-setup.exe.sig"

            # Local HTTP server receiving curl.exe asset uploads
            uploaded_assets: dict[str, bytes] = {}
            state_path = tmp_path / "gh_state.json"

            class UploadHandler(http.server.BaseHTTPRequestHandler):
                def log_message(self, format: str, *args: object) -> None:
                    return

                def do_POST(self) -> None:
                    parsed = urllib.parse.urlparse(self.path)
                    params = urllib.parse.parse_qs(parsed.query)
                    name = params["name"][0]
                    length = int(self.headers.get("Content-Length", "0"))
                    body = self.rfile.read(length)
                    uploaded_assets[name] = body
                    st = json.loads(state_path.read_text(encoding="utf-8"))
                    st["draft_assets"].append(
                        {
                            "id": 900 + len(st["draft_assets"]),
                            "name": name,
                            "state": "uploaded",
                            "size": len(body),
                            "digest": f"sha256:{_sha256_bytes(body)}",
                        }
                    )
                    state_path.write_text(json.dumps(st), encoding="utf-8")
                    raw = b'{"state":"uploaded"}'
                    self.send_response(201)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)

            upload_server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), UploadHandler)
            upload_port = upload_server.server_address[1]
            upload_thread = threading.Thread(target=upload_server.serve_forever, daemon=True)
            upload_thread.start()

            bin_dir = tmp_path / "bin"
            bin_dir.mkdir()
            stub_py = bin_dir / "gh_stub.py"
            stub_py.write_text(
                """
import json, pathlib, sys
state_file = pathlib.Path(sys.argv[1])
args = sys.argv[2:]
st = json.loads(state_file.read_text(encoding='utf-8'))
st['calls'].append(args)
def save():
    state_file.write_text(json.dumps(st), encoding='utf-8')
if args[:2] == ['auth', 'token']:
    save()
    if st.get('fail_auth'):
        sys.exit(1)
    print('fake-gh-token')
    sys.exit(0)
if args and args[0] == 'api':
    if 'repos/SevenThRe/TennoLedger-Releases/commits/' in ' '.join(args):
        save()
        print(st['commit'])
        sys.exit(0)
    if any('/releases/tags/' in a for a in args):
        save()
        if st.get('published_tag'):
            print(json.dumps({'id': 77, 'tag_name': st['published_tag'], 'draft': False}))
            sys.exit(0)
        sys.stderr.write('gh: Not Found (HTTP 404)\\n')
        print('{"message":"Not Found","status":"404"}')
        sys.exit(1)
    if any('releases?per_page=' in a for a in args):
        save()
        print(json.dumps(st['release_pages']))
        sys.exit(0)
    if '-X' in args and 'PATCH' in args:
        st['patched'] = True
        save()
        print('{}')
        sys.exit(0)
    if '-X' in args and 'DELETE' in args:
        asset_id = int(args[-1].rsplit('/', 1)[-1])
        st['deleted_ids'].append(asset_id)
        st['draft_assets'] = [a for a in st['draft_assets'] if a['id'] != asset_id]
        save()
        sys.exit(0)
    if any(a.endswith(f"/releases/{st['draft_id']}") for a in args):
        save()
        print(json.dumps({'id': st['draft_id'], 'assets': st['draft_assets']}))
        sys.exit(0)
save()
sys.stderr.write(f'unexpected gh args: {args}\\n')
sys.exit(1)
""".strip()
                + "\n",
                encoding="utf-8",
            )
            gh_cmd = bin_dir / "gh.cmd"
            gh_cmd.write_text(f'@echo off\r\n"{sys.executable}" "{stub_py}" "{state_path}" %*\r\n', encoding="ascii")

            base_env = {
                "VSCMD_VER": "1",
                "PATH": f"{bin_dir};{os.environ.get('PATH', '')}",
            }
            publish_cmd = (
                f"& '{REPO_ROOT / 'tools' / 'publish-update.ps1'}' "
                f"-Version '{version}' -SourceCommit '{COMMIT_A}' -Directory '{candidate_dir}' "
                f"-GitHubUploadHost 'http://127.0.0.1:{upload_port}'"
            )

            try:
                # 1. Draft resume on page 2 (--paginate --slurp) with same-size mismatched digest on .sig & SHA256SUMS.txt
                #    and matching digest on incremental.bin
                wrong_digest = "0" * 64
                inc_digest = _sha256_bytes(assets["incremental.bin"])
                state = {
                    "commit": COMMIT_A,
                    "published_tag": None,
                    "draft_id": 501,
                    "release_pages": [
                        [{"id": 100 + i, "tag_name": f"v0.1.{i}", "draft": False} for i in range(35)],
                        [{"id": 501, "tag_name": f"v{version}", "draft": True, "target_commitish": COMMIT_A}],
                    ],
                    "draft_assets": [
                        {
                            "id": 11,
                            "name": setup_sig,
                            "state": "uploaded",
                            "size": len(assets[setup_sig]),
                            "digest": f"sha256:{wrong_digest}",
                        },
                        {
                            "id": 12,
                            "name": "SHA256SUMS.txt",
                            "state": "uploaded",
                            "size": len(assets["SHA256SUMS.txt"]),
                            "digest": f"sha256:{wrong_digest}",
                        },
                        {
                            "id": 13,
                            "name": "incremental.bin",
                            "state": "uploaded",
                            "size": len(assets["incremental.bin"]),
                            "digest": f"sha256:{inc_digest}",
                        },
                    ],
                    "deleted_ids": [],
                    "patched": False,
                    "calls": [],
                }
                state_path.write_text(json.dumps(state), encoding="utf-8")
                res = self._run_ps51(publish_cmd, env=base_env)
                self.assertEqual(res.returncode, 0, msg=res.stdout + res.stderr)
                final_state = json.loads(state_path.read_text(encoding="utf-8"))
                self.assertTrue(final_state["patched"], "Resumed draft release notes must be updated")
                self.assertEqual(sorted(final_state["deleted_ids"]), [11, 12])
                self.assertIn(setup_sig, uploaded_assets)
                self.assertIn("SHA256SUMS.txt", uploaded_assets)
                self.assertNotIn("incremental.bin", uploaded_assets)

                # 2. Mismatched target_commitish fails closed
                uploaded_assets.clear()
                state["release_pages"] = [
                    [{"id": 501, "tag_name": f"v{version}", "draft": True, "target_commitish": COMMIT_B}]
                ]
                state["deleted_ids"] = []
                state["patched"] = False
                state_path.write_text(json.dumps(state), encoding="utf-8")
                res_mismatch = self._run_ps51(publish_cmd, env=base_env)
                self.assertNotEqual(res_mismatch.returncode, 0)
                self.assertIn("targets commit", res_mismatch.stderr)
                self.assertEqual(uploaded_assets, {})

                # 3. Direct tag check blocks published release even if >30 releases exist
                state["published_tag"] = f"v{version}"
                state_path.write_text(json.dumps(state), encoding="utf-8")
                res_pub = self._run_ps51(publish_cmd, env=base_env)
                self.assertNotEqual(res_pub.returncode, 0)
                self.assertIn("already published", res_pub.stderr)

                # 4. Non-zero gh auth token exit fails cleanly (not null .Trim())
                state["published_tag"] = None
                state["release_pages"] = [
                    [{"id": 501, "tag_name": f"v{version}", "draft": True, "target_commitish": COMMIT_A}]
                ]
                state["fail_auth"] = True
                state_path.write_text(json.dumps(state), encoding="utf-8")
                res_auth = self._run_ps51(publish_cmd, env=base_env)
                self.assertNotEqual(res_auth.returncode, 0)
                self.assertIn("Unable to read GitHub CLI auth token", res_auth.stderr)
                self.assertNotIn("null-valued expression", res_auth.stderr)
            finally:
                upload_server.shutdown()
                upload_server.server_close()


class TestSetVersionRoundTrip(unittest.TestCase):
    def test_set_version_updates_all_manifests_idempotently_in_temp_dir(self) -> None:
        node_exe = _find_node_exe()
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "tools").mkdir(parents=True)
            (root / "desktop" / "src-tauri").mkdir(parents=True)
            script = root / "tools" / "set-version.mjs"
            shutil.copy2(REPO_ROOT / "tools" / "set-version.mjs", script)

            (root / "desktop" / "package.json").write_text('{\n  "name": "desktop",\n  "version": "0.1.0"\n}\n', encoding="utf-8")
            (root / "desktop" / "package-lock.json").write_text(
                '{\n  "name": "desktop",\n  "version": "0.1.0",\n  "packages": {\n    "": {\n      "version": "0.1.0"\n    }\n  }\n}\n',
                encoding="utf-8",
            )
            (root / "desktop" / "src-tauri" / "tauri.conf.json").write_text(
                '{\n  "productName": "TennoLedger",\n  "version": "0.1.0"\n}\n',
                encoding="utf-8",
            )
            (root / "desktop" / "src-tauri" / "Cargo.toml").write_text(
                '[package]\nname = "myframe-desktop"\nversion = "0.1.0"\n',
                encoding="utf-8",
            )
            (root / "desktop" / "src-tauri" / "Cargo.lock").write_text(
                '[[package]]\nname = "myframe-desktop"\nversion = "0.1.0"\n',
                encoding="utf-8",
            )

            first = subprocess.run([node_exe, str(script), "1.2.3"], capture_output=True, text=True, check=False)
            self.assertEqual(first.returncode, 0, msg=first.stdout + first.stderr)
            self.assertIn("5 files updated", first.stdout)
            self.assertEqual(json.loads((root / "desktop" / "package.json").read_text(encoding="utf-8"))["version"], "1.2.3")
            lock = json.loads((root / "desktop" / "package-lock.json").read_text(encoding="utf-8"))
            self.assertEqual(lock["version"], "1.2.3")
            self.assertEqual(lock["packages"][""]["version"], "1.2.3")
            self.assertEqual(
                json.loads((root / "desktop" / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8"))["version"],
                "1.2.3",
            )
            self.assertIn('version = "1.2.3"', (root / "desktop" / "src-tauri" / "Cargo.toml").read_text(encoding="utf-8"))
            self.assertIn('version = "1.2.3"', (root / "desktop" / "src-tauri" / "Cargo.lock").read_text(encoding="utf-8"))

            second = subprocess.run([node_exe, str(script), "1.2.3"], capture_output=True, text=True, check=False)
            self.assertEqual(second.returncode, 0, msg=second.stdout + second.stderr)
            self.assertIn("already at 1.2.3", second.stdout)

            invalid = subprocess.run([node_exe, str(script), "not-semver"], capture_output=True, text=True, check=False)
            self.assertNotEqual(invalid.returncode, 0)


if __name__ == "__main__":
    unittest.main()
