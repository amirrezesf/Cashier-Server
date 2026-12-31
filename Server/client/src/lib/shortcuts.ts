import { useEffect, useRef } from 'react';

export interface ShortcutBinding {
  key: string;
  ctrlOrMeta?: boolean;
  alt?: boolean;
  shift?: boolean;
  allowInInput?: boolean;
  handler: (e: KeyboardEvent) => void;
}

export function useKeyboardShortcuts(bindings: ShortcutBinding[]): void {
  const ref = useRef(bindings);
  ref.current = bindings;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      for (const b of ref.current) {
        if (inInput && !b.allowInInput) continue;
        const modMatch = b.ctrlOrMeta ? e.ctrlKey || e.metaKey : !e.ctrlKey && !e.metaKey;
        const altMatch = b.alt ? e.altKey : !e.altKey;
        const shiftMatch = b.shift ? e.shiftKey : !e.shiftKey;
        if (modMatch && altMatch && shiftMatch && e.code.toLowerCase() === b.key.toLowerCase()) {
          e.preventDefault();
          b.handler(e);
          return;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
