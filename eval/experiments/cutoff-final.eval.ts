// Final candidates: z-score cutoff (scale-free) on raw and on centred scores.
// Tune-only unless HOLDOUT=1 (run once, for the final candidates, no iteration).

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { formatFailures, formatRobust, loadDataset, sampleTabs, ROBUST_SEEDS } from '../harness';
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

const pct = (x: number) => (x * 100).toFixed(1);

// ---- The proposed drop-in (mirrors what would go into src/offscreen/relevance.ts) ----

export interface ZConfig {
    /** The best tab must sit this many std above the mean, or nothing matches. */
    minZ: number;
    /** Tabs at or above mean + keepZ * std are shown (keepZ <= minZ). */
    keepZ: number;
}

export function zCutoff(ranked: RankedTab[], config: ZConfig): number {
    if (ranked.length === 0) return NO_MATCH;
    if (ranked.length === 1) return ranked[0].score;
    let mean = 0;
    for (const r of ranked) mean += r.score;
    mean /= ranked.length;
    let variance = 0;
    for (const r of ranked) variance += (r.score - mean) ** 2;
    const std = Math.sqrt(variance / ranked.length);
    if (std === 0 || ranked[0].score < mean + config.minZ * std) return NO_MATCH;
    return mean + config.keepZ * std;
}

/** Hubness correction: centre the query on a fixed mean query vector, tabs on the open tabs' mean. */
export function centredScores(query: Float32Array, tabs: Float32Array[], meanQuery: Float32Array): number[] {
    const d = query.length;
    const meanTab = new Float32Array(d);
    for (const t of tabs) for (let j = 0; j < d; j++) meanTab[j] += t[j] / tabs.length;
    const q = new Float32Array(d);
    for (let j = 0; j < d; j++) q[j] = query[j] - meanQuery[j];
    // |q| is constant per query; dividing keeps the scale comparable across queries but does not change order.
    const qn = Math.sqrt(dot(q, q)) || 1;
    return tabs.map((t) => {
        let num = 0;
        let nn = 0;
        for (let j = 0; j < d; j++) {
            const c = t[j] - meanTab[j];
            num += q[j] * c;
            nn += c * c;
        }
        return num / (qn * (Math.sqrt(nn) || 1));
    });
}

// ---- Fixtures from src/offscreen/relevance.test.ts (raw scores) ----
const rank = (...scores: number[]): RankedTab[] => scores.map((score, i) => ({ id: i + 1, score }));
const FIXTURES: Record<string, [RankedTab[], string]> = {
    escala: [rank(0.837, 0.835, 0.831, 0.83, 0.809, 0.804, 0.804, 0.801, 0.799, 0.797, 0.79), 'expect 4'],
    formula: [rank(0.822, 0.816, 0.813, 0.804, 0.801, 0.798, 0.795, 0.791, 0.789, 0.784, 0.771), 'expect 3'],
    jorge: [rank(0.833, 0.811, 0.809, 0.808, 0.802, 0.798, 0.793), 'expect 1'],
    noticias: [rank(0.825, 0.82, 0.814, 0.812, 0.807, 0.8, 0.781), 'expect 0'],
    automovi: [rank(0.804, 0.799, 0.797, 0.797, 0.796, 0.795, 0.789, 0.785, 0.778, 0.769, 0.768), 'expect 0'],
    automovil: [rank(0.82, 0.818, 0.815, 0.807, 0.8, 0.798, 0.79, 0.788, 0.779, 0.773, 0.765), 'expect >0'],
    granPremio: [rank(0.812, 0.808, 0.808, 0.806, 0.806, 0.806, 0.805, 0.804, 0.803, 0.8, 0.795), 'expect 0'],
};

