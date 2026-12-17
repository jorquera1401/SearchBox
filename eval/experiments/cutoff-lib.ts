// Shared machinery for the cutoff / score-normalisation experiments.
//
// Re-implements harness.evaluate() with a pluggable scoring step (so scores
// can be normalised, not just thresholded) on top of a precomputed similarity
// matrix, which makes grid searches over thousands of configs cheap. Metric
// definitions (scoreQuery, aggregate) are copied verbatim from harness.ts.

import type { RankedTab, TabData } from '../../src/shared/messages';
import { keywordFilter, mergeRanking } from '../../src/content/search';
import { MODEL } from '../../src/offscreen/models';
import { embeddingText } from '../../src/offscreen/vectorCache';
import {
    getEmbedder,
    int8RoundTrip,
    sampleTabs,
    ROBUST_SEEDS,
    ROBUST_SIZES,
    type Dataset,
    type DatasetQuery,
    type Metrics,
    type QueryResult,
    type Report,
    type RobustReport,
} from '../harness';

const MIN_SEMANTIC_QUERY = 3;
const MAX_RESULTS = 10;

/**
 * A generic bank of things people type into a tab switcher, written without
 * reference to the dataset's queries. Used only as a reference distribution
 * for how "hubby" each tab is (CSLS / per-tab z-score). In production these
 * would be embedded once and their stats stored per tab at embed time.
 */
export const PROBES = [
    'temperatura hoy', 'tiempo mañana', 'mapa', 'traductor', 'horario de buses', 'email', 'bank', 'banco',
    'login', 'iniciar sesión', 'settings', 'configuración', 'precio', 'price', 'comprar zapatillas',
    'hotel', 'vuelos baratos', 'restaurant', 'restaurantes cerca', 'pizza', 'cine', 'película',
    'serie', 'podcast', 'canción', 'libro', 'book review', 'wikipedia', 'historia', 'history',
    'science', 'ciencia', 'salud', 'health', 'doctor', 'gym', 'running', 'fútbol', 'tennis',
    'resultados', 'elecciones', 'política', 'economía', 'stock market', 'crypto', 'dólar',
    'trabajo remoto', 'job offer', 'curriculum', 'resume', 'linkedin profile', 'slides',
    'presentación', 'spreadsheet', 'documento', 'pdf', 'tutorial', 'how to', 'cómo hacer',
    'error', 'install', 'download', 'api', 'python', 'javascript', 'database', 'server',
    'deploy', 'login page', 'dashboard', 'chat', 'whatsapp web', 'amigos', 'familia',
    'cumpleaños', 'regalo', 'casa', 'arriendo', 'auto', 'viaje', 'playa', 'montaña',
    'reservas', 'universidad', 'curso', 'examen', 'tarea', 'notas', 'ideas', 'todo list',
];

export interface Data {
    dataset: Dataset;
    tabs: TabData[];
    /** Tab vectors, int8 round-tripped like after a browser restart. */
    tabVecs: Float32Array[];
    /** Query vectors by query id (only those long enough for the semantic pass). */
    queryVecs: Map<string, Float32Array>;
    probeVecs: Float32Array[];
    /** probeSims[p][t] = probe p · tab t. */
    probeSims: number[][];
    tabIndex: Map<number, number>;
}

export function dot(a: Float32Array, b: Float32Array): number {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
    return sum;
}

export async function loadData(dataset: Dataset): Promise<Data> {
    const embedder = getEmbedder(MODEL.id);
    const tabs: TabData[] = dataset.tabs.map((t) => ({ id: t.id, windowId: 1, title: t.title, url: t.url }));
    const tabVecs = (await embedder.embed(dataset.tabs.map((t) => MODEL.passagePrefix + embeddingText(t.title, t.url)))).map(
        int8RoundTrip
    );
    const semantic = dataset.queries.filter((q) => q.q.trim().length >= MIN_SEMANTIC_QUERY);
    const qv = await embedder.embed(semantic.map((q) => MODEL.queryPrefix + q.q.trim()));
    const queryVecs = new Map(semantic.map((q, i) => [q.id, qv[i]]));
    const probeVecs = await embedder.embed(PROBES.map((p) => MODEL.queryPrefix + p));
    const probeSims = probeVecs.map((p) => tabVecs.map((t) => dot(p, t)));
    return { dataset, tabs, tabVecs, queryVecs, probeVecs, probeSims, tabIndex: new Map(tabs.map((t, i) => [t.id, i])) };
}

