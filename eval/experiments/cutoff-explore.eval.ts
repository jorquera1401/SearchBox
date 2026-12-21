// Exploration: which score normalisation ranks best, and which cutoff shape
// separates best on top of it. Selects on the tune split only.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { loadDataset } from '../harness';
import {
    dot,
    idsOf,
    loadData,
    memo,
    NO_MATCH,
    probeStats,
    rawScores,
    robustWith,
    sortRanked,
    type Ctx,
    type Data,
    type Method,
} from './cutoff-lib';
import type { RankedTab } from '../../src/shared/messages';

type Norm = (ctx: Ctx) => number[];
type Cut = (ranked: RankedTab[]) => number;

const pct = (x: number) => (x * 100).toFixed(1);

function stats(ranked: RankedTab[]) {
    const s = ranked.map((r) => r.score);
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    const std = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / s.length) || 1e-9;
    const median = s[Math.floor(s.length / 2)];
    return { best: s[0], mean, std, median };
}

function norms(data: Data): Record<string, Norm> {
    const out: Record<string, Norm> = { raw: rawScores };
    for (const k of [3, 5, 10, 20, 1000]) {
        const { topk } = probeStats(data, k);
        out[`csls${k}`] = (ctx) => rawScores(ctx).map((s, i) => s - topk[ctx.open[i]]);
    }
    const { mean, std } = probeStats(data, 1);
    out.probeZ = (ctx) => rawScores(ctx).map((s, i) => (s - mean[ctx.open[i]]) / std[ctx.open[i]]);

    // Centre the tab vectors on the open tabs' mean, renormalise.
    out.centerOpen = (ctx) => {
        const d = ctx.data.tabVecs[0].length;
        const m = new Float32Array(d);
        for (const t of ctx.open) for (let j = 0; j < d; j++) m[j] += ctx.data.tabVecs[t][j] / ctx.open.length;
        return ctx.open.map((t) => {
            const v = ctx.data.tabVecs[t].map((x, j) => x - m[j]);
            const n = Math.sqrt(dot(v, v)) || 1;
            return dot(ctx.q, v) / n;
        });
    };
    // Centre on the mean of ALL known tabs (the vector cache) and the query on the probe mean.
    const d = data.tabVecs[0].length;
    const mAll = new Float32Array(d);
    for (const v of data.tabVecs) for (let j = 0; j < d; j++) mAll[j] += v[j] / data.tabVecs.length;
    const mProbe = new Float32Array(d);
    for (const v of data.probeVecs) for (let j = 0; j < d; j++) mProbe[j] += v[j] / data.probeVecs.length;
    const centred = data.tabVecs.map((v) => {
        const c = v.map((x, j) => x - mAll[j]);
        const n = Math.sqrt(dot(c, c));
        return c.map((x) => x / n);
    });
    out.centerAll = (ctx) => ctx.open.map((t) => dot(ctx.q, centred[t]));
    out.centerBoth = (ctx) => {
        const q = ctx.q.map((x, j) => x - mProbe[j]);
        const n = Math.sqrt(dot(q, q));
        return ctx.open.map((t) => dot(q, centred[t]) / n);
    };
    for (const k of Object.keys(out)) out[k] = memo(out[k]);
    return out;
}

function method(norm: Norm, cut: Cut): Method {
    return (ctx) => {
        const ranked = sortedMemo(norm, ctx);
        return { ranked, cutoff: ranked.length ? cut(ranked) : NO_MATCH };
    };
}

const sortedCache = new Map<Norm, WeakMap<number[], WeakMap<Float32Array, RankedTab[]>>>();
function sortedMemo(norm: Norm, ctx: Ctx): RankedTab[] {
    let a = sortedCache.get(norm);
    if (!a) sortedCache.set(norm, (a = new WeakMap()));
    let b = a.get(ctx.open);
    if (!b) a.set(ctx.open, (b = new WeakMap()));
    let r = b.get(ctx.q);
    if (!r) b.set(ctx.q, (r = sortRanked(idsOf(ctx), norm(ctx))));
    return r;
}

/** Scale-free cutoff: gate on top z-score, keep within m std of the best, and above mean + a std. */
function zCut(zg: number, m: number, a: number): Cut {
    return (ranked) => {
        if (ranked.length === 1) return ranked[0].score;
        const { best, mean, std } = stats(ranked);
        if ((best - mean) / std < zg) return NO_MATCH;
        return Math.max(best - m * std, mean + a * std);
    };
}

it('explore normalisations x cutoffs', async () => {
    const data = await loadData(loadDataset());
    const base = method(rawScores, (r) => computeCutoff(r, MODEL.relevance));
    const b = robustWith(data, base, 'tune');
    console.log(`baseline tune robust ${pct(b.score)}  rawMRR ${pct(b.full.overall.rawMrr)}`);

    const ns = norms(data);
    // Ranking quality per normalisation (cutoff-independent).
    for (const [name, n] of Object.entries(ns)) {
        const r = robustWith(data, method(n, () => NO_MATCH), 'tune');
        const kinds = Object.entries(r.full.byKind)
            .filter(([, m]) => m.n && m.rawMrr > 0)
            .map(([k, m]) => `${k} ${pct(m.rawMrr)}`)
            .join(' ');
        console.log(`${name.padEnd(11)} rawMRR ${pct(r.full.overall.rawMrr)} | ${kinds}`);
    }

    // Grid of the scale-free z cutoff on every normalisation.
    for (const [name, n] of Object.entries(ns)) {
        let best = { score: 0, cfg: '' };
        for (const zg of [1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5])
            for (const m of [0.25, 0.5, 0.75, 1, 1.5, 2])
                for (const a of [-99, 1, 1.5, 2, 2.5, 3]) {
                    const r = robustWith(data, method(n, zCut(zg, m, a)), 'tune');
                    if (r.score > best.score) best = { score: r.score, cfg: `zg=${zg} m=${m} a=${a} full=${pct(r.full.overall.f1)} clean=${pct(r.full.overall.nomatchClean)}` };
                }
        console.log(`${name.padEnd(11)} zCut best ${pct(best.score)}  ${best.cfg}`);
    }
});
