// LRU cache of tab embeddings, persisted to chrome.storage.local.
//
// Vectors are L2-normalised, so components sit in [-1, 1] and can be stored as
// int8 (~512 B of base64) rather than a JSON float array (~7 KB). The rounding
// error is far below the gap between a relevant and an irrelevant tab.

import { logger } from '../shared/logger';

export const EMBEDDING_DIM = 384;

const MAX_ENTRIES = 1000;
const STORAGE_PREFIX = 'tabwind-vector-cache:';
// Bump when embeddingText changes: cacheKey is title+url, so without this the
// stored vectors would still match their key while being computed from
// different text — stale in a way nothing else would catch.
const TEXT_VERSION = 'v3';
const PERSIST_DEBOUNCE_MS = 5000;

/**
 * Includes the title so a renamed tab is re-embedded. NUL separates the parts
 * because neither can contain it. Keep it an escape: a literal NUL byte in the
 * source makes git treat this file as binary and hide its diffs.
 */
export function cacheKey(title: string | undefined, url: string | undefined): string {
    return `${url || ''}\u0000${title || ''}`;
}

/** Host labels that are never the site's name. */
const GENERIC_HOST_LABELS = new Set(['www', 'com', 'org', 'net', 'co', 'gob', 'gov', 'edu', 'ac', 'app', 'm']);
const PATH_STOPWORDS = new Set(['html', 'htm', 'php', 'aspx', 'index', 'edit', 'watch', 'view', 'www', 'en', 'es', 'us', 'cl', 'dp', 'gz']);
const MAX_PATH_WORDS = 4;

const squash = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * "{title}, {host words}, {path words}", e.g. "Facturación 2026, docs google,
 * spreadsheets". Chosen by eval/ (raw MRR 64.8 -> 80.7 over plain title+host):
 *
 * - Host words are the hostname without www, TLD or dots. A raw hostname
 *   tokenises into fragments like ".com" that pull every tab of a site
 *   together and turn short titles into hubs that match any query.
 * - The title loses unread counters and a trailing segment that only restates
 *   the site (" - YouTube", " | LinkedIn"). Never a leading one: in
 *   "Colo-Colo | Sitio Oficial" that is the subject.
 * - Path words are slugs only: anything with a digit, IDs and file extensions
 *   are dropped. Four at most; more dilutes the title.
 */
export function embeddingText(title: string | undefined, url: string | undefined): string {
    let host = '';
    let path = '';
    try {
        const parsed = new URL(url || '');
        // about:blank would otherwise contribute "blank" as a path word.
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            host = parsed.hostname.replace(/^www\./, '');
            path = decodeURIComponent(parsed.pathname);
        }
    } catch {
        // Malformed URLs or escapes: title only.
    }

    const labels = host.split('.');
    if (labels.length > 1) labels.pop();
    const hostWords = labels.filter((l) => l && !GENERIC_HOST_LABELS.has(l) && !/^\d+$/.test(l));

    let text = (title || '').replace(/\(\d+\+?\)/g, ' ').replace(/\s+/g, ' ').trim();
    const parts = text.split(/\s+[|\-–—·]\s+/);
    if (parts.length > 1) {
        const last = squash(parts[parts.length - 1]);
        const isSite =
            last &&
            (squash(host).includes(last) || hostWords.some((w) => w.length >= 3 && last.includes(squash(w))));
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

/** Cosine similarity, valid because the stored vectors are normalised. */
export function dot(a: Float32Array, b: Float32Array): number {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
    return sum;
}

function encode(vec: Float32Array): string {
    const bytes = new Uint8Array(vec.length);
    for (let i = 0; i < vec.length; i++) {
        // Clamp first: normalisation is inexact and a stray 1.0001 would wrap.
        const q = Math.round(Math.max(-1, Math.min(1, vec[i])) * 127);
        bytes[i] = q < 0 ? q + 256 : q;
    }
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
}

function decode(b64: string): Float32Array | null {
    try {
        const binary = atob(b64);
        if (binary.length !== EMBEDDING_DIM) return null;
        const vec = new Float32Array(EMBEDDING_DIM);
        for (let i = 0; i < binary.length; i++) {
            const byte = binary.charCodeAt(i);
            vec[i] = (byte > 127 ? byte - 256 : byte) / 127;
        }
        return vec;
    } catch {
        return null;
    }
}

class VectorCache {
    // Insertion order is what makes the LRU eviction work.
    private entries = new Map<string, Float32Array>();
    private loaded = false;
    private persistTimer: ReturnType<typeof setTimeout> | null = null;
    private dirty = false;
    private storageKey = `${STORAGE_PREFIX}unset`;

    /** @param modelId Namespaces the cache, so switching models starts clean. */
    async load(modelId: string): Promise<void> {
        if (this.loaded) return;
        this.loaded = true;
        this.storageKey = `${STORAGE_PREFIX}${modelId}@${TEXT_VERSION}`;

        try {
            const all = await chrome.storage.local.get(null);
            const stale = Object.keys(all).filter(
                (k) => k.startsWith(STORAGE_PREFIX) && k !== this.storageKey
            );
            if (stale.length > 0) {
                await chrome.storage.local.remove(stale);
                logger.log(`Tab Wind: Dropped ${stale.length} stale vector cache(s)`);
            }

            const raw = all[this.storageKey] as Record<string, string> | undefined;
            if (!raw) return;

            for (const [key, b64] of Object.entries(raw)) {
                const vec = decode(b64);
                if (vec) this.entries.set(key, vec);
            }
            logger.log(`Tab Wind: Loaded ${this.entries.size} cached vectors`);
        } catch (e) {
            logger.warn('Tab Wind: Could not load vector cache', e);
        }
    }

    get(key: string): Float32Array | undefined {
        const vec = this.entries.get(key);
        if (vec) {
            // Re-insert so the most recently used key moves to the end.
            this.entries.delete(key);
            this.entries.set(key, vec);
        }
        return vec;
    }

    has(key: string): boolean {
        return this.entries.has(key);
    }

    set(key: string, vec: Float32Array): void {
        this.entries.delete(key);
        this.entries.set(key, vec);

        while (this.entries.size > MAX_ENTRIES) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined) break;
            this.entries.delete(oldest);
        }

        this.dirty = true;
        this.schedulePersist();
    }

    get size(): number {
        return this.entries.size;
    }

    private schedulePersist(): void {
        if (this.persistTimer) return;
        this.persistTimer = setTimeout(() => {
            this.persistTimer = null;
            void this.persist();
        }, PERSIST_DEBOUNCE_MS);
    }

    async persist(): Promise<void> {
        if (!this.dirty) return;
        this.dirty = false;

        try {
            const raw: Record<string, string> = {};
            for (const [key, vec] of this.entries) raw[key] = encode(vec);
            await chrome.storage.local.set({ [this.storageKey]: raw });
        } catch (e) {
            logger.warn('Tab Wind: Could not persist vector cache', e);
        }
    }

    async clear(): Promise<void> {
        this.entries.clear();
        this.dirty = false;
        await chrome.storage.local.remove(this.storageKey);
    }
}

export const vectorCache = new VectorCache();
