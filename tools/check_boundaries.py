#!/usr/bin/env python3
"""Hard Architectural Boundary and Static Discipline Checker.

Enforces:
1. Pure model boundary: desktop/src/*Model.ts / *model.ts must not import react,
   react-dom, @tauri-apps/*, or call window., document., localStorage.
2. Production Rust proxy discipline: no .no_proxy() in desktop/src-tauri/src/
   outside #[cfg(test)] blocks.
3. No silent lint/type suppression: no @ts-ignore, @ts-nocheck, @ts-expect-error,
   #[allow(clippy::all)], or bare # noqa without explicit rule codes.
4. No raw credential leakage in serialized diagnostics: structs deriving Serialize
   across desktop/src-tauri/src/*.rs must not expose nonce, token, password, secret,
   api_key, bearer, cookie, or jwt fields (outside the explicit DPAPI-only allowlist
   or #[serde(skip)]).
5. Skill hygiene: every .agents/skills/*/SKILL.md must have valid YAML frontmatter
   (name: and description:) and stay under 24,000 bytes.
6. Rust i18n error contract: no hardcoded CJK characters inside error-returning
   expressions (Err(, map_err(, ok_or(, ok_or_else() across desktop/src-tauri/src/**/*.rs
   outside #[cfg(test)] blocks and comments.
"""

from __future__ import annotations

import argparse
import io
import pathlib
import re
import sys
import tokenize
from typing import List, NamedTuple


class Violation(NamedTuple):
    file_path: str
    line_number: int
    rule_id: str
    message: str
    fix: str

    def format(self) -> str:
        return (
            f"{self.file_path}:{self.line_number}: [{self.rule_id}] {self.message}\n"
            f"  HOW TO FIX ROOT CAUSE: {self.fix}"
        )


RE_MODEL_FILE = re.compile(r"^.*[Mm]odel\.ts$")
RE_FORBIDDEN_MODEL_IMPORT = re.compile(
    r"""\b(?:from|import)\s+['"](?:react|react-dom|@tauri-apps)(?:/[^'"]*)?['"]"""
)
RE_FORBIDDEN_MODEL_BROWSER = re.compile(r"""\b(?:window\.|document\.|localStorage\.)""")

RE_TS_SUPPRESS = re.compile(r"""@ts-(?:ignore|nocheck|expect-error)""")
RE_CLIPPY_ALL_SUPPRESS = re.compile(r"""#\[allow\(clippy::all\)\]""")
RE_BARE_NOQA = re.compile(r"""#\s*noqa(?!\s*:\s*[A-Za-z0-9]+)""")

FORBIDDEN_CREDENTIAL_FIELDS = {
    "nonce",
    "token",
    "password",
    "secret",
    "api_key",
    "bearer",
    "cookie",
    "jwt",
}
RE_CJK_CHAR = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
RE_RUST_CFG_ATTR = re.compile(r"#\[cfg\(([^]]*)\)\]")
RE_RUST_ERR_CALL = re.compile(r"\b(?:Err|map_err|ok_or|ok_or_else)\s*\(|\bbail!\s*\(")


def _is_rust_cfg_test_attr(masked_line: str) -> bool:
    """Return True iff the line has a #[cfg(...)] enabling test mode (excluding cfg(not(test)))."""
    for m in RE_RUST_CFG_ATTR.finditer(masked_line):
        expr = m.group(1)
        # Strip negated predicates like `not(test)` before checking for `test`.
        while True:
            stripped = re.sub(r"\bnot\s*\([^()]*\)", "", expr)
            if stripped == expr:
                break
            expr = stripped
        if re.search(r"\btest\b", expr):
            return True
    return False


