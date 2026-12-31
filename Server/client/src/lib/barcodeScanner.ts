import { useEffect, useRef } from 'react';

/**
 * Maps physical KeyboardEvent.code to ASCII character so USB/Bluetooth barcode
 * scanners work reliably even when a Persian keyboard layout is active.
 */
function codeToAsciiChar(code: string, shiftKey: boolean): string | null {
  if (code.startsWith('Digit') && code.length === 6) {
    const d = code[5];
    if (!shiftKey) return d;
    const shifted: Record<string, string> = {
      '1': '!', '2': '@', '3': '#', '4': '$', '5': '%',
      '6': '^', '7': '&', '8': '*', '9': '(', '0': ')',
    };
    return shifted[d] || d;
  }
  if (code.startsWith('Numpad') && code.length === 7 && /\d/.test(code[6])) {
    return code[6];
  }
  if (code.startsWith('Key') && code.length === 4) {
    const letter = code[3];
    return shiftKey ? letter.toUpperCase() : letter.toLowerCase();
  }
  switch (code) {
    case 'Minus':
    case 'NumpadSubtract':
      return shiftKey ? '_' : '-';
    case 'Equal':
      return shiftKey ? '+' : '=';
    case 'Period':
    case 'NumpadDecimal':
      return shiftKey ? '>' : '.';
    case 'Slash':
    case 'NumpadDivide':
      return shiftKey ? '?' : '/';
    case 'Space':
      return ' ';
    default:
      return null;
  }
}

interface Options {
  enabled?: boolean;
  maxGapMs?: number;
  minLength?: number;
  onScan: (code: string) => void;
}

/**
 * Global hook that detects fast keyboard-wedge barcode scans ending in Enter.
 * Ignores normal human typing inside inputs/textareas.
 */
export function useGlobalBarcodeScanner({
  enabled = true,
  maxGapMs = 70,
  minLength = 4,
  onScan,
}: Options): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    let buffer = '';
    let lastTime = 0;
    let fastCount = 0;
    let resetTimer: number | null = null;

    const reset = () => {
      buffer = '';
      lastTime = 0;
      fastCount = 0;
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
    };

    const isTextInput = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || el.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const now = performance.now();
      const gap = lastTime > 0 ? now - lastTime : Infinity;
      const insideInput = isTextInput(e.target);
      const allowsGlobalScan =
        insideInput && (e.target as HTMLElement).dataset.allowGlobalScan === 'true';

      if (insideInput && !allowsGlobalScan) {
        reset();
        return;
      }

      // Only intercept Enter when we've detected a genuine fast scanner burst
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        const isScannerBurst =
          buffer.length >= minLength && fastCount >= Math.max(2, buffer.length - 2);
        if (isScannerBurst && (!insideInput || gap <= maxGapMs)) {
          e.preventDefault();
          e.stopPropagation();
          const scanned = buffer.trim();
          reset();
          if (scanned) onScanRef.current(scanned);
        } else {
          reset();
        }
        return;
      }

      const ch = codeToAsciiChar(e.code, e.shiftKey);
      if (!ch) {
        if (gap > maxGapMs) reset();
        return;
      }

      if (lastTime === 0 || gap <= maxGapMs) {
        if (lastTime !== 0 && gap <= maxGapMs) {
          fastCount++;
        }
        buffer += ch;
        lastTime = now;
        if (resetTimer !== null) window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(reset, maxGapMs * 3);
      } else {
        // Start fresh burst
        buffer = ch;
        fastCount = 0;
        lastTime = now;
        if (resetTimer !== null) window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(reset, maxGapMs * 3);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      reset();
    };
  }, [enabled, maxGapMs, minLength]);
}
