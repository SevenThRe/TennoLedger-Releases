const REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'delete',
  'void',
  'typeof',
  'yield',
  'await',
  'in',
  'instanceof',
  'new',
  'else',
  'do',
]);

const CONTROL_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);
const STATEMENT_BLOCK_KEYWORDS = new Set(['try', 'catch', 'finally', 'else', 'do', 'switch']);
const DECL_OR_EXPR_BLOCK_KEYWORDS = new Set(['function', 'class']);

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36) {
    return true;
  }
  return code >= 0x80 && /^[$_\p{ID_Start}]$/u.test(ch);
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  if (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 95 ||
    code === 36
  ) {
    return true;
  }
  return code >= 0x80 && /^[$_\u200c\u200d\p{ID_Continue}]$/u.test(ch);
}

function isEcmaLineTerminator(ch: string): boolean {
  return ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029';
}

function isEcmaWhiteSpace(ch: string): boolean {
  return (
    ch === ' ' ||
    ch === '\t' ||
    ch === '\v' ||
    ch === '\f' ||
    ch === '\u00a0' ||
    ch === '\ufeff' ||
    (ch.charCodeAt(0) > 0x7f && !isEcmaLineTerminator(ch) && /^\s$/u.test(ch))
  );
}

function isHexDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

function tryReadUnicodeEscape(
  src: string,
  pos: number,
): { char: string; nextPos: number } | null {
  const n = src.length;
  if (pos + 2 >= n || src[pos] !== '\\' || src[pos + 1] !== 'u') return null;
  if (src[pos + 2] === '{') {
    let end = pos + 3;
    while (end < n && isHexDigit(src[end])) end += 1;
    if (end > pos + 3 && end < n && src[end] === '}') {
      const cp = Number.parseInt(src.slice(pos + 3, end), 16);
      if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) {
        return { char: String.fromCodePoint(cp), nextPos: end + 1 };
      }
    }
    return null;
  }
  if (pos + 6 <= n) {
    const hex = src.slice(pos + 2, pos + 6);
    if (/^[0-9a-fA-F]{4}$/.test(hex)) {
      const cp = Number.parseInt(hex, 16);
      return { char: String.fromCharCode(cp), nextPos: pos + 6 };
    }
  }
  return null;
}

function tryReadStringEscape(
  src: string,
  pos: number,
): { char: string; nextPos: number } | null {
  const n = src.length;
  if (pos + 1 >= n || src[pos] !== '\\') return null;
  const nxt = src[pos + 1];
  if (nxt === '\r' && pos + 2 < n && src[pos + 2] === '\n') {
    return { char: '', nextPos: pos + 3 };
  }
  if (nxt === '\n' || nxt === '\r' || nxt === '\u2028' || nxt === '\u2029') {
    return { char: '', nextPos: pos + 2 };
  }
  if (nxt === 'u') {
    return tryReadUnicodeEscape(src, pos);
  }
  if (nxt === 'x') {
    if (pos + 4 <= n) {
      const hex = src.slice(pos + 2, pos + 4);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        return { char: String.fromCharCode(Number.parseInt(hex, 16)), nextPos: pos + 4 };
      }
    }
    return null;
  }
  if (nxt >= '0' && nxt <= '7') {
    const maxDigits = nxt <= '3' ? 3 : 2;
    let end = pos + 2;
    const limit = Math.min(n, pos + 1 + maxDigits);
    while (end < limit && src[end] >= '0' && src[end] <= '7') {
      end += 1;
    }
    const code = Number.parseInt(src.slice(pos + 1, end), 8);
    return { char: String.fromCharCode(code), nextPos: end };
  }
  if (
    nxt === 'b' ||
    nxt === 'f' ||
    nxt === 'n' ||
    nxt === 'r' ||
    nxt === 't' ||
    nxt === 'v' ||
    nxt === '8' ||
    nxt === '9'
  ) {
    return null;
  }
  // ECMAScript IdentityEscape: non-special escapes (e.g. \o, \a, \i) evaluate to the character itself.
  return { char: nxt, nextPos: pos + 2 };
}

