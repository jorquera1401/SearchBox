import { it } from 'vitest';
import { loadDataset } from '../harness';
import { TEXTS } from './text-lib';

it('preview text variants', () => {
    const d = loadDataset();
    for (const t of d.tabs) {
        console.log(`${t.id} | ${TEXTS.cleanHostPath(t.title, t.url)}`);
    }
});