def check_pure_model_boundaries(root: pathlib.Path) -> List[Violation]:
    violations: List[Violation] = []
    src_dir = root / "desktop" / "src"
    if not src_dir.is_dir():
        return violations

    for p in src_dir.rglob("*.ts"):
        if "node_modules" in p.parts or "dist" in p.parts:
            continue
        if not RE_MODEL_FILE.match(p.name):
            continue
        try:
            content = p.read_text(encoding="utf-8")
        except OSError:
            continue

        for idx, line in enumerate(content.splitlines(), 1):
            stripped = line.strip()
            if stripped.startswith("//") or stripped.startswith("/*") or stripped.startswith("*"):
                continue
            if RE_FORBIDDEN_MODEL_IMPORT.search(line):
                violations.append(
                    Violation(
                        file_path=str(p.as_posix()),
                        line_number=idx,
                        rule_id="ARCH001_PURE_MODEL_BOUNDARY",
                        message=f"Forbidden framework import in pure model: {stripped}",
                        fix="Move UI/framework dependencies (React, Tauri) out of pure domain model modules into components, hooks, or service layers.",
                    )
                )
            if RE_FORBIDDEN_MODEL_BROWSER.search(line):
                violations.append(
                    Violation(
                        file_path=str(p.as_posix()),
                        line_number=idx,
                        rule_id="ARCH001_PURE_MODEL_BOUNDARY",
                        message=f"Forbidden browser global in pure model: {stripped}",
                        fix="Move browser globals (window, document, localStorage) out of pure domain model modules into UI hooks or services.",
                    )
                )

    return violations


def check_rust_no_proxy(root: pathlib.Path) -> List[Violation]:
    violations: List[Violation] = []
    rust_dir = root / "desktop" / "src-tauri" / "src"
    if not rust_dir.is_dir():
        return violations

    for p in rust_dir.rglob("*.rs"):
        if "target" in p.parts:
            continue
        try:
            raw_content = p.read_text(encoding="utf-8")
        except OSError:
            continue

        clean = _strip_rust_comments_preserve_lines(raw_content)
        lines = clean.splitlines()
        raw_lines = raw_content.splitlines()
        in_test_module = False
        pending_test_attr = False
        test_brace_depth = 0
        current_brace_depth = 0

        for idx, line in enumerate(lines, 1):
            masked = _mask_rust_literals_preserve_len(line)
            trimmed = masked.strip()

            open_braces = masked.count("{")
            close_braces = masked.count("}")

            if _is_rust_cfg_test_attr(masked):
                pending_test_attr = True

            line_is_test = in_test_module

            if pending_test_attr:
                if open_braces > 0:
                    in_test_module = True
                    test_brace_depth = current_brace_depth
                    pending_test_attr = False
                    line_is_test = True
                elif trimmed.endswith(";") or (";" in trimmed and open_braces == 0):
                    pending_test_attr = False

            current_brace_depth += open_braces - close_braces

            if in_test_module and current_brace_depth <= test_brace_depth and (close_braces > 0 or open_braces > 0):
                in_test_module = False

            if ".no_proxy()" in masked:
                if not line_is_test:
                    violations.append(
                        Violation(
                            file_path=str(p.as_posix()),
                            line_number=idx,
                            rule_id="ARCH002_NO_PROXY_IN_PRODUCTION",
                            message=f"Production Rust HTTP client calls .no_proxy(): {raw_lines[idx - 1].strip()}",
                            fix="Remove .no_proxy() from production HTTP client builder so requests respect Windows system proxy; restrict .no_proxy() exclusively to #[cfg(test)].",
                        )
                    )

    return violations


