// Holdout check for the picks from model-compare.eval.ts, with the cutoff
// parameters frozen at their best tune values. Run once; do not iterate on it.

import { it } from 'vitest';
import { evaluateRobust, formatRobust, loadDataset } from '../harness';
import { CANDIDATES, options, prime } from './model-common';

const PICKS: { key: string; margin: number; minSpread: number }[] = [
    { key: 'granite', margin: 0.04, minSpread: 0.12 },
    { key: 'distiluse', margin: 0.086, minSpread: 0.29 },
    // References: e5 at its best tune grid point, and keyword-only (semantic never fires).
    { key: 'e5', margin: 0.0075, minSpread: 0.06 },
    { key: 'e5', margin: 0, minSpread: Infinity },
];

it('model picks on holdout', async () => {
    const dataset = loadDataset();
    const lines: string[] = [];
    for (const pick of PICKS) {
        const c = CANDIDATES.find((x) => x.key === pick.key)!;
        await prime(c, dataset);
        const tune = await evaluateRobust(dataset, options(c, pick.margin, pick.minSpread), 'tune');
        const holdout = await evaluateRobust(dataset, options(c, pick.margin, pick.minSpread), 'holdout');
        const label = `${pick.key} m=${pick.margin} s=${pick.minSpread}`;
        console.log(formatRobust(`${label} / holdout`, holdout));
        lines.push(`${label.padEnd(32)} tune ${(tune.score * 100).toFixed(1)}  holdout ${(holdout.score * 100).toFixed(1)}  holdout rawMRR ${(holdout.full.overall.rawMrr * 100).toFixed(1)}`);
    }
    console.log('\n==== HOLDOUT\n' + lines.join('\n'));
});
