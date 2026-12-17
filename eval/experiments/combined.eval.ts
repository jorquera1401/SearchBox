// Joint evaluation of the four agents' levers: tab text, score normalisation,
// cutoff, lexical layer, and a minimum tab count for the semantic pass.
//
//   MODEL=<hf id> QP='query: ' PP='passage: ' HOLDOUT=1 npx vitest run --config vitest.eval.config.ts eval/experiments/combined.eval.ts --disableConsoleIntercept

import { it } from 'vitest';
import type { RankedTab, TabData } from '../../src/shared/messages';
import * as shippedSearch from '../../src/content/search';
import { computeCutoff } from '../../src/offscreen/relevance';
import { embeddingText as shippedText } from '../../src/offscreen/vectorCache';
import {
    aggregate,
    formatFailures,
    getEmbedder,
    int8RoundTrip,
    loadDataset,
    ROBUST_SEEDS,
    ROBUST_SIZES,
    sampleTabs,
    scoreQuery,
    type Dataset,
    type Metrics,
    type Report,
} from '../harness';
import { PROBES } from './cutoff-lib';
import { centredScores, zCutoffFn } from './cutoff-final-fns';
import { embeddingText as newText } from './combined-text';
import * as lexical from './lexical-final';

const MODEL_ID = process.env.MODEL ?? 'Xenova/multilingual-e5-small';
const QP = process.env.QP ?? 'query: ';
const PP = process.env.PP ?? 'passage: ';
const MAX_RESULTS = 10;
const MIN_SEMANTIC_QUERY = 3;

type TextName = 'shipped' | 'new';
type Lexical = 'shipped' | 'fuzzy' | 'fuzzy+gate' | 'fuzzy+append';
type Cutoff = { kind: 'spread'; margin: number; minSpread: number } | { kind: 'z'; minZ: number; keepZ: number };

interface Config {
    text: TextName;
    centred: boolean;
    cutoff: Cutoff;
    lexical: Lexical;
    /** Below this many open tabs the semantic pass is skipped. */
    minTabs: number;
}

interface Vectors {
    tabs: Map<number, Float32Array>;
    queries: Map<string, Float32Array>;
    meanQuery: Float32Array;
}

const TEXTS = { shipped: shippedText, new: newText } as const;

async function vectorsFor(dataset: Dataset, text: TextName): Promise<Vectors> {
    const embedder = getEmbedder(MODEL_ID);
    const fn = TEXTS[text];
    const tabVecs = (await embedder.embed(dataset.tabs.map((t) => PP + fn(t.title, t.url)))).map(int8RoundTrip);
    const semantic = dataset.queries.filter((q) => q.q.trim().length >= MIN_SEMANTIC_QUERY);
    const queryVecs = await embedder.embed(semantic.map((q) => QP + q.q.trim()));
    const probes = await embedder.embed(PROBES.map((p) => QP + p));
    const meanQuery = new Float32Array(probes[0].length);
    for (const p of probes) for (let j = 0; j < meanQuery.length; j++) meanQuery[j] += p[j] / probes.length;
    return {
        tabs: new Map(dataset.tabs.map((t, i) => [t.id, tabVecs[i]])),
        queries: new Map(semantic.map((q, i) => [q.id, queryVecs[i]])),
        meanQuery,
    };
}

/** Keyword matches first in model order, then semantic-only tabs above the cutoff. */
function appendMerge(tabs: TabData[], keyword: TabData[], ranked: RankedTab[], cutoff: number): TabData[] {
    const byId = new Map(tabs.map((t) => [t.id, t]));
    const keywordIds = new Set(keyword.map((t) => t.id));
    const out: TabData[] = [];
    const seen = new Set<number>();
    for (const { id } of ranked) if (keywordIds.has(id) && !seen.has(id)) (out.push(byId.get(id)!), seen.add(id));
    for (const t of keyword) if (!seen.has(t.id)) (out.push(t), seen.add(t.id));
    for (const { id, score } of ranked) {
        if (score < cutoff || seen.has(id)) continue;
        const tab = byId.get(id);
        if (tab) (out.push(tab), seen.add(id));
    }
    return out;
}

function run(dataset: Dataset, vectors: Vectors, config: Config, split: 'tune' | 'holdout'): Report {
    const tabs: TabData[] = dataset.tabs.map((t) => ({ id: t.id, windowId: 1, title: t.title, url: t.url }));
    const tabVecs = tabs.map((t) => vectors.tabs.get(t.id)!);
    const filter = config.lexical === 'shipped' ? shippedSearch.keywordFilter : lexical.keywordFilter;
    const merge =
        config.lexical === 'fuzzy+gate'
            ? lexical.mergeRanking
            : config.lexical === 'fuzzy+append'
              ? appendMerge
              : shippedSearch.mergeRanking;

    const results = dataset.queries
        .filter((q) => q.split === split)
        .map((query) => {
            const text = query.q.trim();
            const keyword = filter(tabs, text);
            const q = vectors.queries.get(query.id);
            if (!q || tabs.length < config.minTabs) {
                return scoreQuery(query, keyword.slice(0, MAX_RESULTS).map((t) => t.id), [], Infinity);
            }
            const scores = config.centred
                ? centredScores(q, tabVecs, vectors.meanQuery)
                : tabVecs.map((v) => {
                      let s = 0;
                      for (let j = 0; j < v.length; j++) s += v[j] * q[j];
                      return s;
                  });
            const ranked = tabs.map((t, i) => ({ id: t.id, score: scores[i] })).sort((a, b) => b.score - a.score);
            const cutoff =
                config.cutoff.kind === 'z'
                    ? zCutoffFn(ranked, config.cutoff)
                    : computeCutoff(ranked, config.cutoff);
            const shown = merge(tabs, keyword, ranked, cutoff).slice(0, MAX_RESULTS).map((t) => t.id);
            return scoreQuery(query, shown, ranked, cutoff);
        });

    const byKind: Record<string, Metrics> = {};
    for (const kind of [...new Set(results.map((r) => r.query.kind))].sort()) {
        byKind[kind] = aggregate(results.filter((r) => r.query.kind === kind));
    }
    return { overall: aggregate(results), byKind, results };
}

