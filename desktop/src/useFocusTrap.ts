import { useEffect, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getClientRects().length > 0 && !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

interface FocusTrapEntry {
  containerRef: RefObject<HTMLElement | null>;
}

const focusTrapStack: FocusTrapEntry[] = [];
let documentListenerAttached = false;

function handleDocumentKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  const top = focusTrapStack[focusTrapStack.length - 1];
  if (!top) return;
  const node = top.containerRef.current;
  if (!node || !node.isConnected) return;

  const current = document.activeElement as HTMLElement | null;
  if (current && !node.contains(current)) {
    const activeModal = current.closest<HTMLElement>('[aria-modal="true"]');
    if (activeModal && activeModal !== node && !node.contains(activeModal)) {
      return;
    }
  }

  const focusables = getFocusableElements(node);
  if (focusables.length === 0) {
    event.preventDefault();
    if (node.hasAttribute('tabindex')) node.focus();
    return;
  }

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey) {
    if (!current || current === first || current === node || !node.contains(current)) {
      event.preventDefault();
      last.focus();
    }
  } else if (!current || current === last || !node.contains(current)) {
    event.preventDefault();
    first.focus();
  }
}

function syncDocumentListener(): void {
  if (typeof document === 'undefined') return;
  if (focusTrapStack.length > 0 && !documentListenerAttached) {
    document.addEventListener('keydown', handleDocumentKeyDown);
    documentListenerAttached = true;
  } else if (focusTrapStack.length === 0 && documentListenerAttached) {
    document.removeEventListener('keydown', handleDocumentKeyDown);
    documentListenerAttached = false;
  }
}

export function useFocusTrap(
  active: boolean,
  containerRef: RefObject<HTMLElement | null>,
  options: { autoFocus?: boolean; restoreFocus?: boolean } = {},
): void {
  const { autoFocus = true, restoreFocus = true } = options;

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    const previousFocus =
      restoreFocus && document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (autoFocus && !container.contains(document.activeElement)) {
      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else if (container.hasAttribute('tabindex')) {
        container.focus();
      }
    }

    const entry: FocusTrapEntry = { containerRef };
    focusTrapStack.push(entry);
    syncDocumentListener();

    return () => {
      const index = focusTrapStack.indexOf(entry);
      if (index >= 0) focusTrapStack.splice(index, 1);
      syncDocumentListener();
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    };
  }, [active, containerRef, autoFocus, restoreFocus]);
}
