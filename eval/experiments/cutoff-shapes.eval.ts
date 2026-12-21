// Round 2: cutoff shapes on the promising normalisations. Tune split only.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { loadDataset } from '../harness';
import type { RankedTab } from '../../src/shared/messages';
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

type Norm = (ctx: Ctx) => number[];
type Cut = (ranked: RankedTab[]) => number;
const pct = (x: number) => (x * 100).toFixed(1);

function stats(ranked: RankedTab[]) {
    const s = ranked.map((r) => r.score);
    const n = s.length;
    const mean = s.reduce((a, b) => a + b, 0) / n;
    const std = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / n) || 1e-9;
    const median = s[Math.floor(n / 2)];
    const dev = s.map((x) => Math.abs(x - median)).sort((a, b) => a - b);
    const mad = 1.4826 * dev[Math.floor(n / 2)] || 1e-9;
    return { s, best: s[0], mean, std, median, mad };
}

export function meanVec(vs: Float32Array[]): Float32Array {
    const m = new Float32Array(vs[0].length);
    for (const v of vs) for (let j = 0; j < m.length; j++) m[j] += v[j] / vs.length;
    return m;
}

function norms(data: Data): Record<string, Norm> {
    const out: Record<string, Norm> = { raw: rawScores };
    const mq = meanVec(data.probeVecs);
    // Query centred on the mean probe query: identical ranking to s - mean_t(probe sims).
    out.qcenter = (ctx) => {
        const q = ctx.q.map((x, j) => x - mq[j]);
        return ctx.open.map((t) => dot(q, ctx.data.tabVecs[t]));
    };
    const mt = meanVec(data.tabVecs);
    const centred = data.tabVecs.map((v) => {
        const c = v.map((x, j) => x - mt[j]);
        const n = Math.sqrt(dot(c, c));
        return c.map((x) => x / n);
    });
    out.centerBoth = (ctx) => {
        const q = ctx.q.map((x, j) => x - mq[j]);
        const n = Math.sqrt(dot(q, q));
        return ctx.open.map((t) => dot(q, centred[t]) / n);
    };
    const { mean, std } = probeStats(data, 1);
    out.probeZ = (ctx) => rawScores(ctx).map((s, i) => (s - mean[ctx.open[i]]) / std[ctx.open[i]]);
    for (const k of Object.keys(out)) out[k] = memo(out[k]);
    return out;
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
const method = (norm: Norm, cut: Cut): Method => (ctx) => {
    const ranked = sortedMemo(norm, ctx);
    return { ranked, cutoff: ranked.length ? cut(ranked) : NO_MATCH };
};

const range = (a: number, b: number, step: number) => {
    const out: number[] = [];
    for (let x = a; x <= b + 1e-9; x += step) out.push(Math.round(x * 1000) / 1000);
    return out;
};

const CUTS: Record<string, { grid: number[][]; make: (...p: number[]) => Cut }> = {
    // mean/std z gate; keep within m std of best and above mean + a std.
    z: {
        grid: cart(range(2, 4.5, 0.25), range(0.5, 2.5, 0.25), [-99, ...range(1.5, 3.5, 0.5)]),
        make: (zg, m, a) => (r) => {
            if (r.length === 1) return r[0].score;
            const { best, mean, std } = stats(r);
            if ((best - mean) / std < zg) return NO_MATCH;
            return Math.max(best - m * std, mean + a * std);
        },
    },
    // median/MAD robust z.
    mad: {
        grid: cart(range(2, 7, 0.5), range(0.5, 4, 0.5), [-99, ...range(2, 5, 1)]),
        make: (zg, m, a) => (r) => {
            if (r.length === 1) return r[0].score;
            const { best, median, mad } = stats(r);
            if ((best - median) / mad < zg) return NO_MATCH;
            return Math.max(best - m * mad, median + a * mad);
        },
    },
    // Gate on the top z; cutoff just under the largest gap within the top K (gap in std units).
    gap: {
        grid: cart(range(2, 4.5, 0.25), [3, 5, 8, 10], [0, 0.25, 0.5]),
        make: (zg, k, minGap) => (r) => {
            if (r.length === 1) return r[0].score;
            const { s, best, mean, std } = stats(r);
            if ((best - mean) / std < zg) return NO_MATCH;
            let bestGap = -1;
            let at = 0;
            for (let i = 0; i < Math.min(k, s.length - 1); i++) {
                const g = s[i] - s[i + 1];
                if (g > bestGap) {
                    bestGap = g;
                    at = i;
                }
            }
            if (bestGap / std < minGap) return best;
            return s[at];
        },
    },
    // z gate + margin + cap on how many tabs the model alone may add.
    zcap: {
        grid: cart(range(2.5, 3.5, 0.25), range(1, 2, 0.25), [2, 2.5], [3, 5, 8]),
        make: (zg, m, a, cap) => (r) => {
            if (r.length === 1) return r[0].score;
            const { s, best, mean, std } = stats(r);
            if ((best - mean) / std < zg) return NO_MATCH;
            return Math.max(best - m * std, mean + a * std, s[Math.min(cap, s.length) - 1]);
        },
    },
};

function cart(...lists: number[][]): number[][] {
    return lists.reduce<number[][]>((acc, l) => acc.flatMap((p) => l.map((x) => [...p, x])), [[]]);
}

it('cutoff shapes per normalisation', async () => {
    const data = await loadData(loadDataset());
    const base = robustWith(data, method(rawScores, (r) => computeCutoff(r, MODEL.relevance)), 'tune');
    console.log(`baseline ${pct(base.score)}`);
    const ns = norms(data);

    for (const [nName, norm] of Object.entries(ns)) {
        for (const [cName, cut] of Object.entries(CUTS)) {
            let best = { score: 0, p: [] as number[] };
            for (const p of cut.grid) {
                const r = robustWith(data, method(norm, cut.make(...p)), 'tune');
                if (r.score > best.score) best = { score: r.score, p };
            }
            const r = robustWith(data, method(norm, cut.make(...best.p)), 'tune');
            const sizes = Object.entries(r.bySize)
                .map(([s, f]) => `${s}:${pct(f)}/c${pct(r.nomatchCleanBySize[Number(s)])}`)
                .join(' ');
            console.log(
                `${nName.padEnd(10)} ${cName.padEnd(5)} ${pct(best.score)} [${best.p.join(', ')}]  full ${pct(r.full.overall.f1)}/c${pct(r.full.overall.nomatchClean)} ${sizes}`
            );
        }
    }
});
