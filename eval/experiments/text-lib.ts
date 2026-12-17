// Shared helpers for the text-format experiments: candidate embeddingText
// variants and a cutoff grid search. Everything is derived from title + url only.

import { computeCutoff } from '../../src/offscreen/relevance';
import { evaluate, evaluateRobust, type Dataset, type PipelineOptions } from '../harness';

export const MODEL_ID = 'Xenova/multilingual-e5-small';

// --- URL parts ---

const GENERIC_LABELS = new Set(['www', 'com', 'org', 'net', 'co', 'gob', 'gov', 'edu', 'ac', 'app', 'm']);

export function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return '';
    }
}

/** Host labels minus the TLD and generic ones: "articulo.mercadolibre.cl" -> ["articulo", "mercadolibre"]. */
export function hostWords(url: string): string[] {
    const host = hostOf(url);
    if (!host) return [];
    const labels = host.split('.');
    if (labels.length > 1) labels.pop(); // TLD
    return labels.filter((l) => !GENERIC_LABELS.has(l) && !/^\d+$/.test(l));
}

/** The registrable name: "articulo.mercadolibre.cl" -> "mercadolibre", "docs.google.com" -> "google". */
export function brandOf(url: string): string {
    const words = hostWords(url);
    return words[words.length - 1] || '';
}

const PATH_STOP = new Set(['html', 'htm', 'php', 'aspx', 'index', 'edit', 'watch', 'view', 'www', 'en', 'es', 'us', 'cl', 'u', 'd', 'r', 'c', 'dp', 'gz']);

/** Readable words from the path: letters-only tokens, no IDs, hashes or numbers. */
export function pathWords(url: string, max = 8): string[] {
    let path = '';
    try {
        path = decodeURIComponent(new URL(url).pathname);
    } catch {
        return [];
    }
    const out: string[] = [];
    for (const tok of path.split(/[\/\-_.+,;=~]+/)) {
        if (!/^\p{L}{3,20}$/u.test(tok)) continue; // drops anything with digits
        if (PATH_STOP.has(tok.toLowerCase())) continue;
        // Random-looking IDs: several lower->upper case switches.
        if ((tok.match(/\p{Ll}\p{Lu}/gu) || []).length > 1) continue;
        // Consonant soup: no vowel in a long token.
        if (tok.length > 6 && !/[aeiouáéíóú]/i.test(tok)) continue;
        const lower = tok.toLowerCase();
        if (!out.includes(lower)) out.push(lower);
        if (out.length >= max) break;
    }
    return out;
}

// --- Title cleanup ---

const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** "(5) Feed" -> "Feed", "Inbox (12)" -> "Inbox". */
export function stripCounters(title: string): string {
    return title.replace(/\(\d+\+?\)/g, ' ').replace(/\s+/g, ' ').trim();
}

const SEPARATOR = /\s+[|\-–—·]\s+/;

function segmentMatchesSite(segment: string, url: string): boolean {
    const seg = fold(segment);
    if (!seg) return false;
    const host = fold(hostOf(url));
    if (host.includes(seg)) return true;
    return hostWords(url).some((w) => w.length >= 3 && seg.includes(fold(w)));
}

/**
 * Drops title segments that only restate the site: " - YouTube", " | LinkedIn",
 * "...". A segment is the site name when it contains a host label or is
 * contained in the host. Only the last segment: leading ones are too often the
 * subject ("chrome.offscreen | API | ...", "Colo-Colo | Sitio Oficial").
 */
export function stripSiteName(title: string, url: string): string {
    const parts = title.split(SEPARATOR);
    if (parts.length < 2) return title.trim();
    if (segmentMatchesSite(parts[parts.length - 1], url)) parts.pop();
    return parts.join(' - ').trim();
}

export const clean = (title: string, url: string) => stripSiteName(stripCounters(title), url);

// --- Variants ---

export type TextFn = (title: string, url: string) => string;