const SIZES = [8, ...ROBUST_SIZES];

/** Robust score as in harness.evaluateRobust (full + 12/25/50), with 8 tabs reported alongside. */
function robust(dataset: Dataset, vectors: Vectors, config: Config, split: 'tune' | 'holdout') {
    const full = run(dataset, vectors, config, split);
    const bySize: Record<number, number> = {};
    for (const size of SIZES) {
        let f1 = 0;
        for (const seed of ROBUST_SEEDS) f1 += run(sampleTabs(dataset, size, seed), vectors, config, split).overall.f1;
        bySize[size] = f1 / ROBUST_SEEDS.length;
    }
    const score = (full.overall.f1 + ROBUST_SIZES.reduce((a, s) => a + bySize[s], 0)) / (1 + ROBUST_SIZES.length);
    return { score, full, bySize };
}

const pct = (x: number) => (x * 100).toFixed(1).padStart(5);
const KINDS = ['broad', 'concept', 'crosslingual', 'entity', 'literal', 'nomatch', 'partial', 'typo'];

function describe(c: Config): string {
    const cut = c.cutoff.kind === 'z' ? `z${c.cutoff.minZ}/${c.cutoff.keepZ}` : `sp${c.cutoff.minSpread}/${c.cutoff.margin}`;
    return `${c.text.padEnd(7)} ${c.centred ? 'cent' : 'raw '} ${cut.padEnd(12)} ${c.lexical.padEnd(12)} min${c.minTabs}`;
}

function line(c: Config, r: ReturnType<typeof robust>): string {
    const kinds = KINDS.map((k) => pct(r.full.byKind[k]?.f1 ?? 0)).join(' ');
    return `${describe(c).padEnd(48)} ${pct(r.score)} | 8:${pct(r.bySize[8])} 12:${pct(r.bySize[12])} 25:${pct(r.bySize[25])} 50:${pct(r.bySize[50])} full:${pct(r.full.overall.f1)} | MRR ${pct(r.full.overall.mrr)} | ${kinds}`;
}

it('combined levers', async () => {
    const dataset = loadDataset();
    const vectors = { shipped: await vectorsFor(dataset, 'shipped'), new: await vectorsFor(dataset, 'new') };
    const split = process.env.HOLDOUT ? 'holdout' : 'tune';

    console.log(`model ${MODEL_ID}  split ${split}`);
    console.log(`${'config'.padEnd(48)} robust | by tab count                         | MRR      | ${KINDS.map((k) => k.slice(0, 5).padStart(5)).join(' ')}`);

    const configs: Config[] = [];
    const shippedCut: Cutoff = { kind: 'spread', margin: 0.015, minSpread: 0.018 };
    configs.push({ text: 'shipped', centred: false, cutoff: shippedCut, lexical: 'shipped', minTabs: 0 });
    configs.push({ text: 'shipped', centred: false, cutoff: { kind: 'z', minZ: 99, keepZ: 99 }, lexical: 'shipped', minTabs: 0 });
    configs.push({ text: 'shipped', centred: false, cutoff: { kind: 'z', minZ: 99, keepZ: 99 }, lexical: 'fuzzy', minTabs: 0 });

    const zs = process.env.ZS ? process.env.ZS.split(',').map(Number) : [2.25, 2.5, 2.75, 3, 3.25];
    for (const text of ['shipped', 'new'] as const) {
        for (const centred of [false, true]) {
            for (const minZ of zs) {
                for (const lex of ['shipped', 'fuzzy', 'fuzzy+gate', 'fuzzy+append'] as const) {
                    for (const minTabs of [0, 12]) {
                        configs.push({ text, centred, cutoff: { kind: 'z', minZ, keepZ: minZ }, lexical: lex, minTabs });
                    }
                }
            }
        }
    }

    const scored = configs.map((c) => ({ c, r: robust(dataset, vectors[c.text], c, split) }));
    for (const { c, r } of scored.slice(0, 3)) console.log(line(c, r));
    console.log('--- top 25 by robust score');
    for (const { c, r } of [...scored.slice(3)].sort((a, b) => b.r.score - a.r.score).slice(0, 25)) console.log(line(c, r));

    if (process.env.FAILURES) {
        const best = [...scored.slice(3)].sort((a, b) => b.r.score - a.r.score)[0];
        console.log('\nWorst queries of the best config:\n' + formatFailures(best.r.full, dataset, 20));
    }
});