def check_lint_suppressions(root: pathlib.Path) -> List[Violation]:
    violations: List[Violation] = []

    # 1. Desktop frontend files (desktop/src and desktop/tests)
    for ts_dir in (root / "desktop" / "src", root / "desktop" / "tests"):
        if not ts_dir.is_dir():
            continue
        for ext in ("*.ts", "*.tsx"):
            for p in ts_dir.rglob(ext):
                if "node_modules" in p.parts or "dist" in p.parts:
                    continue
                try:
                    content = p.read_text(encoding="utf-8")
                except OSError:
                    continue
                for idx, line in enumerate(content.splitlines(), 1):
                    if RE_TS_SUPPRESS.search(line):
                        violations.append(
                            Violation(
                                file_path=str(p.as_posix()),
                                line_number=idx,
                                rule_id="ARCH003_NO_SILENT_LINT_SUPPRESSION",
                                message=f"Forbidden TypeScript suppression directive: {line.strip()}",
                                fix="Fix the underlying TypeScript error directly; do not hide type errors behind @ts-ignore, @ts-nocheck, or @ts-expect-error.",
                            )
                        )

    # 2. Rust files (desktop/src-tauri/src)
    rust_src = root / "desktop" / "src-tauri" / "src"
    if rust_src.is_dir():
        for p in rust_src.rglob("*.rs"):
            if "target" in p.parts:
                continue
            try:
                content = p.read_text(encoding="utf-8")
            except OSError:
                continue
            for idx, line in enumerate(content.splitlines(), 1):
                if RE_CLIPPY_ALL_SUPPRESS.search(line):
                    violations.append(
                        Violation(
                            file_path=str(p.as_posix()),
                            line_number=idx,
                            rule_id="ARCH003_NO_SILENT_LINT_SUPPRESSION",
                            message=f"Forbidden Clippy blanket suppression: {line.strip()}",
                            fix="Fix the Clippy warning or allow only the specific lint rule ID (e.g. #[allow(clippy::too_many_arguments)]); never blanket suppress clippy::all.",
                        )
                    )

    # 3. Python files (collector and tools)
    for py_dir in (root / "collector", root / "tools"):
        if not py_dir.is_dir():
            continue
        for p in py_dir.rglob("*.py"):
            if ".venv" in p.parts or "__pycache__" in p.parts:
                continue
            # Skip checking the boundary checkers themselves for comments
            if p.name in ("check_boundaries.py", "test_check_boundaries.py"):
                continue
            try:
                content = p.read_text(encoding="utf-8")
            except OSError:
                continue

            try:
                tokens = list(tokenize.generate_tokens(io.StringIO(content).readline))
            except tokenize.TokenError:
                continue

            for tok in tokens:
                if tok.type == tokenize.COMMENT:
                    if RE_BARE_NOQA.search(tok.string):
                        violations.append(
                            Violation(
                                file_path=str(p.as_posix()),
                                line_number=tok.start[0],
                                rule_id="ARCH003_NO_SILENT_LINT_SUPPRESSION",
                                message=f"Bare # noqa comment without specific rule codes: {tok.string.strip()}",
                                fix="Specify explicit rule codes on noqa comments (e.g. '# noqa: F401' or '# noqa: E501') instead of bare '# noqa'.",
                            )
                        )

    return violations


ALLOWED_CREDENTIAL_SERIALIZE_FIELDS = {
    # Persisted strictly inside DPAPI-encrypted ciphertext (wm-session.dpapi), never returned via IPC or logs.
    ("market_credentials.rs", "SavedSession", "token"),
}