/** Per-query context handed to a method: the query and the open tabs (indices into Data). */
export interface Ctx {
    data: Data;
    q: Float32Array;
    open: number[];
}

/** Returns best-first scores (any scale) and the cutoff on that scale. */
export type Method = (ctx: Ctx) => { ranked: RankedTab[]; cutoff: number };

// --- Metrics, copied from harness.ts unchanged ---

function scoreQuery(query: DatasetQuery, shown: number[], ranked: RankedTab[], cutoff: number): QueryResult {
    const expected = new Set(query.expected);
    const acceptable = new Set(query.acceptable);

    const truePositives = shown.filter((id) => expected.has(id)).length;
    const falsePositives = shown.filter((id) => !expected.has(id) && !acceptable.has(id)).length;

    const recall = expected.size > 0 ? truePositives / expected.size : null;
    const judged = truePositives + falsePositives;
    const precision = judged > 0 ? truePositives / judged : expected.size > 0 ? 0 : 1;

    let f1: number;
    if (expected.size === 0) f1 = falsePositives === 0 ? 1 : 0;
    else f1 = truePositives === 0 ? 0 : (2 * precision * (recall as number)) / (precision + (recall as number));

    const firstHit = (ids: number[]) => {
        const index = ids.findIndex((id) => expected.has(id));
        return index < 0 ? 0 : 1 / (index + 1);
    };

    return {
        query,
        shown,
        ranked,
        cutoff,
        truePositives,
        falsePositives,
        recall,
        precision,
        f1,
        reciprocalRank: firstHit(shown),
        rawReciprocalRank: firstHit(ranked.map((r) => r.id)),
    };
}

function aggregate(results: QueryResult[]): Metrics {
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const withExpected = results.filter((r) => r.recall !== null);
    const nomatch = results.filter((r) => r.query.expected.length === 0);

    return {
        n: results.length,
        f1: mean(results.map((r) => r.f1)),
        recall: mean(withExpected.map((r) => r.recall as number)),
        precision: mean(results.map((r) => r.precision)),
        mrr: mean(withExpected.map((r) => r.reciprocalRank)),
        rawMrr: mean(withExpected.map((r) => r.rawReciprocalRank)),
        meanFalsePositives: mean(results.map((r) => r.falsePositives)),
        nomatchClean: nomatch.length ? mean(nomatch.map((r) => (r.falsePositives === 0 ? 1 : 0))) : 1,
    };
}

// --- Evaluation ---

interface SubCache {
    tabs: TabData[];
    open: number[];
    keyword: Map<string, TabData[]>;
}
const subCache = new WeakMap<Dataset, SubCache>();

export function evaluateWith(data: Data, sub: Dataset, method: Method, split: 'tune' | 'holdout' | 'all'): Report {
    let cache = subCache.get(sub);
    if (!cache) {
        const tabs: TabData[] = sub.tabs.map((t) => ({ id: t.id, windowId: 1, title: t.title, url: t.url }));
        cache = { tabs, open: sub.tabs.map((t) => data.tabIndex.get(t.id) as number), keyword: new Map() };
        subCache.set(sub, cache);
    }
    const { tabs, open } = cache;
    const queries = sub.queries.filter((q) => split === 'all' || q.split === split);

    const results = queries.map((query) => {
        const text = query.q.trim();
        let keyword = cache.keyword.get(query.id);
        if (!keyword) {
            keyword = keywordFilter(tabs, text);
            cache.keyword.set(query.id, keyword);
        }
        const q = data.queryVecs.get(query.id);
        if (!q) {
            const shown = keyword.slice(0, MAX_RESULTS).map((t) => t.id);
            return scoreQuery(query, shown, [], Infinity);
        }
        const { ranked, cutoff } = method({ data, q, open });
        const shown = mergeRanking(tabs, keyword, ranked, cutoff)
            .slice(0, MAX_RESULTS)
            .map((t) => t.id);
        return scoreQuery(query, shown, ranked, cutoff);
    });

    const kinds = [...new Set(results.map((r) => r.query.kind))].sort();
    const byKind: Record<string, Metrics> = {};
    for (const kind of kinds) byKind[kind] = aggregate(results.filter((r) => r.query.kind === kind));
    return { overall: aggregate(results), byKind, results };
}

