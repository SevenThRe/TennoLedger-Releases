import { useCallback, useEffect, useRef, useState } from 'react';

export function useCopyFeedback(resetMs = 1500) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clear = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clear, [clear]);

  const reset = useCallback(() => {
    clear();
    setCopiedKey(null);
  }, [clear]);

  const markCopied = useCallback(
    (key = 'default') => {
      clear();
      setCopiedKey(key);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopiedKey((current) => (current === key ? null : current));
      }, resetMs);
    },
    [clear, resetMs],
  );

  const copyText = useCallback(
    async (text: string, key = 'default'): Promise<boolean> => {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        return false;
      }
      try {
        await navigator.clipboard.writeText(text);
        markCopied(key);
        return true;
      } catch {
        return false;
      }
    },
    [markCopied],
  );

  const isCopied = useCallback((key = 'default') => copiedKey === key, [copiedKey]);

  const copyButtonClass = useCallback(
    (key = 'default', baseClass?: string) => {
      const copied = copiedKey === key;
      const prefix = baseClass ? `${baseClass} ` : '';
      return `${prefix}motionCopyBtn${copied ? ' is-copied' : ''}`;
    },
    [copiedKey],
  );

  return {
    copiedKey,
    isCopied,
    markCopied,
    copyText,
    copyButtonClass,
    reset,
  };
}
