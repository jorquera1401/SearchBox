// Pure result-list logic. No DOM, no chrome APIs — this is the part worth
// testing, and it used to be buried inside a 376-line closure.

import type { RankedTab, TabData } from '../shared/messages';

/** Lowercases and strips accents, so "facturacion" finds "Facturación". */
function fold(text: string): string {
    return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

// One edit on a 4-letter word lands on another real word too often ("card" →
// "cart", "user" → "use"), so lone words need 5 letters. In a multi-word
// query the other words anchor the match, which makes 4 safe ("stak overflow").
const FUZZY_MIN_LENGTH = 5;
const FUZZY_MIN_LENGTH_MULTIWORD = 4;

/**
 * Optimal-string-alignment distance <= 1: a single insertion, deletion,
 * substitution or swap of adjacent letters. Linear time, no matrix.
 */
export function withinOneEdit(a: string, b: string): boolean {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;

    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;

    if (a.length === b.length) {
        if (a.slice(i + 1) === b.slice(i + 1)) return true; // substitution
        return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // swap
    }
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * Words a typo may be compared against: the title's and the hostname's. Not
 * the URL path or query: their IDs and slugs are where one-edit coincidences
 * live ("match" → "/watch").
 */
function fuzzyTokens(foldedTitle: string, foldedUrl: string): string[] {
    const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/.exec(foldedUrl)?.[1] ?? '';
    return `${foldedTitle} ${host}`.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Every word of the query must appear in the title or URL, in any order, so
 * "react docs" finds "Docs – React". Case- and accent-insensitive.
 *
 * A word that no open tab contains at all is given one typo of slack against
 * the words of each title and hostname, so "githbu" finds GitHub and
 * "whastapp" WhatsApp. Words that do appear somewhere stay strict: a literal
 * hit is better evidence than any near miss. Still a superset of the plain
 * substring match: nothing it found is lost.
 */
export function keywordFilter(tabs: TabData[], query: string): TabData[] {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return [...tabs];

    const titles = tabs.map((tab) => fold(tab.title || ''));
    const urls = tabs.map((tab) => fold(tab.url || ''));
    // Joined by a space, which no word contains, so a match cannot straddle
    // title and URL.
    const haystacks = titles.map((title, i) => `${title} ${urls[i]}`);

    const minFuzzy = words.length > 1 ? FUZZY_MIN_LENGTH_MULTIWORD : FUZZY_MIN_LENGTH;
    const fuzzy = words.map((word) => word.length >= minFuzzy && !haystacks.some((h) => h.includes(word)));
    const tokens: (string[] | undefined)[] = [];

    return tabs.filter((_, i) =>
        words.every((word, w) => {
            if (haystacks[i].includes(word)) return true;
            if (!fuzzy[w]) return false;
            tokens[i] ??= fuzzyTokens(titles[i], urls[i]);
            return tokens[i]!.some((token) => withinOneEdit(word, token));
        })
    );
}

/**
 * Builds the final list from the keyword matches and the model's ranking.
 *
 * When anything matches by keyword, the keyword matches are the result and the
 * model only orders them. Measured, the tabs the model adds on top of a
 * keyword hit are nearly always noise: hub pages like a LinkedIn feed score
 * high for any query, and half-typed or misspelt words score flat. Only when
 * nothing matches by keyword does the model decide inclusion, through its
 * cutoff. Tabs with no vector yet are absent from `ranked` and go last.
 */
export function mergeRanking(
    tabs: TabData[],
    keywordResults: TabData[],
    ranked: RankedTab[],
    cutoff: number
): TabData[] {
    const merged: TabData[] = [];
    const included = new Set<number>();

    if (keywordResults.length > 0) {
        const keywordById = new Map(keywordResults.map((tab) => [tab.id, tab]));
        for (const { id } of ranked) {
            const tab = keywordById.get(id);
            if (!tab || included.has(id)) continue;
            merged.push(tab);
            included.add(id);
        }
        for (const tab of keywordResults) {
            if (included.has(tab.id)) continue;
            merged.push(tab);
            included.add(tab.id);
        }
        return merged;
    }

    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    for (const { id, score } of ranked) {
        if (score < cutoff) continue;
        const tab = byId.get(id);
        if (!tab || included.has(id)) continue;
        merged.push(tab);
        included.add(id);
    }
    return merged;
}

/**
 * Formats scores for the console. Deep enough to show where an expected tab
 * landed, which is what separates "cutoff too high" from "ranking is wrong".
 */
export function formatScores(tabs: TabData[], ranked: RankedTab[], cutoff: number, limit = 30): string[] {
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));

    return ranked.slice(0, limit).map((entry, index) => {
        const title = byId.get(entry.id)?.title || '?';
        const mark = entry.score >= cutoff ? '✓' : ' ';
        return `${mark} #${index + 1} ${entry.score.toFixed(3)}  ${title.slice(0, 60)}`;
    });
}