function findRegexLiteralEnd(src: string, openSlashPos: number): number {
  const n = src.length;
  let i = openSlashPos + 1;
  let inCharClass = false;
  while (i < n) {
    const ch = src[i];
    if (isEcmaLineTerminator(ch)) return -1;
    if (ch === '\\') {
      if (i + 1 >= n || isEcmaLineTerminator(src[i + 1])) return -1;
      i += 2;
      continue;
    }
    if (ch === '[' && !inCharClass) {
      inCharClass = true;
      i += 1;
      continue;
    }
    if (ch === ']' && inCharClass) {
      inCharClass = false;
      i += 1;
      continue;
    }
    if (ch === '/' && !inCharClass) {
      let end = i + 1;
      while (end < n && /[a-z]/i.test(src[end])) {
        end += 1;
      }
      return end;
    }
    i += 1;
  }
  return -1;
}

function wrapFoldedLiteral(merged: string): string {
  if (!merged.includes('"') && !merged.includes('\n') && !merged.includes('\r')) {
    return `"${merged}"`;
  }
  if (!merged.includes("'") && !merged.includes('\n') && !merged.includes('\r')) {
    return `'${merged}'`;
  }
  if (!merged.includes('`') && !merged.includes('${')) {
    return `\`${merged}\``;
  }
  return JSON.stringify(merged);
}

