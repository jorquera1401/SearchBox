// Stage 1: raw ranking quality (rawMRR) of every text/prefix variant on tune,
// plus robust F1 at the shipped cutoff. No grid yet.
import { it } from 'vitest';
import { loadDataset } from '../harness';
import { PREFIXES, TEXTS, formatRow, lowerDataset, scoreVariant } from './text-lib';

it('text sweep (tune, raw)', async () => {
    const d = loadDataset();
    const rows: string[] = [];
    for (const [name, fn] of Object.entries(TEXTS)) {
        rows.push(formatRow(await scoreVariant(`${name}/qp`, d, fn, PREFIXES.qp, 'tune', false)));
    }
    for (const name of ['base', 'titleOnly', 'cleanBrand', 'cleanHostWords', 'cleanHostPath']) {
        for (const p of ['qq', 'none']) {
            rows.push(formatRow(await scoreVariant(`${name}/${p}`, d, TEXTS[name], PREFIXES[p], 'tune', false)));
        }
        rows.push(formatRow(await scoreVariant(`${name}/qp/lower`, lowerDataset(d), TEXTS[name], PREFIXES.qp, 'tune', false)));
    }
    console.log('\n' + rows.join('\n'));
});
