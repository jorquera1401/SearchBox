// Fusion variants on top of the chosen lexical matcher, tune split only.
// Three cutoff regimes: shipped, a stricter proxy (what the cutoff agents are
// likely to land near), and semantic off.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { embeddingText } from '../../src/offscreen/vectorCache';
import { loadDataset, type PipelineOptions } from '../harness';
import { BASELINE_LEX, HEADER, evaluateRobustWith, line, stepFor, type FusionOptions, type LexicalOptions } from './lexical-lib';

it('lexical fusion (tune)', async () => {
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
    const lex: LexicalOptions = { ...BASELINE_LEX, fuzzyMinLen: 4, fuzzyOnlyIfNoExact: true };

    const f = (o: Partial<FusionOptions>): FusionOptions => ({
        strategy: { kind: 'model' }, semanticPenaltyWhenLexical: 0, penaltyTrigger: 1, fuzzyAlwaysShown: true, ...o,
    });
    const fusions: Record<string, FusionOptions> = {
        model: f({}),
        'tiered .72': f({ strategy: { kind: 'tiered', strong: 0.72 } }),
        'rrf k10': f({ strategy: { kind: 'rrf', k: 10, lexWeight: 1 } }),
        'pen .01 t.72': f({ semanticPenaltyWhenLexical: 0.01, penaltyTrigger: 0.72 }),
        'pen inf t.72': f({ semanticPenaltyWhenLexical: Infinity, penaltyTrigger: 0.72 }),
        'pen inf t.72 +fz': f({ semanticPenaltyWhenLexical: Infinity, penaltyTrigger: 0.3, triggerFuzzy: true }),
        'pen inf t.9 +fz': f({ semanticPenaltyWhenLexical: Infinity, penaltyTrigger: 0.9, triggerFuzzy: true }),
        'beatLex t.72': f({ gate: { kind: 'beatLexical' }, penaltyTrigger: 0.72 }),
        'beatLex t.3 +fz': f({ gate: { kind: 'beatLexical' }, penaltyTrigger: 0.3, triggerFuzzy: true }),
        'top3 t.72 +fz': f({ gate: { kind: 'topK', k: 3 }, penaltyTrigger: 0.3, triggerFuzzy: true }),
        'top1 t.72 +fz': f({ gate: { kind: 'topK', k: 1 }, penaltyTrigger: 0.3, triggerFuzzy: true }),
        'pen inf t.3 +fz tiered': f({ strategy: { kind: 'tiered', strong: 0.72 }, semanticPenaltyWhenLexical: Infinity, penaltyTrigger: 0.3, triggerFuzzy: true }),
    };

    const out: string[] = [HEADER];
    for (const [cutLabel, opts] of [['cur', base], ['strict', strict], ['off', off]] as const) {
        for (const [name, fusion] of Object.entries(fusions)) {
            if (cutLabel === 'off' && name !== 'model') continue;
            const r = await evaluateRobustWith(dataset, opts, stepFor({ lex, fusion }), 'tune');
            out.push(line(`[${cutLabel}] ${name}`, r));
        }
    }
    console.log(out.join('\n'));
});
