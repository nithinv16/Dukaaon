import React, { createContext, useCallback, useContext, useRef, useState, ReactNode } from 'react';
import { useFocusEffect } from '@react-navigation/native';

interface BottomNavContextType {
    isVisible: boolean;
    /** Hide the nav for `key` (default 'manual'). It stays hidden while any key holds it. */
    hide: (key?: string) => void;
    /** Release `key`. With no key, clears every hold so the nav is shown. */
    show: (key?: string) => void;
    /** Height of everything floating at the bottom (nav, cart bar, tracker), in dp. */
    overlayHeight: number;
    setOverlayHeight: (height: number) => void;
}

const BottomNavContext = createContext<BottomNavContextType | undefined>(undefined);

export function BottomNavProvider({ children }: { children: ReactNode }) {
    // Each screen that hides the nav holds its own key. A single boolean let the
    // previous screen's blur cleanup (show) run after the next screen's focus
    // (hide), so the nav reappeared over the cart's pay bar.
    const [hiddenBy, setHiddenBy] = useState<ReadonlySet<string>>(new Set());
    const [overlayHeight, setOverlayHeightState] = useState(0);
    const setOverlayHeight = useCallback((height: number) => {
        const rounded = Math.round(height);
        setOverlayHeightState((prev) => (prev === rounded ? prev : rounded));
    }, []);

    const hide = useCallback((key: string = 'manual') => {
        setHiddenBy((prev) => {
            if (prev.has(key)) return prev;
            const next = new Set(prev);
            next.add(key);
            return next;
        });
    }, []);

    const show = useCallback((key?: string) => {
        setHiddenBy((prev) => {
            if (prev.size === 0) return prev;
            if (key === undefined) return new Set();
            if (!prev.has(key)) return prev;
            const next = new Set(prev);
            next.delete(key);
            return next;
        });
    }, []);

    return (
        <BottomNavContext.Provider
            value={{ isVisible: hiddenBy.size === 0, hide, show, overlayHeight, setOverlayHeight }}
        >
            {children}
        </BottomNavContext.Provider>
    );
}

export function useBottomNav() {
    const context = useContext(BottomNavContext);
    if (context === undefined) {
        throw new Error('useBottomNav must be used within a BottomNavProvider');
    }
    return context;
}

let holdCounter = 0;

/**
 * Hides the floating bottom nav while the calling screen is focused (and `enabled`).
 * Safe across screen transitions: it only releases its own hold.
 */
export function useHideBottomNavWhileFocused(enabled: boolean = true) {
    const { hide, show } = useBottomNav();
    const keyRef = useRef<string>('');
    if (!keyRef.current) keyRef.current = `screen-${++holdCounter}`;
    useFocusEffect(
        useCallback(() => {
            const key = keyRef.current;
            if (enabled) hide(key);
            else show(key);
            return () => show(key);
        }, [enabled, hide, show])
    );
}
