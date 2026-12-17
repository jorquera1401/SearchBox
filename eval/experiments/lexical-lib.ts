// Lexical side of search: typo tolerance, word-start matching, a lexical score
// and its fusion with the semantic ranking. Pure TS, no chrome/DOM, so the
// winner can be dropped into src/content/search.ts as is.
//
// Also a copy of the harness's evaluate()/evaluateRobust() that takes the
// keyword + merge step as a parameter. Metric code is copied verbatim from
// eval/harness.ts so numbers stay comparable with the baseline.

import type { RankedTab, TabData } from '../../src/shared/messages';
import {
    getEmbedder,
    int8RoundTrip,
    sampleTabs,
    ROBUST_SEEDS,
    ROBUST_SIZES,
    type Dataset,
    type DatasetQuery,
    type Metrics,
    type PipelineOptions,
    type QueryResult,
    type Report,
    type RobustReport,
} from '../harness';

// ---------------------------------------------------------------------------
// Lexical matching
// ---------------------------------------------------------------------------

export function fold(text: string): string {
    return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** Word tokens; camelCase is split first so "MercadoLibre" also yields "libre". */
export function tokenize(text: string): string[] {
    const split = text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
    return fold(split).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * Optimal-string-alignment distance <= 1: one insertion, deletion,
 * substitution or adjacent transposition. Linear, no matrix.
 */
export function withinOneEdit(a: string, b: string): boolean {
    if (a === b) return true;
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > 1) return false;

    let i = 0;
    while (i < la && i < lb && a[i] === b[i]) i++;
    if (la === lb) {
        // substitution
        if (a.slice(i + 1) === b.slice(i + 1)) return true;
        // transposition
        return i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
    }
    // insertion / deletion
    return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

export interface LexicalOptions {
    /** Shortest query word that may match with one edit. Infinity disables fuzzy. */
    fuzzyMinLen: number;
    /** Also compare against token prefixes, for typos in a half-typed word. */
    fuzzyPrefix: boolean;
    /** Shortest word that may match with one edit when the query has several words (default fuzzyMinLen). */
    fuzzyMinLenMultiword?: number;
    /** Fuzzy against title + hostname tokens only (true), or also URL path/query tokens. */
    fuzzyHostOnly?: boolean;
    /** Fuzzy-expand a word only when no open tab contains it literally. */
    fuzzyOnlyIfNoExact: boolean;
    /** Mid-word substring matches accepted only for words at least this long (0 = always). */
    midWordMinLen: number;
    /** Mid-word substring matches inside the URL accepted? (title mid-word always follows midWordMinLen) */
    midWordInUrl: boolean;
}

export const BASELINE_LEX: LexicalOptions = {
    fuzzyMinLen: Infinity,
    fuzzyPrefix: false,
    fuzzyOnlyIfNoExact: false,
    midWordMinLen: 0,
    midWordInUrl: true,
};

export interface LexicalMatch {
    tab: TabData;
    /** 0..1, mean over query words. */
    score: number;
    /** Every word matched literally (substring), no fuzzy word. */
    literal: boolean;
    /** Some word matched a whole token exactly. */
    wholeToken: boolean;
}

// Per-word evidence levels.
const EXACT_TOKEN = 1;
const TOKEN_PREFIX = 0.9;
const MID_WORD = 0.5;
const FUZZY = 0.4;
const URL_FACTOR = 0.8;

interface Prepared {
    tab: TabData;
    haystack: string; // folded title + ' ' + url, as the shipped filter
    title: string; // folded title
    titleTokens: string[];
    urlTokens: string[];
    hostTokens: string[];
}

function hostOf(url: string): string {
    const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url);
    return m ? m[1] : '';
}

function prepare(tab: TabData): Prepared {
    const title = tab.title || '';
    const url = tab.url || '';
    return {
        tab,
        haystack: fold(`${title} ${url}`),
        title: fold(title),
        titleTokens: tokenize(title),
        urlTokens: tokenize(url),
        hostTokens: tokenize(hostOf(url)),
    };
}

function tokenLevel(word: string, tokens: string[]): number {
    let best = 0;
    for (const t of tokens) {
        if (t === word) return EXACT_TOKEN;
        if (best < TOKEN_PREFIX && t.startsWith(word)) best = TOKEN_PREFIX;
    }
    return best;
}

function fuzzyHit(word: string, tokens: string[], prefix: boolean): boolean {
    const n = word.length;
    for (const t of tokens) {
        if (Math.abs(t.length - n) <= 1 && withinOneEdit(word, t)) return true;
        if (prefix && t.length > n) {
            // A typo in a word still being typed: compare with the token's
            // prefixes of length n-1..n+1.
            for (let k = n - 1; k <= n + 1 && k <= t.length; k++) {
                if (withinOneEdit(word, t.slice(0, k))) return true;
            }
        }
    }
    return false;
}

/** Literal evidence for one word in one tab, 0 if none. */
function literalLevel(word: string, p: Prepared, opts: LexicalOptions): number {
    if (!p.haystack.includes(word)) return 0;
    // Words with punctuation ("notion.so", "1:18") are matched as typed.
    if (/[^\p{L}\p{N}]/u.test(word)) return TOKEN_PREFIX;

    const t = tokenLevel(word, p.titleTokens);
    if (t > 0) return t;
    const u = tokenLevel(word, p.urlTokens);
    if (u > 0) return u * URL_FACTOR;

    if (word.length < opts.midWordMinLen) return 0;
    if (p.title.includes(word)) return MID_WORD;
    return opts.midWordInUrl ? MID_WORD * URL_FACTOR : 0;
}

export function lexicalSearch(tabs: TabData[], query: string, opts: LexicalOptions): LexicalMatch[] {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (words.length === 0) return tabs.map((tab) => ({ tab, score: 0, literal: true, wholeToken: false }));

    const prepared = tabs.map(prepare);
    const levels = prepared.map(() => new Array<number>(words.length).fill(0));
    const fuzzyWord = new Array<boolean>(words.length).fill(false);
    const fuzzyTab = prepared.map(() => false);
    const minLen = words.length > 1 ? (opts.fuzzyMinLenMultiword ?? opts.fuzzyMinLen) : opts.fuzzyMinLen;

    words.forEach((word, w) => {
        let anyLiteral = false;
        prepared.forEach((p, i) => {
            const level = literalLevel(word, p, opts);
            levels[i][w] = level;
            if (level > 0) anyLiteral = true;
        });

        const allowFuzzy = word.length >= minLen && !(opts.fuzzyOnlyIfNoExact && anyLiteral);
        if (!allowFuzzy) return;
        prepared.forEach((p, i) => {
            if (levels[i][w] > 0) return;
            if (fuzzyHit(word, p.titleTokens, opts.fuzzyPrefix)) {
                levels[i][w] = FUZZY;
                fuzzyWord[w] = true;
                fuzzyTab[i] = true;
            } else if (fuzzyHit(word, opts.fuzzyHostOnly ? p.hostTokens : p.urlTokens, opts.fuzzyPrefix)) {
                levels[i][w] = FUZZY * URL_FACTOR;
                fuzzyWord[w] = true;
                fuzzyTab[i] = true;
            }
        });
    });

    const out: LexicalMatch[] = [];
    prepared.forEach((p, i) => {
        const l = levels[i];
        if (l.some((x) => x === 0)) return;
        const score = l.reduce((a, b) => a + b, 0) / l.length;
        const literal = !fuzzyTab[i];
        const wholeToken = l.some((x) => x === EXACT_TOKEN || x === EXACT_TOKEN * URL_FACTOR);
        out.push({ tab: p.tab, score, literal, wholeToken });
    });
    // Stable: ties keep tab order (recency in the extension).
    return out.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// Fusion
// ---------------------------------------------------------------------------

export type MergeStrategy =
    /** Shipped: model orders everything; lexical matches always included. */
    | { kind: 'model' }
    /** Lexical matches with score >= strong go first (by lexical score, then model), then the model's list. */
    | { kind: 'tiered'; strong: number }
    /** Reciprocal rank fusion over lexical rank and model rank; inclusion as shipped. */
    | { kind: 'rrf'; k: number; lexWeight: number };

export interface FusionOptions {
    strategy: MergeStrategy;
    /**
     * When some tab matches strongly, semantic-only tabs need this much more
     * than the cutoff. 0 = as shipped.
     */
    semanticPenaltyWhenLexical: number;
    /** Lexical score a match needs to trigger the penalty above. */
    penaltyTrigger: number;
    /** Fuzzy matches included unconditionally (true) or only when also above the semantic cutoff. */
    fuzzyAlwaysShown: boolean;
    /** Fuzzy matches also trigger the semantic gate. */
    triggerFuzzy?: boolean;
    /** Literal matches only trigger when no query word matched a whole token (i.e. a partial word). */
    triggerPartialOnly?: boolean;
    /**
     * How semantic-only tabs are gated once the trigger fires:
     * penalty = cutoff + semanticPenaltyWhenLexical;
     * beatLexical = must outscore the best-scoring triggering lexical match;
     * topK = must also rank within the model's top `k`.
     */
    gate?: { kind: 'penalty' } | { kind: 'beatLexical' } | { kind: 'topK'; k: number };
}

export function mergeLexical(
    tabs: TabData[],
    lex: LexicalMatch[],
    ranked: RankedTab[],
    cutoff: number,
    fo: FusionOptions
): TabData[] {
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    const lexById = new Map(lex.map((m, i) => [m.tab.id, { ...m, rank: i }]));
    const semRank = new Map(ranked.map((r, i) => [r.id, i]));

    const triggers = lex.filter(
        (m) =>
            m.literal
                ? m.score >= fo.penaltyTrigger && !(fo.triggerPartialOnly && m.wholeToken)
                : !!fo.triggerFuzzy
    );
    const hasStrong = triggers.length > 0;
    const scoreOf = new Map(ranked.map((r) => [r.id, r.score]));
    const gate = fo.gate ?? { kind: 'penalty' };
    let bar = cutoff;
    let maxRank = Infinity;
    if (hasStrong) {
        if (gate.kind === 'penalty') bar = cutoff + fo.semanticPenaltyWhenLexical;
        else if (gate.kind === 'beatLexical')
            bar = Math.max(cutoff, ...triggers.map((m) => (scoreOf.get(m.tab.id) ?? -Infinity) + 1e-9));
        else maxRank = gate.k;
    }

    const isIncludedLex = (id: number) => {
        const m = lexById.get(id);
        if (!m) return false;
        return m.literal || fo.fuzzyAlwaysShown;
    };

    const candidates: number[] = [];
    const seen = new Set<number>();
    for (const { id, score } of ranked) {
        if (seen.has(id) || !byId.has(id)) continue;
        const semanticOk = score >= bar && (semRank.get(id) ?? Infinity) < maxRank;
        if (semanticOk || isIncludedLex(id) || (lexById.has(id) && score >= cutoff)) {
            candidates.push(id);
            seen.add(id);
        }
    }
    for (const m of lex) {
        if (seen.has(m.tab.id) || !isIncludedLex(m.tab.id)) continue;
        candidates.push(m.tab.id);
        seen.add(m.tab.id);
    }

    const s = fo.strategy;
    if (s.kind === 'model') return candidates.map((id) => byId.get(id)!);

    const modelPos = new Map(candidates.map((id, i) => [id, i]));
    if (s.kind === 'tiered') {
        const strong = candidates.filter((id) => (lexById.get(id)?.score ?? 0) >= s.strong);
        strong.sort((a, b) => lexById.get(b)!.score - lexById.get(a)!.score || modelPos.get(a)! - modelPos.get(b)!);
        const strongSet = new Set(strong);
        const rest = candidates.filter((id) => !strongSet.has(id));
        return [...strong, ...rest].map((id) => byId.get(id)!);
    }

    // rrf
    const fused = (id: number) => {
        const lr = lexById.get(id)?.rank;
        const sr = semRank.get(id);
        return (lr === undefined ? 0 : s.lexWeight / (s.k + lr + 1)) + (sr === undefined ? 0 : 1 / (s.k + sr + 1));
    };
    return [...candidates].sort((a, b) => fused(b) - fused(a) || modelPos.get(a)! - modelPos.get(b)!).map((id) => byId.get(id)!);
}

export interface SearchConfig {
    lex: LexicalOptions;
    fusion: FusionOptions;
}

// ---------------------------------------------------------------------------
// Evaluation (copied from eval/harness.ts; only the keyword+merge step differs)
// ---------------------------------------------------------------------------

const MIN_SEMANTIC_QUERY = 3;
const MAX_RESULTS = 10;

function dot(a: Float32Array, b: Float32Array): number {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
    return sum;
}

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

export interface SearchStep {
    /** The instant pass: what renders before (or without) the model. */
    keyword(tabs: TabData[], query: string): TabData[];
    /** The semantic pass. */
    merge(tabs: TabData[], keywordResults: TabData[], ranked: RankedTab[], cutoff: number, query: string): TabData[];
}

export function stepFor(config: SearchConfig): SearchStep {
    // The keyword list is recomputed in merge with scores; keyword() is the instant list.
    return {
        keyword: (tabs, query) => lexicalSearch(tabs, query, config.lex)
            .filter((m) => m.literal || config.fusion.fuzzyAlwaysShown)
            .map((m) => m.tab),
        merge: (tabs, _kw, ranked, cutoff, query) =>
            mergeLexical(tabs, lexicalSearch(tabs, query, config.lex), ranked, cutoff, config.fusion),
    };
}

export async function evaluateWith(
    dataset: Dataset,
    options: PipelineOptions,
    step: SearchStep,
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
        const keyword = step.keyword(tabs, text);
        const queryVec = vectorFor.get(query.id);

        if (!queryVec) {
            const shown = keyword.slice(0, MAX_RESULTS).map((t) => t.id);
            return scoreQuery(query, shown, [], Infinity);
        }

        const ranked: RankedTab[] = tabs
            .map((tab, i) => ({ id: tab.id, score: dot(queryVec, tabVectors[i]) }))
            .sort((a, b) => b.score - a.score);
        const cutoff = options.cutoff(ranked);
        const shown = step
            .merge(tabs, keyword, ranked, cutoff, text)
            .slice(0, MAX_RESULTS)
            .map((t) => t.id);

        return scoreQuery(query, shown, ranked, cutoff);
    });

    const kinds = [...new Set(results.map((r) => r.query.kind))].sort();
    const byKind: Record<string, Metrics> = {};
    for (const kind of kinds) byKind[kind] = aggregate(results.filter((r) => r.query.kind === kind));

    return { overall: aggregate(results), byKind, results };
}

