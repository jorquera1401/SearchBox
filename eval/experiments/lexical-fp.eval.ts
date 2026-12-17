// Lists lexical matches that are not labelled expected/acceptable (tune only),
// i.e. the false-positive patterns of the lexical layer itself.

import { it } from 'vitest';
import { loadDataset } from '../harness';
import { BASELINE_LEX, lexicalSearch, type LexicalOptions } from './lexical-lib';

it('lexical false positives (tune)', () => {
    const dataset = loadDataset();
    const tabs = dataset.tabs.map((t) => ({ id: t.id, windowId: 1, title: t.title, url: t.url }));
    const lex: LexicalOptions = { ...BASELINE_LEX, fuzzyMinLen: 4, fuzzyOnlyIfNoExact: true };
    for (const q of dataset.queries.filter((x) => x.split === 'tune')) {
        const ok = new Set([...q.expected, ...q.acceptable]);
        const wrong = lexicalSearch(tabs, q.q, lex).filter((m) => !ok.has(m.tab.id));
        if (wrong.length === 0) continue;
        console.log(`[${q.kind}] "${q.q}"`);
        for (const m of wrong) console.log(`    ${m.score.toFixed(2)} ${m.literal ? 'lit' : 'FUZ'} ${m.tab.title.slice(0, 50)} | ${m.tab.url.slice(0, 50)}`);
    }
});
