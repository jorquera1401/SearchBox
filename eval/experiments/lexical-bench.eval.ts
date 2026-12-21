// Where the fuzzy path's time goes, 200 tabs.
import { it } from 'vitest';
import { loadDataset } from '../harness';
import type { TabData } from '../../src/shared/messages';
import { withinOneEdit } from './lexical-final';

const fold = (t: string) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
function fuzzyTokens(tab: TabData): string[] {
    const title = (tab.title || '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
    const host = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(tab.url || '')?.[1] ?? '';
    return fold(`${title} ${host}`).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
it('bench', () => {
    const d = loadDataset();
    const tabs: TabData[] = Array.from({ length: 200 }, (_, i) => {
        const t = d.tabs[i % d.tabs.length];
        return { id: i, windowId: 1, title: `${t.title} ${i}`, url: `${t.url}${i}` };
    });
    const time = (label: string, fn: () => void) => {
        for (let i = 0; i < 100; i++) fn();
        const t0 = performance.now();
        for (let i = 0; i < 500; i++) fn();
        console.log(label, ((performance.now() - t0) / 500).toFixed(3), 'ms');
    };
    time('haystacks', () => tabs.map((t) => fold(`${t.title} ${t.url}`)));
    time('tokens', () => tabs.map(fuzzyTokens));
    const toks = tabs.map(fuzzyTokens);
    time('edit compare', () => toks.map((ts) => ts.some((x) => withinOneEdit('kubernetes', x))));
});
