// Grid over lexical options and fusion strategies, tune split only.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { embeddingText } from '../../src/offscreen/vectorCache';
import { keywordFilter, mergeRanking } from '../../src/content/search';
import { loadDataset, type PipelineOptions, type RobustReport } from '../harness';
import {
    BASELINE_LEX,
    evaluateRobustWith,
    stepFor,
    type FusionOptions,
    type LexicalOptions,
    type SearchConfig,
    type SearchStep,
    line,
    HEADER,
} from './lexical-lib';

const SHIPPED_STEP: SearchStep = {
    keyword: keywordFilter,
    merge: (tabs, kw, ranked, cutoff) => mergeRanking(tabs, kw, ranked, cutoff),
};

// The gate picked in lexical-gate.eval.ts: any lexical match suppresses semantic-only tabs.
const GATE_LITERAL_ONLY: FusionOptions = {
    strategy: { kind: 'model' },
    semanticPenaltyWhenLexical: Infinity,
    penaltyTrigger: 0,
    triggerFuzzy: false,
    fuzzyAlwaysShown: true,
};

const MODEL_FUSION: FusionOptions = {
    strategy: { kind: 'model' },
    semanticPenaltyWhenLexical: Infinity,
    penaltyTrigger: 0,
    triggerFuzzy: true,
    fuzzyAlwaysShown: true,
};

it('lexical grid under the gate (tune)', async () => {
    const dataset = loadDataset();
    const base: PipelineOptions = {
        modelId: MODEL.id,
        queryPrefix: MODEL.queryPrefix,
        passagePrefix: MODEL.passagePrefix,
        embedText: (title, url) => embeddingText(title, url),
        cutoff: (ranked) => computeCutoff(ranked, MODEL.relevance),
    };
    const off: PipelineOptions = { ...base, cutoff: () => Infinity };
    const strict: PipelineOptions = { ...base, cutoff: (ranked) => computeCutoff(ranked, { margin: 0.01, minSpread: 0.03 }) };

    const F = { ...BASELINE_LEX, fuzzyOnlyIfNoExact: true };
    const lexVariants: Record<string, LexicalOptions> = {
        'substring': BASELINE_LEX,
        'fz4': { ...F, fuzzyMinLen: 4 },
        'fz5': { ...F, fuzzyMinLen: 5 },
        'fz5 multi4': { ...F, fuzzyMinLen: 5, fuzzyMinLenMultiword: 4 },
        'fz4 host': { ...F, fuzzyMinLen: 4, fuzzyHostOnly: true },
        'fz5 multi4 host': { ...F, fuzzyMinLen: 5, fuzzyMinLenMultiword: 4, fuzzyHostOnly: true },
        'fz5 multi4 host pfx': { ...F, fuzzyMinLen: 5, fuzzyMinLenMultiword: 4, fuzzyHostOnly: true, fuzzyPrefix: true },
        'fz5 multi4 host midTitle': { ...F, fuzzyMinLen: 5, fuzzyMinLenMultiword: 4, fuzzyHostOnly: true, midWordInUrl: false },
        'fz5 multi4 host anyExact': { ...F, fuzzyOnlyIfNoExact: false, fuzzyMinLen: 5, fuzzyMinLenMultiword: 4, fuzzyHostOnly: true },
    };

    const out: string[] = [HEADER];
    for (const [cutLabel, opts] of [['cur', base], ['strict', strict], ['off', off]] as const) {
        out.push(line(`[${cutLabel}] SHIPPED (src)`, await evaluateRobustWith(dataset, opts, SHIPPED_STEP, 'tune')));
        for (const [name, lex] of Object.entries(lexVariants)) {
            const config: SearchConfig = { lex, fusion: MODEL_FUSION };
            out.push(line(`[${cutLabel}] ${name}`, await evaluateRobustWith(dataset, opts, stepFor(config), 'tune')));
            if (cutLabel !== 'off' && name.startsWith('fz5 multi4 host') ) {
                const c2: SearchConfig = { lex, fusion: GATE_LITERAL_ONLY };
                out.push(line(`[${cutLabel}] ${name} / fuzzy no gate`, await evaluateRobustWith(dataset, opts, stepFor(c2), 'tune')));
            }
        }
    }
    console.log(out.join('\n'));
});
