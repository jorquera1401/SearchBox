// Round 5: the all-tab z gate has a ceiling (sqrt(n-1)) and a matching cluster
// inflates its own std, so it never fires on the 7-11 tab fixtures. Estimate
// the noise from the lower part of the distribution instead.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { formatRobust, loadDataset, sampleTabs, ROBUST_SEEDS } from '../harness';
import type { RankedTab } from '../../src/shared/messages';
import { evaluateWith, idsOf, loadData, meanVec, memo, NO_MATCH, rawScores, robustWith, sortRanked, type Ctx, type Method } from './cutoff-lib';
import { centredScores } from './cutoff-final-fns';

const pct = (x: number) => (x * 100).toFixed(1);

export interface NoiseConfig {
    /** Fraction of the ranking, from the bottom, taken as the noise sample. */
    noiseFrac: number;
    minZ: number;
    keepZ: number;
}

export function noiseCutoff(ranked: RankedTab[], c: NoiseConfig): number {
    if (ranked.length === 0) return NO_MATCH;
    if (ranked.length < 4) return ranked[0].score; // too few to estimate noise
    const k = Math.max(3, Math.round(ranked.length * c.noiseFrac));
    const noise = ranked.slice(ranked.length - k).map((r) => r.score);
    const mean = noise.reduce((a, b) => a + b, 0) / k;
    const std = Math.sqrt(noise.reduce((a, b) => a + (b - mean) ** 2, 0) / k) || 1e-9;
    if (ranked[0].score < mean + c.minZ * std) return NO_MATCH;
    return mean + c.keepZ * std;
}

const rank = (...scores: number[]): RankedTab[] => scores.map((score, i) => ({ id: i + 1, score }));
const FIXTURES: Record<string, [RankedTab[], string]> = {
    escala: [rank(0.837, 0.835, 0.831, 0.83, 0.809, 0.804, 0.804, 0.801, 0.799, 0.797, 0.79), '4'],
    formula: [rank(0.822, 0.816, 0.813, 0.804, 0.801, 0.798, 0.795, 0.791, 0.789, 0.784, 0.771), '3'],
    jorge: [rank(0.833, 0.811, 0.809, 0.808, 0.802, 0.798, 0.793), '1'],
    noticias: [rank(0.825, 0.82, 0.814, 0.812, 0.807, 0.8, 0.781), '0'],
    automovi: [rank(0.804, 0.799, 0.797, 0.797, 0.796, 0.795, 0.789, 0.785, 0.778, 0.769, 0.768), '0'],
    automovil: [rank(0.82, 0.818, 0.815, 0.807, 0.8, 0.798, 0.79, 0.788, 0.779, 0.773, 0.765), '>0'],
    granPremio: [rank(0.812, 0.808, 0.808, 0.806, 0.806, 0.806, 0.805, 0.804, 0.803, 0.8, 0.795), '0'],
};

it('noise-from-the-bottom cutoff', async () => {
    const dataset = loadDataset();
    const data = await loadData(dataset);
    const mq = meanVec(data.probeVecs);
    const norms: Record<string, (ctx: Ctx) => number[]> = {
        raw: memo(rawScores),
        centred: memo((ctx) => centredScores(ctx.q, ctx.open.map((t) => ctx.data.tabVecs[t]), mq)),
    };
    const cache = new Map<string, WeakMap<number[], WeakMap<Float32Array, RankedTab[]>>>();
    const method = (n: string, cut: (r: RankedTab[]) => number): Method => (ctx) => {
        let a = cache.get(n);
        if (!a) cache.set(n, (a = new WeakMap()));
        let b = a.get(ctx.open);
        if (!b) a.set(ctx.open, (b = new WeakMap()));
        let ranked = b.get(ctx.q);
        if (!ranked) b.set(ctx.q, (ranked = sortRanked(idsOf(ctx), norms[n](ctx))));
        return { ranked, cutoff: cut(ranked) };
    };
    const small = (m: Method) =>
        [5, 8]
            .map((n) => {
                let f = 0;
                for (const seed of ROBUST_SEEDS) f += evaluateWith(data, sampleTabs(dataset, n, seed), m, 'tune').overall.f1;
                return `${n}:${pct(f / ROBUST_SEEDS.length)}`;
            })
            .join(' ');

    for (const n of Object.keys(norms)) {
        let top = { score: 0, c: { noiseFrac: 0, minZ: 0, keepZ: 0 } };
        const byFrac: Record<string, number> = {};
        for (const noiseFrac of [0.5, 0.75, 1])
            for (let minZ = 2; minZ <= 9; minZ += 0.5)
                for (let keepZ = 1.5; keepZ <= minZ; keepZ += 0.5) {
                    const c = { noiseFrac, minZ, keepZ };
                    const s = robustWith(data, method(n, (r) => noiseCutoff(r, c)), 'tune').score;
                    byFrac[noiseFrac] = Math.max(byFrac[noiseFrac] ?? 0, s);
                    if (s > top.score) top = { score: s, c };
                }
        const m = method(n, (r) => noiseCutoff(r, top.c));
        console.log(`${n} best ${pct(top.score)} ${JSON.stringify(top.c)} bestByFrac ${JSON.stringify(Object.fromEntries(Object.entries(byFrac).map(([k, v]) => [k, pct(v)])))} small ${small(m)}`);
        const r = robustWith(data, m, 'tune');
        console.log(formatRobust(`${n} noise ${JSON.stringify(top.c)} / tune`, r));
        for (const key of ['minZ', 'keepZ'] as const) {
            const line = [-0.2, -0.1, 0.1, 0.2].map((f) => {
                const c = { ...top.c, [key]: top.c[key] * (1 + f) };
                if (c.keepZ > c.minZ) c.keepZ = c.minZ;
                return `${f > 0 ? '+' : ''}${f * 100}%: ${pct(robustWith(data, method(n, (x) => noiseCutoff(x, c)), 'tune').score)}`;
            });
            console.log(`  sensitivity ${key}: ${line.join('  ')}`);
        }
        if (n === 'raw')
            for (const [name, [scores, expect]] of Object.entries(FIXTURES)) {
                const cut = noiseCutoff(scores, top.c);
                console.log(`  fixture ${name.padEnd(11)} admits ${Number.isFinite(cut) ? scores.filter((s) => s.score >= cut).length : '0 (gate)'} (expect ${expect}; shipped ${scores.filter((s) => s.score >= computeCutoff(scores, MODEL.relevance)).length})`);
            }
    }
});
