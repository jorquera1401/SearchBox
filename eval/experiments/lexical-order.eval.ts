// Under the chosen matcher + gate: which literal matches trigger the gate, and
// how the shown list is ordered. Tune only.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { embeddingText } from '../../src/offscreen/vectorCache';
import { loadDataset, type PipelineOptions } from '../harness';
import { BASELINE_LEX, HEADER, evaluateRobustWith, line, stepFor, type FusionOptions, type LexicalOptions } from './lexical-lib';

it('lexical trigger/order (tune)', async () => {
    const dataset = loadDataset();
    const base: PipelineOptions = {
        modelId: MODEL.id,
        queryPrefix: MODEL.queryPrefix,
        passagePrefix: MODEL.passagePrefix,
        embedText: (title, url) => embeddingText(title, url),
        cutoff: (ranked) => computeCutoff(ranked, MODEL.relevance),
    };
    const strict: PipelineOptions = { ...base, cutoff: (ranked) => computeCutoff(ranked, { margin: 0.01, minSpread: 0.03 }) };
    const off: PipelineOptions = { ...base, cutoff: () => Infinity };
    const lex: LexicalOptions = { ...BASELINE_LEX, fuzzyOnlyIfNoExact: true, fuzzyMinLen: 5, fuzzyMinLenMultiword: 4, fuzzyHostOnly: true };
    const g = (o: Partial<FusionOptions>): FusionOptions => ({
        strategy: { kind: 'model' }, semanticPenaltyWhenLexical: Infinity, penaltyTrigger: 0, triggerFuzzy: true, fuzzyAlwaysShown: true, ...o,
    });
    const fusions: Record<string, FusionOptions> = {
        'gate all, model order': g({}),
        'gate not urlMid, model order': g({ penaltyTrigger: 0.41 }),
        'gate all, lexical order': g({ strategy: { kind: 'tiered', strong: 0.01 } }),
        'gate all, rrf k10': g({ strategy: { kind: 'rrf', k: 10, lexWeight: 1 } }),
    };
    const out: string[] = [HEADER];
    for (const [cutLabel, opts] of [['cur', base], ['strict', strict], ['off', off]] as const) {
        for (const [name, fusion] of Object.entries(fusions)) {
            out.push(line(`[${cutLabel}] ${name}`, await evaluateRobustWith(dataset, opts, stepFor({ lex, fusion }), 'tune')));
        }
    }
    console.log(out.join('\n'));
});