def check_credential_leakage(root: pathlib.Path) -> List[Violation]:
    violations: List[Violation] = []
    rust_dir = root / "desktop" / "src-tauri" / "src"
    if not rust_dir.is_dir():
        return violations

    for p in sorted(rust_dir.rglob("*.rs")):
        if "target" in p.parts:
            continue
        try:
            content = p.read_text(encoding="utf-8")
        except OSError:
            continue

        clean = _strip_rust_comments_preserve_lines(content)
        lines = clean.splitlines()
        in_derive_attr = False
        derive_buf = ""
        in_serialize_derive = False
        in_struct = False
        struct_name = ""
        struct_brace_depth = 0
        skip_next_field = False

        for idx, line in enumerate(lines, 1):
            trimmed = line.strip()
            if not trimmed:
                continue

            if not in_struct:
                if in_derive_attr:
                    close_match = re.search(r"\)\s*\]", trimmed)
                    if close_match is None:
                        derive_buf += " " + trimmed
                        continue
                    derive_buf += " " + trimmed[: close_match.end()]
                    in_derive_attr = False
                    if re.search(r"\bSerialize\b", derive_buf):
                        in_serialize_derive = True
                    derive_buf = ""
                    trimmed = trimmed[close_match.end() :].strip()
                    if not trimmed:
                        continue

                while "#[derive(" in trimmed:
                    start_idx = trimmed.find("#[derive(")
                    close_match = re.search(r"\)\s*\]", trimmed[start_idx:])
                    if close_match is None:
                        in_derive_attr = True
                        derive_buf = trimmed[start_idx:]
                        trimmed = ""
                        break
                    end_idx = start_idx + close_match.end()
                    derive_span = trimmed[start_idx:end_idx]
                    if re.search(r"\bSerialize\b", derive_span):
                        in_serialize_derive = True
                    trimmed = trimmed[end_idx:].strip()

                if not trimmed:
                    continue

            if in_serialize_derive and not in_struct:
                if trimmed.startswith("#["):
                    # Handle attribute + struct on the same line, e.g. `#[serde(rename_all = "...")] struct Foo {`
                    close_bracket = trimmed.rfind("]")
                    after_attr = trimmed[close_bracket + 1 :].strip() if close_bracket != -1 else ""
                    if not after_attr:
                        continue
                    trimmed = after_attr
                m_struct = re.search(r"\bstruct\s+([A-Za-z0-9_]+)", trimmed)
                if m_struct:
                    struct_name = m_struct.group(1)
                    in_serialize_derive = False
                    if "{" in trimmed:
                        in_struct = True
                        struct_brace_depth = 0
                        skip_next_field = False
                    elif ";" in trimmed:
                        # Tuple/unit struct: no named fields.
                        struct_name = ""
                        continue
                    else:
                        in_struct = True
                        struct_brace_depth = 0
                        skip_next_field = False
                elif re.search(r"\b(?:enum|fn|mod|impl|trait|type|const|static)\b", trimmed):
                    in_serialize_derive = False
                    continue

            if in_struct:
                body_part = trimmed
                if struct_brace_depth == 0:
                    brace_pos = trimmed.find("{")
                    if brace_pos != -1:
                        body_part = trimmed[brace_pos + 1 :]
                        struct_brace_depth += trimmed.count("{") - trimmed.count("}")
                    else:
                        continue
                else:
                    struct_brace_depth += trimmed.count("{") - trimmed.count("}")

                if "#[serde(skip" in body_part:
                    skip_next_field = True
                    # If field is on the same line after `#[serde(skip...)]`, strip it from inspection.
                    body_part = re.sub(r"#\[serde\(skip[^\]]*\)\]\s*(?:pub(?:\([^)]*\))?\s+)?[A-Za-z0-9_]+\s*:[^,}]+", "", body_part)
                    if not re.search(r"(?:pub(?:\([^)]*\))?\s+)?[A-Za-z0-9_]+\s*:", body_part):
                        if struct_brace_depth <= 0:
                            in_struct = False
                            struct_name = ""
                            skip_next_field = False
                        continue

                if skip_next_field and body_part.startswith("#["):
                    continue

                if not skip_next_field:
                    for token in re.split(r"[,;]", body_part.replace("}", "")):
                        field_match = re.search(r"(?:pub(?:\([^)]*\))?\s+)?([A-Za-z0-9_]+)\s*:", token)
                        if field_match:
                            raw_field = field_match.group(1)
                            field_name = raw_field.lower()
                            if (p.name, struct_name, raw_field) in ALLOWED_CREDENTIAL_SERIALIZE_FIELDS:
                                continue
                            for cred_token in sorted(FORBIDDEN_CREDENTIAL_FIELDS):
                                if cred_token in field_name:
                                    violations.append(
                                        Violation(
                                            file_path=str(p.as_posix()),
                                            line_number=idx,
                                            rule_id="ARCH004_NO_RAW_CREDENTIAL_SERIALIZATION",
                                            message=f"Struct '{struct_name}' deriving Serialize exposes credential field '{raw_field}'",
                                            fix=f"Remove raw credential field '{raw_field}' from serialized view/diagnostic struct '{struct_name}', or annotate it with #[serde(skip)].",
                                        )
                                    )
                                    break
                else:
                    if re.search(r"(?:pub(?:\([^)]*\))?\s+)?([A-Za-z0-9_]+)\s*:", body_part):
                        skip_next_field = False

                if struct_brace_depth <= 0:
                    in_struct = False
                    struct_name = ""
                    skip_next_field = False

    return violations


