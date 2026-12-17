// Stage 3: robust F1 on tune with the existing cutoff re-tuned per variant
// (margin x minSpread grid), for the variants that ranked best raw.
import { it } from 'vitest';
import { loadDataset } from '../harness';
import { PREFIXES, TEXTS, formatRow, scoreVariant } from './text-lib';

const CANDIDATES = (process.env.TEXT_CANDIDATES ||
    'base,titleOnly,titleBrand,titleHostWords,cleanHostWords,titleHostPath,titleHostWordsPath,cleanBrandPath,cleanHostPath,cleanHostPath4').split(',');

it('text grid (tune, robust)', async () => {
    const d = loadDataset();
    const rows: string[] = [];
    for (const name of CANDIDATES) {
        const row = formatRow(await scoreVariant(`${name}/qp`, d, TEXTS[name], PREFIXES.qp, 'tune', true));
        console.log(row);
        rows.push(row);
    }
    console.log('\n' + rows.join('\n'));
});
