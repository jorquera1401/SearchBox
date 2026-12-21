// Final candidate of the text-format experiments, as a self-contained drop-in
// for embeddingText in src/offscreen/vectorCache.ts, scored on tune and holdout
// against the shipped text. Cutoff params were chosen on tune (text-grid) and
// are not re-tuned here.

import { expect, it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { evaluateRobust, formatRobust, loadDataset, type PipelineOptions } from '../harness';
import { MODEL_ID, PREFIXES, TEXTS } from './text-lib';

// ---- drop-in ----

/** Host labels that are never the site's name. */
const GENERIC_HOST_LABELS = new Set(['www', 'com', 'org', 'net', 'co', 'gob', 'gov', 'edu', 'ac', 'app', 'm']);
const PATH_STOPWORDS = new Set(['html', 'htm', 'php', 'aspx', 'index', 'edit', 'watch', 'view', 'www', 'en', 'es', 'us', 'cl', 'dp', 'gz']);
const MAX_PATH_WORDS = 4;

const squash = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * "{title}, {host words}, {path words}". Host words are the hostname without
 * www, TLD or dots ("docs google", "articulo mercadolibre"): a raw hostname
 * tokenises into fragments like ".com" that pull every tab of a site together. The title loses unread
 * counters and a trailing segment that only restates the site (" - YouTube",
 * " | LinkedIn"), which otherwise make short titles match everything. Path
 * words are slugs only: anything with a digit, IDs and file extensions dropped.
 */
export function embeddingText(title: string | undefined, url: string | undefined): string {
    let host = '';
    let path = '';
    try {
        const parsed = new URL(url || '');
        host = parsed.hostname.replace(/^www\./, '');
        path = decodeURIComponent(parsed.pathname);
    } catch {
        // chrome://, about:blank, malformed escapes: title only.
    }

    const labels = host.split('.');
    if (labels.length > 1) labels.pop();
    const hostWords = labels.filter((l) => l && !GENERIC_HOST_LABELS.has(l) && !/^\d+$/.test(l));

    let text = (title || '').replace(/\(\d+\+?\)/g, ' ').replace(/\s+/g, ' ').trim();
    const parts = text.split(/\s+[|\-–—·]\s+/);
    if (parts.length > 1) {
        const last = squash(parts[parts.length - 1]);
        const isSite = last && (squash(host).includes(last) || hostWords.some((w) => w.length >= 3 && last.includes(squash(w))));
        if (isSite) parts.pop();
        text = parts.join(' - ');
    }

    const words: string[] = [];
    for (const token of path.split(/[\/\-_.+,;=~]+/)) {
        if (words.length >= MAX_PATH_WORDS) break;
        if (!/^\p{L}{3,20}$/u.test(token) || PATH_STOPWORDS.has(token.toLowerCase())) continue;
        if ((token.match(/\p{Ll}\p{Lu}/gu) || []).length > 1) continue; // random IDs: aBcDeF
        if (token.length > 6 && !/[aeiouáéíóú]/i.test(token)) continue; // consonant soup
        const word = token.toLowerCase();
        if (!words.includes(word)) words.push(word);
    }

    return [text.slice(0, 200), hostWords.join(' '), words.join(' ')].filter(Boolean).join(', ');
}

// ---- evaluation ----

const opts = (embedText: PipelineOptions['embedText'], margin: number, minSpread: number): PipelineOptions => ({
    modelId: MODEL_ID,
    queryPrefix: PREFIXES.qp.q,
    passagePrefix: PREFIXES.qp.p,
    embedText,
    cutoff: (ranked) => computeCutoff(ranked, { margin, minSpread }),
});

it('drop-in matches the evaluated variant', () => {
    const d = loadDataset();
    for (const t of d.tabs) expect(embeddingText(t.title, t.url)).toBe(TEXTS.cleanHostPath4Comma(t.title, t.url));
    expect(embeddingText('New Tab', 'chrome://newtab/')).toBe('New Tab, newtab');
    expect(embeddingText(undefined, undefined)).toBe('');
});

it('final candidate vs shipped, tune and holdout', async () => {
    const d = loadDataset();
    const configs: [string, PipelineOptions][] = [
        ['shipped text, shipped cutoff', opts(TEXTS.base, 0.015, 0.018)],
        ['shipped text, tune-best cutoff (m .006 s .06)', opts(TEXTS.base, 0.006, 0.06)],
        ['final text, shipped cutoff', opts(embeddingText, 0.015, 0.018)],
        ['final text, tune-best cutoff (m .006 s .05)', opts(embeddingText, 0.006, 0.05)],
    ];
    for (const split of ['tune', 'holdout'] as const) {
        for (const [label, o] of configs) {
            const r = await evaluateRobust(d, o, split);
            console.log(formatRobust(`${label} / ${split}`, r));
            console.log(`SUMMARY ${split.padEnd(7)} ${label.padEnd(46)} rawMRR ${(r.full.overall.rawMrr * 100).toFixed(1)} robust ${(r.score * 100).toFixed(1)}`);
        }
    }
});