def check_skill_hygiene(root: pathlib.Path) -> List[Violation]:
    violations: List[Violation] = []
    skills_dir = root / ".agents" / "skills"
    if not skills_dir.is_dir():
        return violations

    for skill_file in skills_dir.glob("*/SKILL.md"):
        try:
            raw_bytes = skill_file.read_bytes()
        except OSError:
            continue

        if len(raw_bytes) > 24000:
            violations.append(
                Violation(
                    file_path=str(skill_file.as_posix()),
                    line_number=1,
                    rule_id="ARCH005_SKILL_HYGIENE",
                    message=f"Skill file size ({len(raw_bytes)} bytes) exceeds maximum limit of 24,000 bytes",
                    fix="Condense the skill documentation or extract reference materials to separate reference files to stay under 24,000 bytes.",
                )
            )

        try:
            text = raw_bytes.decode("utf-8")
        except UnicodeDecodeError:
            violations.append(
                Violation(
                    file_path=str(skill_file.as_posix()),
                    line_number=1,
                    rule_id="ARCH005_SKILL_HYGIENE",
                    message="Skill file is not valid UTF-8 text",
                    fix="Save the SKILL.md file with UTF-8 encoding.",
                )
            )
            continue

        lines = text.splitlines()
        if not lines or lines[0].strip() != "---":
            violations.append(
                Violation(
                    file_path=str(skill_file.as_posix()),
                    line_number=1,
                    rule_id="ARCH005_SKILL_HYGIENE",
                    message="SKILL.md must begin with YAML frontmatter delimiter '---'",
                    fix="Add '---' frontmatter at line 1 containing 'name:' and 'description:'.",
                )
            )
            continue

        closing_idx = -1
        has_name = False
        has_desc = False

        for idx, line in enumerate(lines[1:], 2):
            trimmed = line.strip()
            if trimmed == "---":
                closing_idx = idx
                break
            if trimmed.startswith("name:"):
                has_name = True
            elif trimmed.startswith("description:"):
                has_desc = True

        if closing_idx == -1:
            violations.append(
                Violation(
                    file_path=str(skill_file.as_posix()),
                    line_number=1,
                    rule_id="ARCH005_SKILL_HYGIENE",
                    message="Unterminated YAML frontmatter in SKILL.md (missing closing '---')",
                    fix="Close the YAML frontmatter block with '---'.",
                )
            )
        else:
            if not has_name:
                violations.append(
                    Violation(
                        file_path=str(skill_file.as_posix()),
                        line_number=1,
                        rule_id="ARCH005_SKILL_HYGIENE",
                        message="Missing required 'name:' key in YAML frontmatter",
                        fix="Add 'name: <skill-name>' to the frontmatter.",
                    )
                )
            if not has_desc:
                violations.append(
                    Violation(
                        file_path=str(skill_file.as_posix()),
                        line_number=1,
                        rule_id="ARCH005_SKILL_HYGIENE",
                        message="Missing required 'description:' key in YAML frontmatter",
                        fix="Add 'description: <summary>' to the frontmatter.",
                    )
                )

    return violations