export const TEXTS: Record<string, TextFn> = {
    // Shipped.
    base: (t, u) => `${t.slice(0, 200)} ${hostOf(u)}`.trim(),
    titleOnly: (t) => t.slice(0, 200),
    titleBrand: (t, u) => `${t.slice(0, 200)} ${brandOf(u)}`.trim(),
    titleHostWords: (t, u) => `${t.slice(0, 200)} ${hostWords(u).join(' ')}`.trim(),
    titleHostPath: (t, u) => `${t.slice(0, 200)} ${hostOf(u)} ${pathWords(u).join(' ')}`.trim(),
    countersHost: (t, u) => `${stripCounters(t).slice(0, 200)} ${hostOf(u)}`.trim(),
    cleanOnly: (t, u) => clean(t, u).slice(0, 200),
    cleanHost: (t, u) => `${clean(t, u).slice(0, 200)} ${hostOf(u)}`.trim(),
    cleanBrand: (t, u) => `${clean(t, u).slice(0, 200)} ${brandOf(u)}`.trim(),
    cleanHostWords: (t, u) => `${clean(t, u).slice(0, 200)} ${hostWords(u).join(' ')}`.trim(),
    cleanParenBrand: (t, u) => {
        const b = brandOf(u);
        return b ? `${clean(t, u).slice(0, 200)} (${b})` : clean(t, u).slice(0, 200);
    },
    cleanSitio: (t, u) => {
        const b = hostWords(u).join(' ');
        return b ? `${clean(t, u).slice(0, 200)}. Sitio: ${b}` : clean(t, u).slice(0, 200);
    },
    cleanHostPath: (t, u) => `${clean(t, u).slice(0, 200)} ${hostWords(u).join(' ')} ${pathWords(u).join(' ')}`.trim(),
    title100Host: (t, u) => `${t.slice(0, 100)} ${hostOf(u)}`.trim(),
    titleHostWordsPath: (t, u) => `${t.slice(0, 200)} ${hostWords(u).join(' ')} ${pathWords(u).join(' ')}`.trim(),
    cleanBrandPath: (t, u) => `${clean(t, u).slice(0, 200)} ${brandOf(u)} ${pathWords(u).join(' ')}`.trim(),
    // Path words already in the title add nothing but weight.
    cleanHostPathNew: (t, u) => {
        const title = clean(t, u).slice(0, 200);
        const have = fold2(title);
        const extra = pathWords(u).filter((w) => !have.includes(fold2(w)));
        return `${title} ${hostWords(u).join(' ')} ${extra.join(' ')}`.trim();
    },
    cleanHostPath4: (t, u) => `${clean(t, u).slice(0, 200)} ${hostWords(u).join(' ')} ${pathWords(u, 4).join(' ')}`.trim(),
    cleanHostPath12: (t, u) => `${clean(t, u).slice(0, 200)} ${hostWords(u).join(' ')} ${pathWords(u, 12).join(' ')}`.trim(),
    hostFirstPath: (t, u) => `${hostWords(u).join(' ')}: ${clean(t, u).slice(0, 200)} ${pathWords(u).join(' ')}`.trim(),
    cleanPipeHostPath: (t, u) => {
        const rest = [...hostWords(u), ...pathWords(u)].join(' ');
        return rest ? `${clean(t, u).slice(0, 200)} | ${rest}` : clean(t, u).slice(0, 200);
    },
    cleanBrandPath4: (t, u) => `${clean(t, u).slice(0, 200)} ${brandOf(u)} ${pathWords(u, 4).join(' ')}`.trim(),
    cleanDotBrandPath: (t, u) => `${clean(t, u).split(' - ').join('. ').slice(0, 200)} ${brandOf(u)} ${pathWords(u).join(' ')}`.trim(),
    titleBrandPath: (t, u) => `${t.slice(0, 200)} ${brandOf(u)} ${pathWords(u).join(' ')}`.trim(),
    countersBrandPath: (t, u) => `${stripCounters(t).slice(0, 200)} ${brandOf(u)} ${pathWords(u).join(' ')}`.trim(),
    cleanBrandPathComma: (t, u) => [clean(t, u).slice(0, 200), brandOf(u), pathWords(u).join(' ')].filter(Boolean).join(', '),
    cleanBrandPath4Comma: (t, u) => [clean(t, u).slice(0, 200), brandOf(u), pathWords(u, 4).join(' ')].filter(Boolean).join(', '),
    cleanHostPathComma: (t, u) => [clean(t, u).slice(0, 200), hostWords(u).join(' '), pathWords(u).join(' ')].filter(Boolean).join(', '),
    cleanHostPath4Comma: (t, u) => [clean(t, u).slice(0, 200), hostWords(u).join(' '), pathWords(u, 4).join(' ')].filter(Boolean).join(', '),
    titleBrandPathComma: (t, u) => [t.slice(0, 200), brandOf(u), pathWords(u).join(' ')].filter(Boolean).join(', '),
    cleanBrandComma: (t, u) => [clean(t, u).slice(0, 200), brandOf(u)].filter(Boolean).join(', '),
    cleanCommaAll: (t, u) => [clean(t, u).split(' - ').join(', ').slice(0, 200), brandOf(u), pathWords(u).join(' ')].filter(Boolean).join(', '),
    titleBrandPath4Comma: (t, u) => [t.slice(0, 200), brandOf(u), pathWords(u, 4).join(' ')].filter(Boolean).join(', '),
    countersBrandPath4Comma: (t, u) => [stripCounters(t).slice(0, 200), brandOf(u), pathWords(u, 4).join(' ')].filter(Boolean).join(', '),
    cleanBrand4CommaNoPath: (t, u) => [clean(t, u).slice(0, 200), brandOf(u)].filter(Boolean).join(', '),
    countersHostWordsPath: (t, u) => `${stripCounters(t).slice(0, 200)} ${hostWords(u).join(' ')} ${pathWords(u).join(' ')}`.trim(),
};