it('final candidates', async () => {
    const dataset = loadDataset();
    const data = await loadData(dataset);
    const mq = meanVec(data.probeVecs);

    const norms: Record<string, (ctx: Ctx) => number[]> = {
        raw: memo(rawScores),
        centred: memo((ctx) => centredScores(ctx.q, ctx.open.map((t) => ctx.data.tabVecs[t]), mq)),
    };
    const sortedCache = new Map<string, WeakMap<number[], WeakMap<Float32Array, RankedTab[]>>>();
    const method = (n: string, cut: (r: RankedTab[]) => number): Method => (ctx) => {
        let a = sortedCache.get(n);
        if (!a) sortedCache.set(n, (a = new WeakMap()));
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

    const best: Record<string, ZConfig> = {};
    for (const n of Object.keys(norms)) {
        // Grid: one-parameter (keepZ = minZ) and two-parameter forms.
        console.log(`\n-- ${n}: robust tune score over minZ (rows) x keepZ (cols)`);
        const keeps = [1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25];
        console.log('minZ  ' + keeps.map((k) => k.toFixed(2).padStart(6)).join(''));
        let top = { score: 0, cfg: { minZ: 0, keepZ: 0 } };
        for (const minZ of [2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75]) {
            const row = keeps.map((keepZ) => {
                if (keepZ > minZ) return '     -';
                const r = robustWith(data, method(n, (x) => zCutoff(x, { minZ, keepZ })), 'tune');
                if (r.score > top.score) top = { score: r.score, cfg: { minZ, keepZ } };
                return pct(r.score).padStart(6);
            });
            console.log(minZ.toFixed(2).padEnd(6) + row.join(''));
        }
        best[n] = top.cfg;
        console.log(`best ${pct(top.score)} ${JSON.stringify(top.cfg)}  small(5/8 tabs) ${small(method(n, (x) => zCutoff(x, top.cfg)))}`);
    }

    // Chosen configs: round numbers on the plateau (see grids).
    const CHOSEN: Record<string, ZConfig> = {
        raw: { minZ: Number(process.env.RAW_MINZ ?? best.raw.minZ), keepZ: Number(process.env.RAW_KEEPZ ?? best.raw.keepZ) },
        centred: {
            minZ: Number(process.env.C_MINZ ?? best.centred.minZ),
            keepZ: Number(process.env.C_KEEPZ ?? best.centred.keepZ),
        },
    };

    for (const n of Object.keys(norms)) {
        const cfg = CHOSEN[n];
        const r = robustWith(data, method(n, (x) => zCutoff(x, cfg)), 'tune');
        console.log('\n' + formatRobust(`${n} ${JSON.stringify(cfg)} / tune`, r));
        // Sensitivity: +-10% and +-20% on each constant alone.
        for (const key of ['minZ', 'keepZ'] as const) {
            const line = [-0.2, -0.1, 0.1, 0.2].map((f) => {
                const c = { ...cfg, [key]: cfg[key] * (1 + f) };
                if (c.keepZ > c.minZ) c.keepZ = c.minZ;
                return `${f > 0 ? '+' : ''}${f * 100}%: ${pct(robustWith(data, method(n, (x) => zCutoff(x, c)), 'tune').score)}`;
            });
            console.log(`  sensitivity ${key}: ${line.join('  ')}`);
        }
        if (n === 'centred') console.log('\nWorst tune queries:\n' + formatFailures(r.full, dataset, 12));
    }

    console.log('\n-- relevance.test.ts fixtures (raw scores), admitted count');
    for (const [name, [scores, expect]] of Object.entries(FIXTURES)) {
        const fmt = (c: ZConfig) => {
            const cut = zCutoff(scores, c);
            return Number.isFinite(cut) ? String(scores.filter((s) => s.score >= cut).length) : '0 (gate)';
        };
        const s = scores.map((x) => x.score);
        const mean = s.reduce((a, b) => a + b, 0) / s.length;
        const std = Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / s.length);
        console.log(
            `${name.padEnd(11)} n=${s.length} topZ=${((s[0] - mean) / std).toFixed(2)} maxPossibleZ=${Math.sqrt(s.length - 1).toFixed(2)}  raw-cfg ${fmt(CHOSEN.raw)}  centred-cfg ${fmt(CHOSEN.centred)}  (${expect}; shipped ${s.filter((x) => x >= computeCutoff(scores, MODEL.relevance)).length})`
        );
    }

    if (process.env.HOLDOUT) {
        const base = method('raw', (r) => computeCutoff(r, MODEL.relevance));
        console.log('\n' + formatRobust('baseline / holdout', robustWith(data, base, 'holdout')));
        console.log('\n' + formatRobust('keyword-only / holdout', robustWith(data, method('raw', () => NO_MATCH), 'holdout')));
        for (const n of Object.keys(norms))
            console.log('\n' + formatRobust(`${n} ${JSON.stringify(CHOSEN[n])} / holdout`, robustWith(data, method(n, (x) => zCutoff(x, CHOSEN[n])), 'holdout')));
    }
});