const samples = new Map<string, Dataset>();
function sample(dataset: Dataset, size: number, seed: number): Dataset {
    const key = `${size}/${seed}`;
    let s = samples.get(key);
    if (!s) {
        s = sampleTabs(dataset, size, seed);
        samples.set(key, s);
    }
    return s;
}

export function robustWith(data: Data, method: Method, split: 'tune' | 'holdout' | 'all'): RobustReport {
    const dataset = data.dataset;
    const full = evaluateWith(data, dataset, method, split);
    const bySize: Record<number, number> = {};
    const nomatchCleanBySize: Record<number, number> = {};
    const scores = [full.overall.f1];
    for (const size of ROBUST_SIZES) {
        if (size >= dataset.tabs.length) continue;
        let f1 = 0;
        let clean = 0;
        for (const seed of ROBUST_SEEDS) {
            const report = evaluateWith(data, sample(dataset, size, seed), method, split);
            f1 += report.overall.f1;
            clean += report.overall.nomatchClean;
        }
        bySize[size] = f1 / ROBUST_SEEDS.length;
        nomatchCleanBySize[size] = clean / ROBUST_SEEDS.length;
        scores.push(bySize[size]);
    }
    return { score: scores.reduce((a, b) => a + b, 0) / scores.length, full, bySize, nomatchCleanBySize };
}

// --- Building blocks ---

export const NO_MATCH = Infinity;

export function sortRanked(ids: number[], scores: number[]): RankedTab[] {
    return ids.map((id, i) => ({ id, score: scores[i] })).sort((a, b) => b.score - a.score);
}

export function rawScores(ctx: Ctx): number[] {
    return ctx.open.map((t) => dot(ctx.q, ctx.data.tabVecs[t]));
}

/** Per-tab stats over the probe bank: mean, std, and mean of the top-k probe sims. */
export function probeStats(data: Data, k: number): { mean: number[]; std: number[]; topk: number[] } {
    const n = data.tabVecs.length;
    const mean: number[] = [];
    const std: number[] = [];
    const topk: number[] = [];
    for (let t = 0; t < n; t++) {
        const col = data.probeSims.map((row) => row[t]);
        const m = col.reduce((a, b) => a + b, 0) / col.length;
        const v = col.reduce((a, b) => a + (b - m) ** 2, 0) / col.length;
        mean.push(m);
        std.push(Math.sqrt(v));
        const sorted = [...col].sort((a, b) => b - a).slice(0, k);
        topk.push(sorted.reduce((a, b) => a + b, 0) / sorted.length);
    }
    return { mean, std, topk };
}

export function idsOf(ctx: Ctx): number[] {
    return ctx.open.map((t) => ctx.data.tabs[t].id);
}

/** Caches a normalisation's output per (open tab set, query vector): both are stable objects across a grid. */
export function memo(norm: (ctx: Ctx) => number[]): (ctx: Ctx) => number[] {
    const cache = new WeakMap<number[], WeakMap<Float32Array, number[]>>();
    return (ctx) => {
        let inner = cache.get(ctx.open);
        if (!inner) cache.set(ctx.open, (inner = new WeakMap()));
        let out = inner.get(ctx.q);
        if (!out) inner.set(ctx.q, (out = norm(ctx)));
        return out;
    };
}

export function meanVec(vs: Float32Array[]): Float32Array {
    const m = new Float32Array(vs[0].length);
    for (const v of vs) for (let j = 0; j < m.length; j++) m[j] += v[j] / vs.length;
    return m;
}
