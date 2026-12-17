// Copy of the text agent's final embeddingText (text-final.eval.ts), importable without running its tests.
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
