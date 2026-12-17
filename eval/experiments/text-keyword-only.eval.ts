// Reference: the semantic pass never admits anything (keyword filter only, model ordering).
import { it } from 'vitest';
import { evaluateRobust, loadDataset } from '../harness';
import { MODEL_ID, PREFIXES, TEXTS } from './text-lib';

it('keyword only', async () => {
    const d = loadDataset();
    const r = await evaluateRobust(d, { modelId: MODEL_ID, queryPrefix: PREFIXES.qp.q, passagePrefix: PREFIXES.qp.p, embedText: TEXTS.base, cutoff: () => Infinity }, 'tune');
    const sem = r.full.results.filter((x) => ['concept', 'crosslingual', 'broad'].includes(x.query.kind));
    console.log(`KEYWORD-ONLY robust ${(r.score * 100).toFixed(1)} semF1 ${((sem.reduce((a, x) => a + x.f1, 0) / sem.length) * 100).toFixed(1)}`);
});
