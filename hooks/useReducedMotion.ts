/**
 * True when the phone's "Remove animations" / Reduce Motion setting is on.
 * Under it, skip movement (awning unroll, slides, flying items) but keep
 * colour/opacity changes and haptics that confirm an action.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

let cached = false;
let primed = false;

function prime() {
  if (primed) return;
  primed = true;
  AccessibilityInfo.isReduceMotionEnabled()
    .then((value) => {
      cached = value;
    })
    .catch(() => {});
  AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
    cached = value;
  });
}
prime();

/** Synchronous best guess, for code outside components (e.g. animation helpers). */
export function isReducedMotion(): boolean {
  return cached;
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(cached);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        cached = value;
        if (mounted) setReduced(value);
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      cached = value;
      setReduced(value);
    });
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);
  return reduced;
}
