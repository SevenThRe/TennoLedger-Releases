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

  return {
    copiedKey,
    isCopied: (key = 'default') => copiedKey === key,
    markCopied,
  };
}
