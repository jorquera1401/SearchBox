// Paired comparison of rawMRR between variants on tune: mean diff and a
// bootstrap 90% interval over queries, to tell real gains from noise.
import { it } from 'vitest';
import { evaluate, loadDataset } from '../harness';
import { PREFIXES, TEXTS, options } from './text-lib';

it('paired', async () => {
    const d = loadDataset();
    const ref = process.env.REF || 'cleanBrandPath4Comma';
    const others = (process.env.OTHERS || 'base,titleBrandPath4Comma,countersBrandPath4Comma,cleanBrandPath4,cleanHostPath4Comma,cleanBrandPathComma,titleBrand').split(',');
    const rr = (name: string) => evaluate(d, options(TEXTS[name], PREFIXES.qp, 0.015, 0.018), 'tune').then((r) => r.results.filter((x) => x.ranked.length && x.query.expected.length).map((x) => x.rawReciprocalRank));
    const a = await rr(ref);
    for (const o of others) {
        const b = await rr(o);
        const diffs = a.map((x, i) => x - b[i]);
        const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
        let state = 7;
        const rnd = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
        const boots: number[] = [];
        for (let k = 0; k < 2000; k++) boots.push(mean(diffs.map(() => diffs[Math.floor(rnd() * diffs.length)])));
        boots.sort((x, y) => x - y);
        const wins = diffs.filter((x) => x > 1e-9).length, losses = diffs.filter((x) => x < -1e-9).length;
        console.log(`PAIRED ${ref} - ${o.padEnd(26)} ${(mean(diffs) * 100).toFixed(1).padStart(5)}  90% [${(boots[100] * 100).toFixed(1)}, ${(boots[1900] * 100).toFixed(1)}]  better ${wins} worse ${losses} (n ${diffs.length})`);
    }
});