export async function evaluateRobustWith(
    dataset: Dataset,
    options: PipelineOptions,
    step: SearchStep,
    split: 'tune' | 'holdout' | 'all' = 'tune'
): Promise<RobustReport> {
    const full = await evaluateWith(dataset, options, step, split);
    const bySize: Record<number, number> = {};
    const nomatchCleanBySize: Record<number, number> = {};
    const scores = [full.overall.f1];

    for (const size of ROBUST_SIZES) {
        if (size >= dataset.tabs.length) continue;
        let f1 = 0;
        let clean = 0;
        for (const seed of ROBUST_SEEDS) {
            const report = await evaluateWith(sampleTabs(dataset, size, seed), options, step, split);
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

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const KINDS = ['broad', 'concept', 'crosslingual', 'entity', 'literal', 'nomatch', 'partial', 'typo'];

export function line(label: string, r: RobustReport): string {
    const k = KINDS.map((kind) => {
        const m = r.full.byKind[kind];
        return m ? (m.f1 * 100).toFixed(1).padStart(5) : '   - ';
    }).join(' ');
    const sizes = Object.values(r.bySize).map((x) => (x * 100).toFixed(1).padStart(5)).join(' ');
    return `${label.padEnd(40)} ${(r.score * 100).toFixed(1).padStart(5)} | ${(r.full.overall.f1 * 100).toFixed(1).padStart(5)} ${sizes} | ${(r.full.overall.mrr * 100).toFixed(1).padStart(5)} | ${k}`;
}

export const HEADER = `${'config'.padEnd(40)} robust |  full    12    25    50 |   MRR | ${KINDS.map((k) => k.slice(0, 5).padStart(5)).join(' ')}`;
