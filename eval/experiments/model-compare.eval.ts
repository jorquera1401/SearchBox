// Which embedding model? Compares multilingual candidates end to end on the
// tune split. Each model gets its own cutoff grid (scores live on different
// scales), plus rawMRR (ranking quality independent of the cutoff) and WASM
// single-threaded latency.
//
// Embeddings are computed here with each model's own pooling, then injected
// into the harness embedder cache, so evaluateRobust runs unchanged. CLS-pooled
// models get a distinct cache key so their vectors never mix with mean-pooled
// ones.
//
// MODEL_KEYS=e5,granite npx vitest run --config vitest.eval.config.ts \
//   eval/experiments/model-compare.eval.ts --disableConsoleIntercept

import { it } from 'vitest';
import { embeddingText } from '../../src/offscreen/vectorCache';
import { evaluateRobust, formatRobust, loadDataset, type Dataset } from '../harness';
import { BATCH, CANDIDATES, loadPipe, options, prime, type Candidate } from './model-common';

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function latency(c: Candidate, dataset: Dataset) {
    const pipe = await loadPipe(c);
    const queries = ['facturas luz', 'machine learning tutorial', 'recetas', 'pull request', 'noticias de hoy'];
    for (let i = 0; i < 3; i++) await pipe([c.queryPrefix + queries[i]], { pooling: c.pooling, normalize: true });
    const q: number[] = [];
    for (let i = 0; i < 20; i++) {
        const t0 = performance.now();
        await pipe([c.queryPrefix + queries[i % queries.length]], { pooling: c.pooling, normalize: true });
        q.push(performance.now() - t0);
    }
    const tabs = dataset.tabs.map((t) => c.passagePrefix + embeddingText(t.title, t.url));
    const perTab: number[] = [];
    for (let rep = 0; rep < 2; rep++) {
        for (let i = 0; i + BATCH <= tabs.length; i += BATCH) {
            const t0 = performance.now();
            await pipe(tabs.slice(i, i + BATCH), { pooling: c.pooling, normalize: true });
            perTab.push((performance.now() - t0) / BATCH);
        }
    }
    return { queryMs: median(q), tabMs: median(perTab) };
}

// Geometric grids: score scales differ by an order of magnitude across models
// (e5 spreads ~0.05, paraphrase ~0.3), so a linear grid would starve one of them.
const geo = (from: number, to: number, n: number) =>
    Array.from({ length: n }, (_, i) => Number((from * Math.pow(to / from, i / (n - 1))).toPrecision(2)));
const MARGINS = geo(0.004, 0.4, 19);
const SPREADS = [0, ...geo(0.008, 0.6, 19)];

it('model comparison on tune', async () => {
    const dataset = loadDataset();
    const keys = (process.env.MODEL_KEYS ?? CANDIDATES.map((c) => c.key).join(',')).split(',');
    const summary: string[] = [];

    for (const c of CANDIDATES.filter((x) => keys.includes(x.key))) {
        const t0 = performance.now();
        const dim = await prime(c, dataset);
        console.log(`\n### ${c.key} (${c.id}, ${c.pooling}) dim=${dim} primed in ${((performance.now() - t0) / 1000).toFixed(1)}s`);

        let best = { score: -1, margin: 0, minSpread: 0 };
        const grid: string[] = [];
        for (const margin of MARGINS) {
            const row: string[] = [];
            for (const minSpread of SPREADS) {
                const r = await evaluateRobust(dataset, options(c, margin, minSpread), 'tune');
                row.push((r.score * 100).toFixed(1).padStart(5));
                if (r.score > best.score) best = { score: r.score, margin, minSpread };
            }
            grid.push(`m=${String(margin).padEnd(6)} ${row.join(' ')}`);
        }
        console.log(`grid (rows margin, cols minSpread ${SPREADS.join(' ')})\n${grid.join('\n')}`);

        const r = await evaluateRobust(dataset, options(c, best.margin, best.minSpread), 'tune');
        console.log(formatRobust(`${c.key} best m=${best.margin} s=${best.minSpread} / tune`, r));

        // Score scale: where do the top, median and expected tabs sit?
        const tops: number[] = [];
        const meds: number[] = [];
        for (const res of r.full.results) {
            if (!res.ranked.length) continue;
            tops.push(res.ranked[0].score);
            meds.push(res.ranked[Math.floor(res.ranked.length / 2)].score);
        }
        console.log(`score scale: median top ${median(tops).toFixed(3)}, median of medians ${median(meds).toFixed(3)}`);

        const lat = await latency(c, dataset);
        console.log(`latency: query ${lat.queryMs.toFixed(1)} ms, per tab (batch ${BATCH}) ${lat.tabMs.toFixed(1)} ms`);

        const sem = r.full.results.filter((x) => ['broad', 'concept', 'crosslingual', 'typo'].includes(x.query.kind));
        const semRaw = sem.reduce((a, x) => a + x.rawReciprocalRank, 0) / sem.length;
        summary.push(
            `${c.key.padEnd(15)} dim ${dim}  rawMRR ${(r.full.overall.rawMrr * 100).toFixed(1)} (semantic kinds ${(semRaw * 100).toFixed(1)})  robust ${(best.score * 100).toFixed(1)} (m=${best.margin}, s=${best.minSpread})  query ${lat.queryMs.toFixed(1)} ms  tab ${lat.tabMs.toFixed(1)} ms`
        );
    }

    console.log('\n==== SUMMARY (tune)\n' + summary.join('\n'));
});
