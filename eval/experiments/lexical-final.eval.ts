// The final drop-in (lexical-final.ts): tune + holdout under the shipped
// cutoff, a stricter proxy cutoff and semantic off, versus the shipped code.
// Plus a timing benchmark of keywordFilter over 200 tabs.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { embeddingText } from '../../src/offscreen/vectorCache';
import { keywordFilter as shippedFilter, mergeRanking as shippedMerge } from '../../src/content/search';
import type { TabData } from '../../src/shared/messages';
import { formatRobust, loadDataset, type PipelineOptions } from '../harness';
import { BASELINE_LEX, HEADER, evaluateRobustWith, line, stepFor, type SearchStep } from './lexical-lib';
import { keywordFilter, mergeRanking } from './lexical-final';

const SHIPPED: SearchStep = { keyword: shippedFilter, merge: (t, k, r, c) => shippedMerge(t, k, r, c) };
const FINAL: SearchStep = { keyword: keywordFilter, merge: (t, k, r, c) => mergeRanking(t, k, r, c) };
// Same pick expressed through the experiment library, to check the drop-in matches it.
const LIB = stepFor({
    lex: { ...BASELINE_LEX, fuzzyOnlyIfNoExact: true, fuzzyMinLen: 5, fuzzyMinLenMultiword: 4, fuzzyHostOnly: true },
    fusion: { strategy: { kind: 'model' }, semanticPenaltyWhenLexical: Infinity, penaltyTrigger: 0, triggerFuzzy: true, fuzzyAlwaysShown: true },
});

it('lexical final', async () => {
    const dataset = loadDataset();
    const base: PipelineOptions = {
        modelId: MODEL.id,
        queryPrefix: MODEL.queryPrefix,
        passagePrefix: MODEL.passagePrefix,
        embedText: (title, url) => embeddingText(title, url),
        cutoff: (ranked) => computeCutoff(ranked, MODEL.relevance),
    };
    const strict: PipelineOptions = { ...base, cutoff: (ranked) => computeCutoff(ranked, { margin: 0.01, minSpread: 0.03 }) };
    const off: PipelineOptions = { ...base, cutoff: () => Infinity };

    const out: string[] = [HEADER];
    const tables: string[] = [];
    for (const split of ['tune', 'holdout'] as const) {
        for (const [cutLabel, opts] of [['cur', base], ['strict', strict], ['off', off]] as const) {
            for (const [name, step] of [['shipped', SHIPPED], ['final', FINAL], ['lib', LIB]] as const) {
                if (name === 'lib' && split === 'holdout') continue;
                const r = await evaluateRobustWith(dataset, opts, step, split);
                out.push(line(`${split} [${cutLabel}] ${name}`, r));
                if (name !== 'lib' && cutLabel !== 'strict') tables.push(formatRobust(`${split} [${cutLabel}] ${name}`, r));
            }
        }
    }
    console.log(tables.join('\n\n'));
    console.log(out.join('\n'));

    // --- timing: 200 tabs, realistic titles/URLs ---
    const tabs: TabData[] = [];
    for (let i = 0; i < 200; i++) {
        const t = dataset.tabs[i % dataset.tabs.length];
        tabs.push({ id: i, windowId: 1, title: `${t.title} ${i}`, url: `${t.url}${i}` });
    }
    const queries = ['g', 'gi', 'git', 'githu', 'githbu', 'stak overflow', 'whastapp', 'kubernetes', 'clases de piano', 'react hooks', 'mercadolirbe', 'xqzvw'];
    for (const [name, fn] of [['shipped', shippedFilter], ['final', keywordFilter]] as const) {
        for (let i = 0; i < 200; i++) for (const q of queries) fn(tabs, q); // warm-up
        const rows: string[] = [];
        for (const q of queries) {
            const n = 300;
            const t0 = performance.now();
            for (let i = 0; i < n; i++) fn(tabs, q);
            rows.push(`${JSON.stringify(q)} ${((performance.now() - t0) / n).toFixed(3)}ms`);
        }
        console.log(`${name} keywordFilter, 200 tabs: ${rows.join(' | ')}`);
    }
});
