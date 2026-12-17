import { describe, expect, it } from 'vitest';
import type { RankedTab, TabData } from '../shared/messages';
import { formatScores, keywordFilter, mergeRanking, withinOneEdit } from './search';

function tab(id: number, title: string, url = `https://site${id}.com`): TabData {
    return { id, windowId: 1, title, url };
}

const TABS: TabData[] = [
    tab(1, 'Invoice #4021 — Stripe', 'https://dashboard.stripe.com/invoices/4021'),
    tab(2, 'Facturación mensual', 'https://notion.so/facturacion'),
    tab(3, 'React Hooks reference', 'https://react.dev/reference'),
    tab(4, 'Vacation photos', 'https://photos.google.com/albums'),
];

describe('keywordFilter', () => {
    it('matches title and URL case-insensitively', () => {
        expect(keywordFilter(TABS, 'INVOICE').map((t) => t.id)).toEqual([1]);
        expect(keywordFilter(TABS, 'notion.so').map((t) => t.id)).toEqual([2]);
    });

    it('matches every word in any order', () => {
        expect(keywordFilter(TABS, 'reference react').map((t) => t.id)).toEqual([3]);
        expect(keywordFilter(TABS, 'react invoice')).toEqual([]);
    });

    it('ignores accents on either side', () => {
        const tabs = [tab(9, 'Facturación mensual', 'https://example.com/x')];
        expect(keywordFilter(tabs, 'facturacion')).toHaveLength(1);
        expect(keywordFilter([tab(8, 'Billing', 'https://ex.com/cafe')], 'café')).toHaveLength(1);
    });

    it('returns every tab for an empty query', () => {
        expect(keywordFilter(TABS, '   ')).toHaveLength(TABS.length);
    });

    it('does not mutate the input', () => {
        const before = [...TABS];
        keywordFilter(TABS, 'invoice');
        expect(TABS).toEqual(before);
    });

    describe('typo tolerance', () => {
        const ids = (tabs: TabData[], query: string) => keywordFilter(tabs, query).map((t) => t.id);

        it('forgives one edit in words of five letters or more', () => {
            expect(ids([tab(1, 'GitHub - x', 'https://github.com/x')], 'githbu')).toEqual([1]); // swap
            expect(ids([tab(1, 'Netflix', 'https://netflix.com/browse')], 'netflx')).toEqual([1]); // deletion
            expect(ids([tab(1, 'Facturación 2026', 'https://docs.google.com/x')], 'facturasion')).toEqual([1]); // substitution
        });

        it('allows four-letter words when other words anchor the query', () => {
            const so = tab(1, 'How to debounce - Stack Overflow', 'https://stackoverflow.com/q/1');
            expect(ids([so], 'stak overflow')).toEqual([1]);
        });

        it('keeps short lone words strict', () => {
            expect(ids([tab(1, 'Your cart', 'https://shop.com/x')], 'card')).toEqual([]);
        });

        it('never fuzzes a word that some tab contains literally', () => {
            const tabs = [tab(1, 'Score board', 'https://a.com/x'), tab(2, 'Web Store', 'https://b.com/x')];
            expect(ids(tabs, 'score')).toEqual([1]);
        });

        it('compares against title and hostname words, not the URL path', () => {
            expect(ids([tab(1, 'Video', 'https://youtube.com/watch?v=1')], 'match')).toEqual([]);
            expect(ids([tab(1, 'Roadmap', 'https://www.notion.so/x')], 'notoin')).toEqual([1]);
        });
    });
});

describe('withinOneEdit', () => {
    it('accepts one insertion, deletion, substitution or adjacent swap', () => {
        expect(withinOneEdit('ab', 'ba')).toBe(true);
        expect(withinOneEdit('abc', 'abcd')).toBe(true);
        expect(withinOneEdit('abcd', 'abc')).toBe(true);
        expect(withinOneEdit('abc', 'abd')).toBe(true);
    });

    it('rejects anything further', () => {
        expect(withinOneEdit('recta', 'react')).toBe(false);
        expect(withinOneEdit('abc', 'xyz')).toBe(false);
    });
});

describe('mergeRanking', () => {
    const ranked: RankedTab[] = [
        { id: 3, score: 0.91 },
        { id: 2, score: 0.84 },
        { id: 4, score: 0.62 },
        { id: 1, score: 0.41 },
    ];

    it('when anything matches by keyword, shows only those, in model order', () => {
        // Tabs 3 and 2 outscore the literal match but are dropped: semantic
        // additions next to a keyword hit measured as almost always noise.
        const keyword = keywordFilter(TABS, 'stripe');
        expect(mergeRanking(TABS, keyword, ranked, 0.8).map((t) => t.id)).toEqual([1]);

        const two = [TABS[0], TABS[1]];
        expect(mergeRanking(TABS, two, ranked, 0.8).map((t) => t.id)).toEqual([2, 1]);
    });

    it('keeps a keyword match the model could not score, last', () => {
        // Tab 2 has no vector yet, so it never appears in `ranked`.
        const withoutTab2 = ranked.filter((r) => r.id !== 2);
        expect(mergeRanking(TABS, [TABS[1], TABS[0]], withoutTab2, 0.8).map((t) => t.id)).toEqual([1, 2]);
    });

    it('with no keyword match, shows what the model ranks above the cutoff', () => {
        expect(mergeRanking(TABS, [], ranked, 0.8).map((t) => t.id)).toEqual([3, 2]);
    });

    it('never emits duplicates', () => {
        const keyword = keywordFilter(TABS, 'a');
        const ids = mergeRanking(TABS, keyword, [...ranked, ...ranked], 0.5).map((t) => t.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('ignores ranked ids that no longer correspond to an open tab', () => {
        const stale: RankedTab[] = [{ id: 999, score: 0.99 }, { id: 3, score: 0.9 }];
        expect(mergeRanking(TABS, [], stale, 0.8).map((t) => t.id)).toEqual([3]);
    });
});

describe('formatScores', () => {
    it('marks only entries at or above the cutoff', () => {
        const lines = formatScores(TABS, [{ id: 3, score: 0.9 }, { id: 1, score: 0.4 }], 0.8);
        expect(lines[0].startsWith('✓')).toBe(true);
        expect(lines[1].startsWith('✓')).toBe(false);
    });

    it('honours the limit', () => {
        const many = TABS.map((t, i) => ({ id: t.id, score: 1 - i * 0.1 }));
        expect(formatScores(TABS, many, 0.5, 2)).toHaveLength(2);
    });
});
