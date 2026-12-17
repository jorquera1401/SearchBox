// How much does the centred score depend on which probe queries define the mean query vector?

import { it } from 'vitest';
import { loadDataset } from '../harness';
import type { RankedTab } from '../../src/shared/messages';
import { idsOf, loadData, meanVec, memo, robustWith, sortRanked, type Method } from './cutoff-lib';
import { centredScores } from './cutoff-final-fns';
import { zCutoffFn } from './cutoff-final-fns';

it('probe bank sensitivity', async () => {
    const data = await loadData(loadDataset());
    const P = data.probeVecs;
    const banks: Record<string, Float32Array[]> = {
        all90: P,
        evenHalf: P.filter((_, i) => i % 2 === 0),
        oddHalf: P.filter((_, i) => i % 2 === 1),
        first30: P.slice(0, 30),
        last30: P.slice(-30),
        first10: P.slice(0, 10),
    };
    for (const [name, bank] of Object.entries(banks)) {
        const mq = meanVec(bank);
        const norm = memo((ctx) => centredScores(ctx.q, ctx.open.map((t) => ctx.data.tabVecs[t]), mq));
        const m: Method = (ctx) => {
            const ranked: RankedTab[] = sortRanked(idsOf(ctx), norm(ctx));
            return { ranked, cutoff: zCutoffFn(ranked, { minZ: 2.75, keepZ: 2.75 }) };
        };
        const r = robustWith(data, m, 'tune');
        console.log(`${name.padEnd(9)} robust ${(r.score * 100).toFixed(1)} rawMRR ${(r.full.overall.rawMrr * 100).toFixed(1)}`);
    }
});
