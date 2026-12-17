// Offline evaluation of the search pipeline against a labelled dataset.
//
// Runs the same model and q8 weights as the extension, under onnxruntime-node
// instead of the WASM build, and drives the real pipeline code: keywordFilter,
// the ranking, a cutoff function and mergeRanking. What it scores is the list
// the palette would actually show, not the raw model ranking.
//
// Embeddings are cached on disk per model, keyed by the exact text embedded
// (prefix included), so experiments that only change the cutoff are instant
// and those that change the text only pay for the new strings.

import { pipeline, env, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RankedTab, TabData } from '../src/shared/messages';
import { keywordFilter, mergeRanking } from '../src/content/search';

export interface DatasetTab {
    id: number;
    title: string;
    url: string;
}

export interface DatasetQuery {
    id: string;
    q: string;
    kind: string;
    expected: number[];
    acceptable: number[];
    split: 'tune' | 'holdout';
}

export interface Dataset {
    tabs: DatasetTab[];
    queries: DatasetQuery[];
}

const EVAL_DIR = __dirname;
const CACHE_DIR = join(EVAL_DIR, '.cache');
const BATCH_SIZE = 32;

// Mirrors the palette: below this length only the keyword pass runs.
const MIN_SEMANTIC_QUERY = 3;
const MAX_RESULTS = 10;

env.allowLocalModels = false;

const wasmBackend = env.backends?.onnx?.wasm;
if (wasmBackend) {
    // transformers points these at the jsdelivr CDN; load the local copy, the
    // same binaries vite.config.ts ships, single-threaded like the extension.
    wasmBackend.wasmPaths = join(__dirname, '../node_modules/onnxruntime-web/dist/');
    wasmBackend.numThreads = 1;
}

export function loadDataset(file = join(EVAL_DIR, 'dataset.json')): Dataset {
    return JSON.parse(readFileSync(file, 'utf8')) as Dataset;
}

/**
 * The dataset as if only some tabs were open. Labels pointing at closed tabs
 * are dropped, so a query whose targets are all closed becomes a no-match
 * query: showing anything for it is then a false positive.
 */
export function subsetDataset(dataset: Dataset, tabIds: Iterable<number>): Dataset {
    const keep = new Set(tabIds);
    return {
        tabs: dataset.tabs.filter((t) => keep.has(t.id)),
        queries: dataset.queries.map((q) => ({
            ...q,
            expected: q.expected.filter((id) => keep.has(id)),
            acceptable: q.acceptable.filter((id) => keep.has(id)),
        })),
    };
}

/**
 * A deterministic random sample of `n` tabs. The relative cutoff depends on
 * the score distribution, which depends on how many tabs are open, so a
 * config should hold up at 10 tabs as well as at 80.
 */
export function sampleTabs(dataset: Dataset, n: number, seed: number): Dataset {
    let state = seed >>> 0 || 1;
    const random = () => {
        // xorshift32: enough for reproducible shuffles.
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) / 0x100000000;
    };
    const ids = dataset.tabs.map((t) => t.id);
    for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    return subsetDataset(dataset, ids.slice(0, n));
}

// --- Embedding with a disk cache ---

export class Embedder {
    private pipe: Promise<FeatureExtractionPipeline> | null = null;
    private cache = new Map<string, Float32Array>();
    private dirty = false;
    private readonly cacheFile: string;

    constructor(readonly modelId: string) {
        this.cacheFile = join(CACHE_DIR, `${modelId.replace(/[^a-z0-9]+/gi, '_')}.json`);
        this.cache = this.readCacheFile();
    }

