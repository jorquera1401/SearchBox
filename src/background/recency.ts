// Most-recently-used ordering for the palette, so an empty query lists tabs the
// way Alt+Tab does and Enter jumps straight back to the previous tab.
//
// Pure on purpose: no chrome APIs, so it can be unit tested.

export interface RecencyInfo {
    id?: number;
    /**
     * Set by Chrome since 121, though missing from @types/chrome 0.0.260.
     * Milliseconds since epoch of the last time the tab became active.
     */
    lastAccessed?: number;
}

/**
 * Most recent first, with the active tab moved to the end: it is the one tab
 * the user cannot mean, being already on it. Tabs without `lastAccessed` sort
 * as oldest, and the sort is stable, so they keep Chrome's own order.
 */
export function orderByRecency<T extends RecencyInfo>(tabs: T[], activeTabId?: number): T[] {
    return [...tabs].sort((a, b) => {
        if (a.id === activeTabId) return 1;
        if (b.id === activeTabId) return -1;
        return (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
    });
}