def _strip_rust_comments_preserve_lines(src: str) -> str:
    """Replace // and nested /* */ comments with spaces while preserving newlines and literals."""
    out: List[str] = []
    i = 0
    n = len(src)
    in_str = False
    raw_hashes: int | None = None
    in_line_comment = False
    block_comment_depth = 0

    while i < n:
        ch = src[i]
        nxt = src[i + 1] if i + 1 < n else ""

        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
                out.append("\n")
            else:
                out.append(" ")
            i += 1
            continue

        if block_comment_depth > 0:
            if ch == "/" and nxt == "*":
                block_comment_depth += 1
                out.append("  ")
                i += 2
            elif ch == "*" and nxt == "/":
                block_comment_depth -= 1
                out.append("  ")
                i += 2
            elif ch == "\n":
                out.append("\n")
                i += 1
            else:
                out.append(" ")
                i += 1
            continue

        if raw_hashes is not None:
            if ch == '"' and src[i + 1 : i + 1 + raw_hashes] == "#" * raw_hashes:
                out.append('"' + "#" * raw_hashes)
                i += 1 + raw_hashes
                raw_hashes = None
                continue
            out.append(ch)
            i += 1
            continue

        if in_str:
            if ch == "\\" and i + 1 < n:
                out.append(ch)
                out.append(nxt)
                i += 2
                continue
            if ch == '"':
                in_str = False
            out.append(ch)
            i += 1
            continue

        if ch == "/" and nxt == "/":
            in_line_comment = True
            out.append("  ")
            i += 2
            continue
        if ch == "/" and nxt == "*":
            block_comment_depth = 1
            out.append("  ")
            i += 2
            continue

        if ch == "r" or (ch == "b" and nxt == "r"):
            start = i
            j = i + (2 if ch == "b" else 1)
            hashes = 0
            while j < n and src[j] == "#":
                hashes += 1
                j += 1
            if j < n and src[j] == '"':
                prev = src[i - 1] if i > 0 else " "
                if not (prev.isalnum() or prev == "_"):
                    out.append(src[start : j + 1])
                    raw_hashes = hashes
                    i = j + 1
                    continue

        if ch == '"':
            in_str = True
            out.append(ch)
            i += 1
            continue

        if ch == "'":
            if i + 2 < n and src[i + 1] == "\\":
                end_q = src.find("'", i + 2)
                if end_q != -1 and end_q - i <= 8:
                    out.append(src[i : end_q + 1])
                    i = end_q + 1
                    continue
            elif i + 2 < n and src[i + 2] == "'" and src[i + 1] != "\n":
                out.append(src[i : i + 3])
                i += 3
                continue

        out.append(ch)
        i += 1

    return "".join(out)


def _mask_rust_literals_preserve_len(line: str) -> str:
    """Replace contents inside string/char literals with spaces while preserving length."""
    out: List[str] = []
    i = 0
    n = len(line)
    in_str = False
    while i < n:
        ch = line[i]
        if in_str:
            if ch == "\\" and i + 1 < n:
                out.append("  ")
                i += 2
                continue
            if ch == '"':
                in_str = False
                out.append('"')
                i += 1
                continue
            out.append(" ")
            i += 1
            continue
        if ch == '"':
            in_str = True
            out.append('"')
            i += 1
            continue
        if ch == "'" and i + 2 < n and line[i + 1] == "\\":
            end_q = line.find("'", i + 2)
            if end_q != -1 and end_q - i <= 8:
                out.append("'" + " " * (end_q - i - 1) + "'")
                i = end_q + 1
                continue
        if ch == "'" and i + 2 < n and line[i + 2] == "'":
            out.append("' '")
            i += 3
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def check_rust_hardcoded_cjk_errors(root: pathlib.Path) -> List[Violation]:
    violations: List[Violation] = []
    rust_dir = root / "desktop" / "src-tauri" / "src"
    if not rust_dir.is_dir():
        return violations

    for p in sorted(rust_dir.rglob("*.rs")):
        if "target" in p.parts:
            continue
        try:
            raw_content = p.read_text(encoding="utf-8")
        except OSError:
            continue

        clean = _strip_rust_comments_preserve_lines(raw_content)
        lines = clean.splitlines()
        raw_lines = raw_content.splitlines()

        in_test_module = False
        pending_test_attr = False
        test_brace_depth = 0
        current_brace_depth = 0

        paren_depth = 0
        err_stack: List[int] = []

        for idx, line in enumerate(lines, 1):
            masked = _mask_rust_literals_preserve_len(line)
            trimmed = masked.strip()

            open_braces = masked.count("{")
            close_braces = masked.count("}")

            if _is_rust_cfg_test_attr(masked):
                pending_test_attr = True

            line_is_test = in_test_module

            if pending_test_attr:
                if open_braces > 0:
                    in_test_module = True
                    test_brace_depth = current_brace_depth
                    pending_test_attr = False
                    line_is_test = True
                elif trimmed.endswith(";") or (";" in trimmed and open_braces == 0):
                    pending_test_attr = False

            current_brace_depth += open_braces - close_braces

            if in_test_module and current_brace_depth <= test_brace_depth and (close_braces > 0 or open_braces > 0):
                in_test_module = False

            if line_is_test:
                continue

            call_open_positions = {m.end() - 1 for m in RE_RUST_ERR_CALL.finditer(masked)}
            line_flagged = False

            for pos, ch in enumerate(masked):
                if pos in call_open_positions:
                    err_stack.append(paren_depth)
                if ch == "(":
                    paren_depth += 1
                elif ch == ")":
                    paren_depth -= 1
                    while err_stack and paren_depth <= err_stack[-1]:
                        err_stack.pop()
                if err_stack and not line_flagged and pos < len(line) and RE_CJK_CHAR.match(line[pos]):
                    line_flagged = True
                    violations.append(
                        Violation(
                            file_path=str(p.as_posix()),
                            line_number=idx,
                            rule_id="I18N001_RUST_HARDCODED_CJK_ERROR",
                            message=f"Hardcoded CJK string in Rust error expression: {raw_lines[idx - 1].strip()}",
                            fix="Return a structured machine-readable error via crate::i18n_error::{code, with_detail, with_params} and register EN/ZH messages in desktop/src/backendErrorModel.ts.",
                        )
                    )

    return violations