const fold2 = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

export const PREFIXES: Record<string, { q: string; p: string }> = {
    qp: { q: 'query: ', p: 'passage: ' },
    qq: { q: 'query: ', p: 'query: ' },
    none: { q: '', p: '' },
};

// --- Cutoff grid ---

export const MARGINS = [0.003, 0.006, 0.009, 0.012, 0.015, 0.018, 0.022, 0.027, 0.033, 0.04];
export const SPREADS = [0.014, 0.018, 0.022, 0.027, 0.033, 0.04, 0.05, 0.06, 0.07, 0.08, 0.1];

export function options(text: TextFn, prefix: { q: string; p: string }, margin: number, minSpread: number): PipelineOptions {
    return {
        modelId: MODEL_ID,
        queryPrefix: prefix.q,
        passagePrefix: prefix.p,
        embedText: text,
        cutoff: (ranked) => computeCutoff(ranked, { margin, minSpread }),
    };
}

/** Lowercased queries are emulated by lowercasing the dataset's queries. */
export function lowerDataset(d: Dataset): Dataset {
    return { ...d, queries: d.queries.map((q) => ({ ...q, q: q.q.toLowerCase() })) };
}

export interface VariantResult {
    name: string;
    rawMrr: number;
    rawByKind: Record<string, number>;
    bestScore: number;
    margin: number;
    minSpread: number;
    shippedScore: number;
    /** At the best config, full tab set: mean F1 over concept+crosslingual+broad, and share of queries where the semantic pass admitted anything. */
    semanticF1: number;
    semanticActive: number;
}

export async function scoreVariant(name: string, dataset: Dataset, text: TextFn, prefix: { q: string; p: string }, split: 'tune' | 'holdout' = 'tune', grid = true): Promise<VariantResult> {
    const full = await evaluate(dataset, options(text, prefix, 0.015, 0.018), split);
    const rawByKind: Record<string, number> = {};
    for (const [k, m] of Object.entries(full.byKind)) rawByKind[k] = m.rawMrr;
    const shipped = (await evaluateRobust(dataset, options(text, prefix, 0.015, 0.018), split)).score;

    let best = { score: -1, margin: 0, minSpread: 0 };
    if (grid) {
        for (const margin of MARGINS) {
            for (const minSpread of SPREADS) {
                const r = await evaluateRobust(dataset, options(text, prefix, margin, minSpread), split);
                if (r.score > best.score) best = { score: r.score, margin, minSpread };
            }
        }
    }
    const at = await evaluate(dataset, options(text, prefix, best.margin || 0.015, best.minSpread || 0.018), split);
    const sem = at.results.filter((r) => ['concept', 'crosslingual', 'broad'].includes(r.query.kind));
    const semanticF1 = sem.reduce((a, r) => a + r.f1, 0) / sem.length;
    const withVec = at.results.filter((r) => r.ranked.length > 0);
    const semanticActive = withVec.filter((r) => Number.isFinite(r.cutoff)).length / withVec.length;
    return { name, rawMrr: full.overall.rawMrr, rawByKind, bestScore: best.score, margin: best.margin, minSpread: best.minSpread, shippedScore: shipped, semanticF1, semanticActive };
}

const pct = (x: number) => (x * 100).toFixed(1).padStart(5);

export function formatRow(r: VariantResult): string {
    const kinds = ['concept', 'crosslingual', 'entity', 'literal', 'typo', 'partial', 'broad'];
    return `${r.name.padEnd(28)} raw ${pct(r.rawMrr)} | ${kinds.map((k) => `${k.slice(0, 5)} ${pct(r.rawByKind[k] ?? 0)}`).join(' ')} | robust@shipped ${pct(r.shippedScore)} | best ${pct(r.bestScore)} (m ${r.margin} s ${r.minSpread}) semF1 ${pct(r.semanticF1)} active ${pct(r.semanticActive)}`;
}