    private readCacheFile(): Map<string, Float32Array> {
        const map = new Map<string, Float32Array>();
        if (!existsSync(this.cacheFile)) return map;
        try {
            const raw = JSON.parse(readFileSync(this.cacheFile, 'utf8')) as Record<string, string>;
            for (const [text, b64] of Object.entries(raw)) {
                const buf = Buffer.from(b64, 'base64');
                map.set(text, new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4).slice());
            }
        } catch {
            // A torn write from a concurrent run: start over, it is only a cache.
        }
        return map;
    }

    private load(): Promise<FeatureExtractionPipeline> {
        this.pipe ??= pipeline('feature-extraction', this.modelId, { dtype: 'q8' }) as Promise<FeatureExtractionPipeline>;
        return this.pipe;
    }

    async embed(texts: string[]): Promise<Float32Array[]> {
        const missing = [...new Set(texts.filter((t) => !this.cache.has(t)))];

        if (missing.length > 0) {
            const model = await this.load();
            for (let i = 0; i < missing.length; i += BATCH_SIZE) {
                const batch = missing.slice(i, i + BATCH_SIZE);
                const output: any = await model(batch, { pooling: 'mean', normalize: true });
                const dim = output.dims[output.dims.length - 1];
                const data = output.data as Float32Array;
                batch.forEach((text, j) => this.cache.set(text, data.slice(j * dim, (j + 1) * dim)));
            }
            this.dirty = true;
            this.save();
        }

        return texts.map((t) => this.cache.get(t) as Float32Array);
    }

    /** Merges with what is on disk, then swaps atomically: parallel runs only lose entries, never corrupt. */
    save(): void {
        if (!this.dirty) return;
        mkdirSync(CACHE_DIR, { recursive: true });
        const merged = this.readCacheFile();
        for (const [text, vec] of this.cache) merged.set(text, vec);

        const raw: Record<string, string> = {};
        for (const [text, vec] of merged) {
            raw[text] = Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength).toString('base64');
        }
        const tmp = `${this.cacheFile}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify(raw));
        renameSync(tmp, this.cacheFile);
        this.dirty = false;
    }
}

const embedders = new Map<string, Embedder>();

export function getEmbedder(modelId: string): Embedder {
    let embedder = embedders.get(modelId);
    if (!embedder) {
        embedder = new Embedder(modelId);
        embedders.set(modelId, embedder);
    }
    return embedder;
}

/** What vectorCache does on persist and reload: tab vectors live as int8. */
export function int8RoundTrip(vec: Float32Array): Float32Array {
    const out = new Float32Array(vec.length);
    for (let i = 0; i < vec.length; i++) out[i] = Math.round(Math.max(-1, Math.min(1, vec[i])) * 127) / 127;
    return out;
}

function dot(a: Float32Array, b: Float32Array): number {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
    return sum;
}

// --- Evaluation ---

export interface PipelineOptions {
    modelId: string;
    queryPrefix: string;
    passagePrefix: string;
    /** The text embedded for a tab, before the passage prefix. */
    embedText: (title: string, url: string) => string;
    /** Turns a best-first score list into the score a tab must reach. */
    cutoff: (ranked: RankedTab[]) => number;
    /** Simulate int8 storage of tab vectors. Default true, as after a browser restart. */
    quantizeTabs?: boolean;
    /** Scores a query against every open tab, in tab order. Default: plain cosine. */
    score?: (query: Float32Array, tabs: Float32Array[]) => number[];
}

export interface QueryResult {
    query: DatasetQuery;
    shown: number[];
    ranked: RankedTab[];
    cutoff: number;
    truePositives: number;
    falsePositives: number;
    recall: number | null;
    precision: number;
    f1: number;
    /** 1/rank of the first expected tab in what is shown, 0 if none. */
    reciprocalRank: number;
    /** Same, over the raw model ranking: separates "ranking is wrong" from "cutoff is wrong". */
    rawReciprocalRank: number;
}

export interface Metrics {
    n: number;
    /** Headline: mean F1. For a query with nothing expected, 1 if nothing wrong is shown, else 0. */
    f1: number;
    recall: number;
    precision: number;
    mrr: number;
    rawMrr: number;
    meanFalsePositives: number;
    /** Share of nomatch queries that showed nothing wrong. */
    nomatchClean: number;
}

export interface Report {
    overall: Metrics;
    byKind: Record<string, Metrics>;
    results: QueryResult[];
}

export function scoreQuery(query: DatasetQuery, shown: number[], ranked: RankedTab[], cutoff: number): QueryResult {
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

export function aggregate(results: QueryResult[]): Metrics {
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

export async function evaluate(
    dataset: Dataset,
    options: PipelineOptions,
    split: 'tune' | 'holdout' | 'all' = 'tune'
): Promise<Report> {
    const embedder = getEmbedder(options.modelId);
    const quantize = options.quantizeTabs ?? true;

    const tabs: TabData[] = dataset.tabs.map((t) => ({ id: t.id, windowId: 1, title: t.title, url: t.url }));
    const queries = dataset.queries.filter((q) => split === 'all' || q.split === split);

    const tabTexts = dataset.tabs.map((t) => options.passagePrefix + options.embedText(t.title, t.url));
    const tabVectors = (await embedder.embed(tabTexts)).map((v) => (quantize ? int8RoundTrip(v) : v));

    const semanticQueries = queries.filter((q) => q.q.trim().length >= MIN_SEMANTIC_QUERY);
    const queryVectors = await embedder.embed(semanticQueries.map((q) => options.queryPrefix + q.q.trim()));
    const vectorFor = new Map(semanticQueries.map((q, i) => [q.id, queryVectors[i]]));

    const results = queries.map((query) => {
        const text = query.q.trim();
        const keyword = keywordFilter(tabs, text);
        const queryVec = vectorFor.get(query.id);

        if (!queryVec) {
            const shown = keyword.slice(0, MAX_RESULTS).map((t) => t.id);
            return scoreQuery(query, shown, [], Infinity);
        }

        const scores = options.score
            ? options.score(queryVec, tabVectors)
            : tabVectors.map((vec) => dot(queryVec, vec));
        const ranked: RankedTab[] = tabs
            .map((tab, i) => ({ id: tab.id, score: scores[i] }))
            .sort((a, b) => b.score - a.score);
        const cutoff = options.cutoff(ranked);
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

export const ROBUST_SIZES = [12, 25, 50] as const;
export const ROBUST_SEEDS = [1, 2, 3, 4, 5] as const;

export interface RobustReport {
    /** The objective experiments optimise: mean of `full` F1 and every sampled F1. */
    score: number;
    full: Report;
    /** Mean F1 per sampled tab count. */
    bySize: Record<number, number>;
    nomatchCleanBySize: Record<number, number>;
}

/**
 * Scores a config on the full tab set and on random samples of 12, 25 and 50
 * open tabs, five seeds each. Only the tab set varies; embeddings come from the
 * cache, so this costs little more than one evaluate().
 */
export async function evaluateRobust(
    dataset: Dataset,
    options: PipelineOptions,
    split: 'tune' | 'holdout' | 'all' = 'tune'
): Promise<RobustReport> {
    const full = await evaluate(dataset, options, split);
    const bySize: Record<number, number> = {};
    const nomatchCleanBySize: Record<number, number> = {};
    const scores = [full.overall.f1];

    for (const size of ROBUST_SIZES) {
        if (size >= dataset.tabs.length) continue;
        let f1 = 0;
        let clean = 0;
        for (const seed of ROBUST_SEEDS) {
            const report = await evaluate(sampleTabs(dataset, size, seed), options, split);
            f1 += report.overall.f1;
            clean += report.overall.nomatchClean;
        }
        bySize[size] = f1 / ROBUST_SEEDS.length;
        nomatchCleanBySize[size] = clean / ROBUST_SEEDS.length;
        scores.push(bySize[size]);
    }

    return {
        score: scores.reduce((a, b) => a + b, 0) / scores.length,
        full,
        bySize,
        nomatchCleanBySize,
    };
}

export function formatRobust(label: string, robust: RobustReport): string {
    const sizes = Object.entries(robust.bySize)
        .map(([size, f1]) => `${size} tabs ${pct(f1)} (clean ${pct(robust.nomatchCleanBySize[Number(size)])})`)
        .join(' | ');
    return `${formatReport(label, robust.full)}\nROBUST SCORE ${pct(robust.score)}  ←  full ${pct(robust.full.overall.f1)} | ${sizes}`;
}

// --- Reporting ---

const pct = (x: number) => (x * 100).toFixed(1).padStart(5);

export function formatReport(label: string, report: Report): string {
    const header = 'kind           n     F1  recall  prec    MRR  rawMRR   FP/q  nomatch';
    const row = (name: string, m: Metrics) =>
        `${name.padEnd(12)} ${String(m.n).padStart(3)}  ${pct(m.f1)}  ${pct(m.recall)}  ${pct(m.precision)}  ${pct(m.mrr)}  ${pct(m.rawMrr)}  ${m.meanFalsePositives.toFixed(2).padStart(5)}  ${pct(m.nomatchClean)}`;

    return [
        `== ${label}`,
        header,
        ...Object.entries(report.byKind).map(([kind, m]) => row(kind, m)),
        row('OVERALL', report.overall),
    ].join('\n');
}

/** The worst queries, with what was shown and where the expected tabs ranked. */
export function formatFailures(report: Report, dataset: Dataset, limit = 15): string {
    const title = new Map(dataset.tabs.map((t) => [t.id, t.title]));
    return report.results
        .filter((r) => r.f1 < 1)
        .sort((a, b) => a.f1 - b.f1)
        .slice(0, limit)
        .map((r) => {
            const rankOf = new Map(r.ranked.map((x, i) => [x.id, i + 1]));
            const scoreOf = new Map(r.ranked.map((x) => [x.id, x.score]));
            const fmt = (id: number) =>
                `#${rankOf.get(id) ?? '-'} ${scoreOf.get(id)?.toFixed(3) ?? '  -  '} ${(title.get(id) ?? '?').slice(0, 50)}`;
            const missed = r.query.expected.filter((id) => !r.shown.includes(id));
            const wrong = r.shown.filter((id) => !r.query.expected.includes(id) && !r.query.acceptable.includes(id));
            return [
                `[${r.query.kind}] "${r.query.q}"  F1=${r.f1.toFixed(2)} cutoff=${Number.isFinite(r.cutoff) ? r.cutoff.toFixed(3) : 'none'}`,
                ...missed.map((id) => `   missed  ${fmt(id)}`),
                ...wrong.map((id) => `   wrong   ${fmt(id)}`),
            ].join('\n');
        })
        .join('\n');
}