def check_single_guard_chokepoints(root: pathlib.Path) -> List[Violation]:
    """ARCH007: Security guards must live in their single-owner choke-point modules."""
    violations: List[Violation] = []

    rust_net_owner = root / "desktop" / "src-tauri" / "src" / "net_guard.rs"
    rust_redact_owner = root / "desktop" / "src-tauri" / "src" / "redact.rs"
    node_net_owner = root / "services" / "_shared" / "net-guard.mjs"
    js_scan_owner = root / "desktop" / "src" / "assistant" / "agentNative" / "jsScanModel.ts"
    ts_redact_owner = root / "desktop" / "src" / "redactModel.ts"

    # 1. No hand-rolled JS comment strippers outside jsScanModel.ts
    agent_dir = root / "desktop" / "src" / "assistant" / "agentNative"
    if agent_dir.exists():
        for p in sorted(agent_dir.glob("*.ts")):
            if p.resolve() == js_scan_owner.resolve():
                continue
            for idx, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
                if re.search(r"\bfunction\s+stripJsCommentsFor(?:Forge)?Scan\b", line):
                    violations.append(
                        Violation(
                            file_path=str(p.as_posix()),
                            line_number=idx,
                            rule_id="ARCH007_SINGLE_GUARD_CHOKEPOINT",
                            message="Duplicate hand-rolled JS comment stripper outside jsScanModel.ts.",
                            fix="Import stripJsCommentsForSecurityScan from desktop/src/assistant/agentNative/jsScanModel.ts.",
                        )
                    )

    # 2. No duplicate isPrivateOrReservedIp definitions in Node services outside services/_shared/net-guard.mjs
    services_dir = root / "services"
    if services_dir.exists():
        for p in sorted(services_dir.rglob("*.mjs")):
            if p.resolve() == node_net_owner.resolve() or "node_modules" in p.parts:
                continue
            for idx, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
                if re.search(r"\bexport\s+function\s+isPrivateOrReservedIp\b", line):
                    violations.append(
                        Violation(
                            file_path=str(p.as_posix()),
                            line_number=idx,
                            rule_id="ARCH007_SINGLE_GUARD_CHOKEPOINT",
                            message="Duplicate SSRF IP classifier defined outside services/_shared/net-guard.mjs.",
                            fix="Import and re-export isPrivateOrReservedIp from ../_shared/net-guard.mjs.",
                        )
                    )

    # 3. No duplicate redactSecrets definitions in frontend TS outside desktop/src/redactModel.ts
    desktop_src = root / "desktop" / "src"
    if desktop_src.exists():
        for p in sorted(desktop_src.rglob("*.ts")):
            if p.resolve() == ts_redact_owner.resolve():
                continue
            for idx, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
                if re.search(r"\bexport\s+function\s+redactSecrets\b", line):
                    violations.append(
                        Violation(
                            file_path=str(p.as_posix()),
                            line_number=idx,
                            rule_id="ARCH007_SINGLE_GUARD_CHOKEPOINT",
                            message="Duplicate redactSecrets implementation outside desktop/src/redactModel.ts.",
                            fix="Import and re-export redactSecrets from desktop/src/redactModel.ts.",
                        )
                    )

    # 4. mcp_bridge.rs must never read assistant_proxy's general provider vault directly
    mcp_rs = root / "desktop" / "src-tauri" / "src" / "mcp_bridge.rs"
    if mcp_rs.exists():
        for idx, line in enumerate(mcp_rs.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            if "load_profile_key_from_path" in line or "assistant_proxy::secret_path" in line:
                violations.append(
                    Violation(
                        file_path=str(mcp_rs.as_posix()),
                        line_number=idx,
                        rule_id="ARCH007_SINGLE_GUARD_CHOKEPOINT",
                        message="mcp_bridge.rs accessed shared provider DPAPI vault directly.",
                        fix="Use crate::assistant_proxy::load_mcp_bearer_key_from_dir with strict mcp_ namespace isolation.",
                    )
                )

    # 5. Rust single-owner net_guard and redact enforcement in consolidated modules
    for rel in ("assistant_proxy.rs", "mcp_bridge.rs", "semantic_embed.rs"):
        p = root / "desktop" / "src-tauri" / "src" / rel
        if not p.exists() or p.resolve() == rust_net_owner.resolve():
            continue
        for idx, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            if re.search(r"\bfn\s+is_disallowed_remote_ipv6\b", line):
                violations.append(
                    Violation(
                        file_path=str(p.as_posix()),
                        line_number=idx,
                        rule_id="ARCH007_SINGLE_GUARD_CHOKEPOINT",
                        message="Duplicate IPv6 SSRF classifier outside desktop/src-tauri/src/net_guard.rs.",
                        fix="Delegate IP classification to crate::assistant_proxy::net_guard.",
                    )
                )

    for rel in ("assistant_log.rs", "diagnostics.rs"):
        p = root / "desktop" / "src-tauri" / "src" / rel
        if not p.exists() or p.resolve() == rust_redact_owner.resolve():
            continue
        for idx, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            if "RE_HEADER_SECRET" in line:
                violations.append(
                    Violation(
                        file_path=str(p.as_posix()),
                        line_number=idx,
                        rule_id="ARCH007_SINGLE_GUARD_CHOKEPOINT",
                        message="Duplicate secret redaction regex outside desktop/src-tauri/src/redact.rs.",
                        fix="Delegate redaction to crate::assistant_proxy::redact.",
                    )
                )

    return violations


def run_all_checks(root: pathlib.Path) -> List[Violation]:
    all_violations: List[Violation] = []
    all_violations.extend(check_pure_model_boundaries(root))
    all_violations.extend(check_rust_no_proxy(root))
    all_violations.extend(check_lint_suppressions(root))
    all_violations.extend(check_credential_leakage(root))
    all_violations.extend(check_skill_hygiene(root))
    all_violations.extend(check_rust_hardcoded_cjk_errors(root))
    all_violations.extend(check_single_guard_chokepoints(root))
    return all_violations


def main() -> int:
    parser = argparse.ArgumentParser(description="Check architectural boundaries and static discipline")
    parser.add_argument("root", nargs="?", default=".", help="Root directory of repository (default: .)")
    args = parser.parse_args()

    root_path = pathlib.Path(args.root).resolve()
    violations = run_all_checks(root_path)

    if violations:
        print(f"\n[BOUNDARY VIOLATIONS FOUND: {len(violations)}]\n", file=sys.stderr)
        for v in violations:
            print(v.format(), file=sys.stderr)
            print("", file=sys.stderr)
        return 1

    print("OK: All architectural boundaries and static rules passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
