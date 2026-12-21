// Round 4: is the win from the cutoff SHAPE or just from being stricter?
// Retune the shipped shape (best - median >= minSpread, keep best - margin) on
// raw and centred scores, and print per-kind tables for the contenders.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { formatRobust, loadDataset, sampleTabs, ROBUST_SEEDS } from '../harness';
import type { RankedTab } from '../../src/shared/messages';
import {
    dot,
    evaluateWith,
    idsOf,
    loadData,
    meanVec,
    memo,
    NO_MATCH,
    rawScores,
    robustWith,
    sortRanked,
    type Ctx,
    type Method,
} from './cutoff-lib';

type Norm = (ctx: Ctx) => number[];
type Cut = (ranked: RankedTab[]) => number;
const pct = (x: number) => (x * 100).toFixed(1);

const range = (a: number, b: number, step: number) => {
    const out: number[] = [];
    for (let x = a; x <= b + 1e-9; x += step) out.push(Math.round(x * 10000) / 10000);
    return out;
};

const spreadCut = (minSpread: number, margin: number): Cut => (r) => computeCutoff(r, { minSpread, margin });

const zCut = (zg: number, m: number, a: number): Cut => (r) => {
    if (r.length === 1) return r[0].score;
    const s = r.map((x) => x.score);
    const mean = s.reduce((x, y) => x + y, 0) / s.length;
    const std = Math.sqrt(s.reduce((x, y) => x + (y - mean) ** 2, 0) / s.length) || 1e-9;
    if ((s[0] - mean) / std < zg) return NO_MATCH;
    return Math.max(s[0] - m * std, mean + a * std);
};

it('retuned spread gate vs z gate, per kind', async () => {
    const dataset = loadDataset();
    const data = await loadData(dataset);
    const mq = meanVec(data.probeVecs);
    const mt = meanVec(data.tabVecs);
    const centred = data.tabVecs.map((v) => {
        const c = v.map((x, j) => x - mt[j]);
        const n = Math.sqrt(dot(c, c));
        return c.map((x) => x / n);
    });
    const norms: Record<string, Norm> = {
        raw: memo(rawScores),
        centerBoth: memo((ctx) => {
            const q = ctx.q.map((x, j) => x - mq[j]);
            const n = Math.sqrt(dot(q, q));
            return ctx.open.map((t) => dot(q, centred[t]) / n);
        }),
    };
    const sorted = new Map<string, RankedTab[]>();
    const method = (nName: string, cut: Cut): Method => (ctx) => {
        // Keyed by object identity via a WeakMap-free trick: the memo above caches scores, sort is cheap enough.
        const ranked = sortRanked(idsOf(ctx), norms[nName](ctx));
        return { ranked, cutoff: ranked.length ? cut(ranked) : NO_MATCH };
    };
    void sorted;
    const small = (m: Method) =>
        [5, 8]
            .map((n) => {
                let f = 0;
                for (const seed of ROBUST_SEEDS) f += evaluateWith(data, sampleTabs(dataset, n, seed), m, 'tune').overall.f1;
                return `${n}:${pct(f / ROBUST_SEEDS.length)}`;
            })
            .join(' ');

    for (const nName of Object.keys(norms)) {
        const sp: number[] = [];
        for (const q of dataset.queries) {
            const v = data.queryVecs.get(q.id);
            if (!v) continue;
            const r = sortRanked(idsOf({ data, q: v, open: data.tabs.map((_, i) => i) }), norms[nName]({ data, q: v, open: data.tabs.map((_, i) => i) }));
            sp.push(r[0].score - r[Math.floor(r.length / 2)].score);
        }
        sp.sort((a, b) => a - b);
        console.log(`${nName} best-median spread p10/50/90: ${[0.1, 0.5, 0.9].map((f) => sp[Math.floor(f * sp.length)].toFixed(3)).join(' ')}`);
        const scale = nName === 'raw' ? 1 : 4; // centred scores spread ~4x wider
        let best = { score: 0, p: [0, 0] };
        for (const g of range(0.02, 0.15, 0.005).map((x) => x * scale))
            for (const m of range(0.0025, 0.05, 0.0025).map((x) => x * scale)) {
                const r = robustWith(data, method(nName, spreadCut(g, m)), 'tune');
                if (r.score > best.score) best = { score: r.score, p: [g, m] };
            }
        const mm = method(nName, spreadCut(best.p[0], best.p[1]));
        console.log(`${nName} spread best ${pct(best.score)} minSpread=${best.p[0].toFixed(4)} margin=${best.p[1].toFixed(4)} small ${small(mm)}`);
    }

    const contenders: Record<string, Method> = {
        'keyword-only': method('raw', () => NO_MATCH),
        baseline: method('raw', (r) => computeCutoff(r, MODEL.relevance)),
        'raw z(3.25,1)': method('raw', zCut(3.25, 1, -99)),
        'centerBoth z(2.75,0.75,2.5)': method('centerBoth', zCut(2.75, 0.75, 2.5)),
    };
    if (process.env.TABLES) for (const [name, m] of Object.entries(contenders)) console.log(formatRobust(`${name} / tune`, robustWith(data, m, 'tune')));
});
