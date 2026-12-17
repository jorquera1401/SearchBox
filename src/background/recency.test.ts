import { describe, expect, it } from 'vitest';
import { orderByRecency } from './recency';

const TABS = [
    { id: 1, lastAccessed: 100 },
    { id: 2, lastAccessed: 300 },
    { id: 3, lastAccessed: 200 },
    { id: 4, lastAccessed: 400 },
];

describe('orderByRecency', () => {
    it('puts the most recently used tab first', () => {
        expect(orderByRecency(TABS).map((t) => t.id)).toEqual([4, 2, 3, 1]);
    });

    it('moves the active tab to the end, so the previous tab comes first', () => {
        // Tab 4 is the newest because it is the one the palette opened on.
        expect(orderByRecency(TABS, 4).map((t) => t.id)).toEqual([2, 3, 1, 4]);
    });

    it('keeps Chrome order for tabs that report no lastAccessed', () => {
        const tabs = [{ id: 1 }, { id: 2, lastAccessed: 50 }, { id: 3 }];
        expect(orderByRecency(tabs).map((t) => t.id)).toEqual([2, 1, 3]);
    });

    it('does not mutate the input', () => {
        const before = [...TABS];
        orderByRecency(TABS, 4);
        expect(TABS).toEqual(before);
    });
});
