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
  'of',
  'new',
  'else',
  'do',
]);

const CONTROL_PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36 ||
    code >= 0x80
  );
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

/**
 * Single-owner ECMAScript-aware comment and literal stripper for sandbox & ToolForge static gates.
 * Properly distinguishes regex literals (/pattern/flags, including [...] char classes) from division
 * so a quote inside a regex literal (e.g. /'/) can never desynchronize string-masking state.
 */
export function stripJsCommentsForSecurityScan(src: string): {
  rawStrings: string;
  maskedStrings: string;
} {
  const rawOut: string[] = [];
  const maskedOut: string[] = [];
  let i = 0;
  const n = src.length;
  let quote: "'" | '"' | '`' | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  const templateBraceStack: number[] = [];
  const parenAfterControlStack: boolean[] = [];
  let expectsExpr = true;
  let lastIdent = '';

  while (i < n) {
    const ch = src[i];
    const nxt = i + 1 < n ? src[i + 1] : '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        rawOut.push('\n');
        maskedOut.push('\n');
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
      } else if (ch === '\n') {
        rawOut.push('\n');
        maskedOut.push('\n');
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
        rawOut.push(ch, nxt);
        maskedOut.push(' ', nxt === '\n' ? '\n' : ' ');
        i += 2;
        continue;
      }
      if (quote === '`' && ch === '$' && nxt === '{') {
        quote = null;
        templateBraceStack.push(0);
        expectsExpr = true;
        lastIdent = '';
        rawOut.push('${');
        maskedOut.push('${');
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
        expectsExpr = false;
        lastIdent = '';
        rawOut.push(ch);
        maskedOut.push(ch);
      } else {
        rawOut.push(ch);
        maskedOut.push(ch === '\n' ? '\n' : ' ');
      }
      i += 1;
      continue;
    }

    if (templateBraceStack.length > 0) {
      if (ch === '{') {
        templateBraceStack[templateBraceStack.length - 1] += 1;
      } else if (ch === '}') {
        const depth = templateBraceStack[templateBraceStack.length - 1];
        if (depth === 0) {
          templateBraceStack.pop();
          quote = '`';
          rawOut.push('}');
          maskedOut.push('}');
          i += 1;
          continue;
        }
        templateBraceStack[templateBraceStack.length - 1] = depth - 1;
      }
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
      // Scan regex literal until unescaped '/' outside character class '[...]' or line break.
      rawOut.push('/');
      maskedOut.push('/');
      i += 1;
      let inCharClass = false;
      while (i < n) {
        const rch = src[i];
        if (rch === '\n' || rch === '\r') {
          rawOut.push(rch);
          maskedOut.push(rch);
          i += 1;
          break;
        }
        if (rch === '\\' && i + 1 < n) {
          const rnxt = src[i + 1];
          rawOut.push(rch, rnxt);
          maskedOut.push(' ', rnxt === '\n' ? '\n' : ' ');
          i += 2;
          continue;
        }
        if (rch === '[') {
          inCharClass = true;
          rawOut.push(rch);
          maskedOut.push(' ');
          i += 1;
          continue;
        }
        if (rch === ']' && inCharClass) {
          inCharClass = false;
          rawOut.push(rch);
          maskedOut.push(' ');
          i += 1;
          continue;
        }
        if (rch === '/' && !inCharClass) {
          rawOut.push('/');
          maskedOut.push('/');
          i += 1;
          while (i < n && /[a-z]/i.test(src[i])) {
            rawOut.push(src[i]);
            maskedOut.push(src[i]);
            i += 1;
          }
          break;
        }
        rawOut.push(rch);
        maskedOut.push(' ');
        i += 1;
      }
      expectsExpr = false;
      lastIdent = '';
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      lastIdent = '';
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdentPart(src[i])) {
        i += 1;
      }
      const ident = src.slice(start, i);
      rawOut.push(ident);
      maskedOut.push(ident);
      lastIdent = ident;
      expectsExpr = REGEX_PREFIX_KEYWORDS.has(ident);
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
      lastIdent = '';
      continue;
    }

    if (ch === '(') {
      parenAfterControlStack.push(CONTROL_PAREN_KEYWORDS.has(lastIdent));
      expectsExpr = true;
      lastIdent = '';
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if (ch === ')') {
      const wasControl = parenAfterControlStack.pop() ?? false;
      expectsExpr = wasControl;
      lastIdent = '';
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    if ((ch === '+' && nxt === '+') || (ch === '-' && nxt === '-')) {
      rawOut.push(ch, nxt);
      maskedOut.push(ch, nxt);
      lastIdent = '';
      i += 2;
      continue;
    }

    if (ch === ']' || ch === '}') {
      expectsExpr = ch === '}';
      lastIdent = '';
      rawOut.push(ch);
      maskedOut.push(ch);
      i += 1;
      continue;
    }

    expectsExpr = true;
    lastIdent = '';
    rawOut.push(ch);
    maskedOut.push(ch);
    i += 1;
  }

  return {
    rawStrings: rawOut.join(''),
    maskedStrings: maskedOut.join(''),
  };
}
