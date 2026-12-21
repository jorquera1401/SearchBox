// Stage 2: path/host combinations, raw only.
import { it } from 'vitest';
import { loadDataset } from '../harness';
import { PREFIXES, TEXTS, formatRow, scoreVariant } from './text-lib';

it('text sweep 2 (tune, raw)', async () => {
    const d = loadDataset();
    const rows: string[] = [];
    for (const name of (process.env.TEXT_CANDIDATES || 'cleanBrandPath4,cleanDotBrandPath,titleBrandPath,countersBrandPath,cleanBrandPathComma').split(',')) {
        rows.push(formatRow(await scoreVariant(`${name}/qp`, d, TEXTS[name], PREFIXES.qp, 'tune', false)));
    }
    console.log('\n' + rows.join('\n'));
});
