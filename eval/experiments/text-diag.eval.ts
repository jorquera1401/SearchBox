// Per-query raw rank of the first expected tab, two variants side by side.
import { it } from 'vitest';
import { evaluate, loadDataset } from '../harness';
import { PREFIXES, TEXTS, options } from './text-lib';

it('diag', async () => {
    const d = loadDataset();
    const A = process.env.A || 'base', B = process.env.B || 'cleanHostPath4';
    const ra = await evaluate(d, options(TEXTS[A], PREFIXES.qp, 0.015, 0.018), 'tune');
    const rb = await evaluate(d, options(TEXTS[B], PREFIXES.qp, 0.015, 0.018), 'tune');
    const title = new Map(d.tabs.map((t) => [t.id, t.title.slice(0, 40)]));
    const top: Record<number, number> = {};
    for (let i = 0; i < ra.results.length; i++) {
        const a = ra.results[i], b = rb.results[i];
        if (!a.ranked.length) continue;
        for (const x of b.ranked.slice(0, 3)) top[x.id] = (top[x.id] || 0) + 1;
        if (!a.query.expected.length) continue;
        const rank = (r: typeof a) => r.ranked.findIndex((x) => a.query.expected.includes(x.id)) + 1;
        console.log(`${a.query.kind.padEnd(12)} ${a.query.q.padEnd(28)} ${String(rank(a)).padStart(3)} -> ${String(rank(b)).padStart(3)}   top(B): ${b.ranked.slice(0, 2).map((x) => title.get(x.id)).join(' / ')}`);
    }
    console.log('most frequent top-3 (B):', Object.entries(top).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([id, n]) => `${n}x ${title.get(Number(id))}`).join(' ; '));
});