const STATIC_LITERAL_TOKEN_RE =
  /^\s*(?:(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1|`((?:\\.|(?!\$\{)[^\\`])*)`)\s*/;

const ARRAY_LITERAL_PREFIX_KEYWORDS = new Set([
  'return',
  'typeof',
  'void',
  'await',
  'yield',
  'delete',
  'throw',
  'case',
  'in',
  'of',
  'else',
  'export',
  'default',
  'do',
]);

function isArrayLiteralAt(source: string, bracketOffset: number): boolean {
  let i = bracketOffset - 1;
  while (i >= 0 && /\s/.test(source[i])) {
    i -= 1;
  }
  if (i < 0) return true;
  const prev = source[i];
  if (/[=([,:;?{!+\-*/%&|^~<>]/.test(prev)) {
    return true;
  }
  if (/[A-Za-z0-9_$]/.test(prev)) {
    let start = i;
    while (start > 0 && /[A-Za-z0-9_$]/.test(source[start - 1])) {
      start -= 1;
    }
    const ident = source.slice(start, i + 1);
    return ARRAY_LITERAL_PREFIX_KEYWORDS.has(ident);
  }
  return false;
}

function extractStaticStringList(listSource: string): string[] | null {
  let rest = listSource.trim();
  if (!rest) return null;
  const parts: string[] = [];
  while (rest.length > 0) {
    const match = rest.match(STATIC_LITERAL_TOKEN_RE);
    if (!match) return null;
    parts.push(match[2] ?? match[3] ?? '');
    rest = rest.slice(match[0].length);
    if (rest.length === 0) break;
    if (rest[0] !== ',') return null;
    rest = rest.slice(1).trimStart();
  }
  return parts.length > 0 ? parts : null;
}

function foldConcatenatedStringLiterals(raw: string): string {
  const staticTemplateInterpPattern =
    /`((?:\\.|(?!\$\{)[^\\`])*)\$\{\s*(?:(['"])((?:\\.|(?!\2)[^\\\r\n])*)\2|`((?:\\.|(?!\$\{)[^\\`])*)`)\s*\}((?:\\.|[^\\`])*)`/g;
  const redundantParenLiteralPattern =
    /(^|[=:,([?+\-*/!&|^~;{}\s])\s*\(\s*(?:(['"])((?:\\.|(?!\2)[^\\\r\n])*)\2|`((?:\\.|(?!\$\{)[^\\`])*)`)\s*\)/g;
  const concatPattern =
    /(?:(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1|`((?:\\.|(?!\$\{)[^\\`])*)`)\s*\+\s*(?:(['"])((?:\\.|(?!\4)[^\\\r\n])*)\4|`((?:\\.|(?!\$\{)[^\\`])*)`)/g;
  const arrayJoinPattern =
    /\[([^\[\]]{1,4096})\]\s*(?:(?:\?\.\s*|\.\s*)join\b|(?:\?\.\s*)?\[\s*(?:(['"])join\2|`join`)\s*\])\s*\(\s*(?:(['"])\3|``)\s*\)/g;
  const stringConcatPattern =
    /(?:(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1|`((?:\\.|(?!\$\{)[^\\`])*)`)\s*(?:(?:\?\.\s*|\.\s*)concat\b|(?:\?\.\s*)?\[\s*(?:(['"])concat\4|`concat`)\s*\])\s*\(([^()]{0,4096})\)/g;
  let current = raw;
  for (let pass = 0; pass < 12; pass += 1) {
    let next = current.replace(
      staticTemplateInterpPattern,
      (_m, head: string, _q: string | undefined, qBody: string | undefined, tBody: string | undefined, tail: string) =>
        `\`${head}${qBody ?? tBody ?? ''}${tail}\``,
    );
    next = next.replace(
      redundantParenLiteralPattern,
      (
        _m,
        prefix: string,
        _q: string | undefined,
        qBody: string | undefined,
        tBody: string | undefined,
      ) => `${prefix}${wrapFoldedLiteral(qBody ?? tBody ?? '')}`,
    );
    next = next.replace(
      concatPattern,
      (
        _m,
        _q1: string | undefined,
        body1: string | undefined,
        tpl1: string | undefined,
        _q2: string | undefined,
        body2: string | undefined,
        tpl2: string | undefined,
      ) => wrapFoldedLiteral(`${body1 ?? tpl1 ?? ''}${body2 ?? tpl2 ?? ''}`),
    );
    next = next.replace(
      arrayJoinPattern,
      (full: string, itemsSource: string, _jq: string | undefined, _sq: string | undefined, offset: number, whole: string) => {
        if (!isArrayLiteralAt(whole, offset)) return full;
        const parts = extractStaticStringList(itemsSource);
        if (!parts) return full;
        return wrapFoldedLiteral(parts.join(''));
      },
    );
    next = next.replace(
      stringConcatPattern,
      (
        full: string,
        _q1: string | undefined,
        qBody: string | undefined,
        tBody: string | undefined,
        _cq: string | undefined,
        argsStr: string,
      ) => {
        const head = qBody ?? tBody ?? '';
        if (!argsStr.trim()) {
          return wrapFoldedLiteral(head);
        }
        const parts = extractStaticStringList(argsStr);
        if (!parts) return full;
        return wrapFoldedLiteral(`${head}${parts.join('')}`);
      },
    );
    if (next === current) break;
    current = next;
  }
  return current;
}

/**
 * ECMAScript-aware comment and literal stripper for sandbox & ToolForge static gates.
 */
export function stripJsCommentsForSecurityScan(src: string): {
  rawStrings: string;
  maskedStrings: string;
  hasUnicodeIdentEscape: boolean;
} {
  const rawOut: string[] = [];
  const maskedOut: string[] = [];
  let i = 0;
  const n = src.length;
  let quote: "'" | '"' | '`' | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  const braceStack: Array<'expr' | 'block' | 'template'> = [];
  const parenStack: Array<'for' | 'control' | 'expr'> = [];
  let expectsExpr = true;
  let atStatementStart = true;
  let prevWasDot = false;
  let lastIdent = '';
  let lastTokenWasControlCloseParen = false;
  let pendingBlockKind: 'expr' | 'block' | null = null;
  let hasUnicodeIdentEscape = false;

  while (i < n) {
    const ch = src[i];
    const nxt = i + 1 < n ? src[i + 1] : '';

    if (inLineComment) {
      if (isEcmaLineTerminator(ch)) {
        inLineComment = false;
        rawOut.push(ch);
        maskedOut.push(ch);
      } else {
        rawOut.push(' ');
        maskedOut.push(' ');
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && nxt === '/') {
        inBlockComment = false;
        rawOut.push('  ');
        maskedOut.push('  ');
        i += 2;
      } else if (isEcmaLineTerminator(ch)) {
        rawOut.push(ch);
        maskedOut.push(ch);
        i += 1;
      } else {
        rawOut.push(' ');
        maskedOut.push(' ');
        i += 1;
      }
      continue;
    }

    if (quote !== null) {
      if (ch === '\\' && i + 1 < n) {
        const decoded = tryReadStringEscape(src, i);
        if (decoded) {
          const safeDecoded =
            decoded.char === quote ||
            decoded.char === '\\' ||
            decoded.char === '\n' ||
            decoded.char === '\r' ||
            (quote === '`' && decoded.char === '$')
              ? src.slice(i, decoded.nextPos)
              : decoded.char;
          rawOut.push(safeDecoded);
          maskedOut.push(src.slice(i, decoded.nextPos).replace(/[^\n]/g, ' '));
          i = decoded.nextPos;
          continue;
        }
        rawOut.push(ch, nxt);
        maskedOut.push(' ', nxt === '\n' ? '\n' : ' ');
        i += 2;
        continue;
      }
      if (quote === '`' && ch === '$' && nxt === '{') {
        quote = null;
        braceStack.push('template');
        expectsExpr = true;
        atStatementStart = false;
        prevWasDot = false;
        lastIdent = '';
        lastTokenWasControlCloseParen = false;
        rawOut.push('${');
        maskedOut.push('${');
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
        expectsExpr = false;
        atStatementStart = false;
        prevWasDot = false;
        lastIdent = '';
        lastTokenWasControlCloseParen = false;
        rawOut.push(ch);
        maskedOut.push(ch);
      } else {
        rawOut.push(ch);
        maskedOut.push(ch === '\n' ? '\n' : ' ');
      }
      i += 1;
      continue;
    }

    if (ch === '/' && nxt === '/') {
      inLineComment = true;
      rawOut.push('  ');
      maskedOut.push('  ');
      i += 2;
      continue;
    }
    if (ch === '/' && nxt === '*') {
      inBlockComment = true;
      rawOut.push('  ');
      maskedOut.push('  ');
      i += 2;
      continue;
    }

    if (ch === '/' && expectsExpr) {
      const regexEnd = findRegexLiteralEnd(src, i);
      if (regexEnd !== -1) {
        rawOut.push(src.slice(i, regexEnd));
        const bodyLen = regexEnd - i;
        let closeSlash = regexEnd - 1;
        while (closeSlash > i && /[a-z]/i.test(src[closeSlash])) {
          closeSlash -= 1;
        }
        maskedOut.push('/');
        if (closeSlash > i + 1) {
          maskedOut.push(' '.repeat(closeSlash - i - 1));
        }
        maskedOut.push(src.slice(closeSlash, regexEnd));
        if (bodyLen <= 0) {
          i += 1;
        } else {
          i = regexEnd;
        }
        expectsExpr = false;
        atStatementStart = false;
        prevWasDot = false;
        lastIdent = '';
        lastTokenWasControlCloseParen = false;
        continue;
      }
      expectsExpr = true;
      atStatementStart = false;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (isEcmaWhiteSpace(ch) || isEcmaLineTerminator(ch)) {
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (isIdentStart(ch) || (ch === '\\' && tryReadUnicodeEscape(src, i) !== null)) {
      const parts: string[] = [];
      let escapedHere = false;
      while (i < n) {
        if (src[i] === '\\') {
          const esc = tryReadUnicodeEscape(src, i);
          if (!esc) break;
          if (parts.length === 0 ? !isIdentStart(esc.char) : !isIdentPart(esc.char)) break;
          escapedHere = true;
          parts.push(esc.char);
          i = esc.nextPos;
          continue;
        }
        if (parts.length === 0 ? isIdentStart(src[i]) : isIdentPart(src[i])) {
          parts.push(src[i]);
          i += 1;
          continue;
        }
        break;
      }
      const ident = parts.join('');
      if (escapedHere) {
        hasUnicodeIdentEscape = true;
      }
      rawOut.push(ident);
      maskedOut.push(ident);

      if (prevWasDot) {
        expectsExpr = false;
        atStatementStart = false;
        prevWasDot = false;
        lastIdent = '';
        lastTokenWasControlCloseParen = false;
        continue;
      }

      const inForParen = parenStack.length > 0 && parenStack[parenStack.length - 1] === 'for';
      if (DECL_OR_EXPR_BLOCK_KEYWORDS.has(ident)) {
        pendingBlockKind = atStatementStart ? 'block' : 'expr';
      }
      expectsExpr = REGEX_PREFIX_KEYWORDS.has(ident) || (ident === 'of' && inForParen);
      atStatementStart = ident === 'else' || ident === 'do' || ident === 'try' || ident === 'finally';
      prevWasDot = false;
      lastIdent = ident;
      lastTokenWasControlCloseParen = false;
      continue;
    }

    if (ch >= '0' && ch <= '9') {
      const start = i;
      i += 1;
      while (i < n && /[0-9a-fA-FxXoObBn._]/.test(src[i])) {
        i += 1;
      }
      const num = src.slice(start, i);
      rawOut.push(num);
      maskedOut.push(num);
      expectsExpr = false;
      atStatementStart = false;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      continue;
    }

    if (ch === '?' && nxt === '.') {
      rawOut.push('?.');
      maskedOut.push('?.');
      expectsExpr = false;
      atStatementStart = false;
      prevWasDot = true;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      i += 2;
      continue;
    }

    if (ch === '.') {
      rawOut.push(ch);
      maskedOut.push(ch);
      expectsExpr = false;
      atStatementStart = false;
      prevWasDot = true;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      i += 1;
      continue;
    }

    if (ch === '=' && nxt === '>') {
      rawOut.push('=>');
      maskedOut.push('=>');
      expectsExpr = true;
      atStatementStart = false;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      pendingBlockKind = 'expr';
      i += 2;
      continue;
    }

    if (ch === '(') {
      if (lastIdent === 'for') {
        parenStack.push('for');
      } else if (CONTROL_PAREN_KEYWORDS.has(lastIdent)) {
        parenStack.push('control');
      } else {
        parenStack.push('expr');
      }
      expectsExpr = true;
      atStatementStart = false;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (ch === ')') {
      const kind = parenStack.pop() ?? 'expr';
      const wasControl = kind === 'control' || kind === 'for';
      expectsExpr = wasControl;
      atStatementStart = wasControl;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = wasControl;
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (ch === '{') {
      let kind: 'expr' | 'block';
      if (pendingBlockKind !== null) {
        kind = pendingBlockKind;
        pendingBlockKind = null;
      } else if (
        atStatementStart ||
        lastTokenWasControlCloseParen ||
        STATEMENT_BLOCK_KEYWORDS.has(lastIdent)
      ) {
        kind = 'block';
      } else if (expectsExpr) {
        kind = 'expr';
      } else {
        kind = 'block';
      }
      braceStack.push(kind);
      expectsExpr = true;
      atStatementStart = kind === 'block';
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (ch === '}') {
      const popped = braceStack.pop();
      if (popped === 'template') {
        quote = '`';
        expectsExpr = false;
        atStatementStart = false;
      } else if (popped === 'expr') {
        expectsExpr = false;
        atStatementStart = false;
      } else {
        expectsExpr = true;
        atStatementStart = true;
      }
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      pendingBlockKind = null;
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if ((ch === '+' && nxt === '+') || (ch === '-' && nxt === '-')) {
      rawOut.push(ch, nxt);
      maskedOut.push(ch, nxt);
      atStatementStart = false;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      i += 2;
      continue;
    }

    if (ch === ']') {
      expectsExpr = false;
      atStatementStart = false;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (ch === ';') {
      expectsExpr = true;
      atStatementStart = true;
      prevWasDot = false;
      lastIdent = '';
      lastTokenWasControlCloseParen = false;
      pendingBlockKind = null;
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    expectsExpr = true;
    atStatementStart = false;
    prevWasDot = false;
    lastIdent = '';
    lastTokenWasControlCloseParen = false;
    rawOut.push(ch);
    maskedOut.push(ch);
    i += 1;
  }

  return {
    rawStrings: foldConcatenatedStringLiterals(rawOut.join('')),
    maskedStrings: maskedOut.join(''),
    hasUnicodeIdentEscape,
  };
}
