/**
 * Token estimation and tool payload compaction for LLM context safety.
 * Keeps UI result cards 100% intact while ensuring model-visible tool outputs
 * never blow up 8k/32k context windows during multi-step tool calling.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */

const CJK_RE = /[\u3000-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/g;

/**
 * Fast deterministic token estimator for mixed CJK/English text and JSON.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjkMatches = text.match(CJK_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = Math.max(0, text.length - cjkCount);
  return Math.max(1, Math.ceil(cjkCount * 0.78 + nonCjkCount / 3.8));
}

export function estimateJsonTokens(value: unknown): number {
  try {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    if (!serialized) return 0;
    return Math.ceil(estimateTokens(serialized) * 1.1);
  } catch {
    return 0;
  }
}

export type CompactToolOutputResult = {
  payload: unknown;
  originalBytes: number;
  compactedBytes: number;
  truncated: boolean;
};

const DEFAULT_MAX_MODEL_CHARS = 7_200;

function trimArrayDeep(
  value: unknown,
  maxArrayItems: number,
  maxStringChars: number,
  depth = 0,
): { value: unknown; truncated: boolean } {
  if (value === null || value === undefined) return { value, truncated: false };
  if (typeof value === 'string') {
    if (value.length > maxStringChars) {
      return {
        value: `${value.slice(0, maxStringChars)}…`,
        truncated: true,
      };
    }
    return { value, truncated: false };
  }
  if (typeof value !== 'object') {
    return { value, truncated: false };
  }
  if (depth >= 6) {
    return { value: '[nested]', truncated: true };
  }

  if (Array.isArray(value)) {
    let anyTruncated = value.length > maxArrayItems;
    const sliced = value.slice(0, maxArrayItems).map(item => {
      const res = trimArrayDeep(item, Math.max(4, Math.floor(maxArrayItems * 0.75)), maxStringChars, depth + 1);
      if (res.truncated) anyTruncated = true;
      return res.value;
    });
    return { value: sliced, truncated: anyTruncated };
  }

  let anyTruncated = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    const res = trimArrayDeep(v, maxArrayItems, maxStringChars, depth + 1);
    if (res.truncated) anyTruncated = true;
    out[k] = res.value;
  }
  return { value: out, truncated: anyTruncated };
}

/**
 * Compacts an arbitrary tool response so its JSON representation stays within
 * `maxChars` for the LLM context window. Does NOT mutate the original value.
 */
export function compactToolResultForModel(
  value: unknown,
  maxChars = DEFAULT_MAX_MODEL_CHARS,
): CompactToolOutputResult {
  const rawJson = JSON.stringify(value) ?? '';
  const originalBytes = rawJson.length;
  if (originalBytes <= maxChars) {
    return {
      payload: value,
      originalBytes,
      compactedBytes: originalBytes,
      truncated: false,
    };
  }

  const passes: readonly { maxItems: number; maxStr: number }[] = [
    { maxItems: 12, maxStr: 320 },
    { maxItems: 8, maxStr: 200 },
    { maxItems: 5, maxStr: 140 },
    { maxItems: 3, maxStr: 90 },
  ];

  let candidate: unknown = value;
  let compactedJson = rawJson;
  for (const pass of passes) {
    const trimmed = trimArrayDeep(value, pass.maxItems, pass.maxStr);
    candidate =
      trimmed.value && typeof trimmed.value === 'object' && !Array.isArray(trimmed.value)
        ? {
            ...(trimmed.value as Record<string, unknown>),
            _truncated: {
              compacted: true,
              originalChars: originalBytes,
              hint: 'Output compacted to protect context budget; narrow with filters/limit if needed.',
            },
          }
        : trimmed.value;
    compactedJson = JSON.stringify(candidate) ?? '';
    if (compactedJson.length <= maxChars) {
      return {
        payload: candidate,
        originalBytes,
        compactedBytes: compactedJson.length,
        truncated: true,
      };
    }
  }

  // Final hard-cap fallback to guarantee bounded token consumption.
  const fallback = {
    ok: true,
    _truncated: {
      compacted: true,
      originalChars: originalBytes,
      preview: compactedJson.slice(0, Math.max(256, maxChars - 240)),
    },
  };
  const fallbackJson = JSON.stringify(fallback);
  return {
    payload: fallback,
    originalBytes,
    compactedBytes: fallbackJson.length,
    truncated: true,
  };
}
