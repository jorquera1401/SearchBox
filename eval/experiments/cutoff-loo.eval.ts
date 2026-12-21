// Round 3: the plain z gate cannot pass with few tabs open (max z over n
// scores is sqrt(n-1), so 3.25 needs 12+ tabs). Compare against a gate on the
// best score vs the REST of the distribution (leave-top-out), which has no such
// ceiling, and check small tab counts (5, 8) that the robust score omits.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { loadDataset, sampleTabs, ROBUST_SEEDS } from '../harness';
import type { RankedTab } from '../../src/shared/messages';
import {
    dot,
    evaluateWith,
    idsOf,
    loadData,
    memo,
    meanVec,
    NO_MATCH,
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

function meanStd(s: number[]) {
    const mean = s.reduce((a, b) => a + b, 0) / s.length;
    const std = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / s.length) || 1e-9;
    return { mean, std };
}

const zCut = (zg: number, m: number, a: number): Cut => (r) => {
    if (r.length === 1) return r[0].score;
    const s = r.map((x) => x.score);
    const { mean, std } = meanStd(s);
    if ((s[0] - mean) / std < zg) return NO_MATCH;
    return Math.max(s[0] - m * std, mean + a * std);
};

/** Stats over everything but the best: unbounded, so it works with few tabs. */
const looCut = (zg: number, m: number, a: number): Cut => (r) => {
    if (r.length < 3) return r[0]?.score ?? NO_MATCH;
    const s = r.map((x) => x.score);
    const { mean, std } = meanStd(s.slice(1));
    if ((s[0] - mean) / std < zg) return NO_MATCH;
    return Math.max(s[0] - m * std, mean + a * std);
};

function norms(data: Data): Record<string, Norm> {
    const mq = meanVec(data.probeVecs);
    const mt = meanVec(data.tabVecs);
    const centred = data.tabVecs.map((v) => {
        const c = v.map((x, j) => x - mt[j]);
        const n = Math.sqrt(dot(c, c));
        return c.map((x) => x / n);
    });
    const out: Record<string, Norm> = {
        raw: rawScores,
        centerBoth: (ctx) => {
            const q = ctx.q.map((x, j) => x - mq[j]);
            const n = Math.sqrt(dot(q, q));
            return ctx.open.map((t) => dot(q, centred[t]) / n);
        },
        // Tab mean from the open tabs only: no state beyond the query constant.
        centerBothOpen: (ctx) => {
            const m = meanVec(ctx.open.map((t) => ctx.data.tabVecs[t]));
            const q = ctx.q.map((x, j) => x - mq[j]);
            return ctx.open.map((t) => {
                const c = ctx.data.tabVecs[t].map((x, j) => x - m[j]);
                return dot(q, c) / Math.sqrt(dot(c, c));
            });
        },
    };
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

it('leave-top-out gate and small tab counts', async () => {
    const dataset = loadDataset();
    const data = await loadData(dataset);
    const small = (m: Method) =>
        [5, 8]
            .map((n) => {
                let f = 0;
                for (const seed of ROBUST_SEEDS) f += evaluateWith(data, sampleTabs(dataset, n, seed), m, 'tune').overall.f1;
                return `${n}:${pct(f / ROBUST_SEEDS.length)}`;
            })
            .join(' ');

    const kwOnly = method(rawScores, () => NO_MATCH);
    const base = method(rawScores, (r) => computeCutoff(r, MODEL.relevance));
    console.log(`keyword-only ${pct(robustWith(data, kwOnly, 'tune').score)}  small ${small(kwOnly)}`);
    console.log(`baseline     ${pct(robustWith(data, base, 'tune').score)}  small ${small(base)}`);

    const ns = norms(data);
    for (const [nName, norm] of Object.entries(ns)) {
        for (const [cName, make] of Object.entries({ z: zCut, loo: looCut })) {
            let best = { score: 0, p: [] as number[] };
            for (const zg of range(2, 5, 0.25))
                for (const m of range(0.5, 2.5, 0.25))
                    for (const a of [-99, 1.5, 2, 2.5, 3]) {
                        const r = robustWith(data, method(norm, make(zg, m, a)), 'tune');
                        if (r.score > best.score) best = { score: r.score, p: [zg, m, a] };
                    }
            const mm = method(norm, make(...(best.p as [number, number, number])));
            console.log(`${nName.padEnd(15)} ${cName.padEnd(4)} ${pct(best.score)} [${best.p.join(', ')}]  small ${small(mm)}`);
        }
    }
});
