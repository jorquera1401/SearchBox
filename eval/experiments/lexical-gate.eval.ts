// Which semantic gate, and per-query diffs against the ungated merge. Tune only.

import { it } from 'vitest';
import { computeCutoff } from '../../src/offscreen/relevance';
import { MODEL } from '../../src/offscreen/models';
import { embeddingText } from '../../src/offscreen/vectorCache';
import { loadDataset, type PipelineOptions } from '../harness';
import { BASELINE_LEX, HEADER, evaluateRobustWith, line, stepFor, type FusionOptions, type LexicalOptions } from './lexical-lib';

it('lexical gate (tune)', async () => {
    const dataset = loadDataset();
    const base: PipelineOptions = {
        modelId: MODEL.id,
        queryPrefix: MODEL.queryPrefix,
        passagePrefix: MODEL.passagePrefix,
        embedText: (title, url) => embeddingText(title, url),
        cutoff: (ranked) => computeCutoff(ranked, MODEL.relevance),
    };
    const strict: PipelineOptions = { ...base, cutoff: (ranked) => computeCutoff(ranked, { margin: 0.01, minSpread: 0.03 }) };
    const lex: LexicalOptions = { ...BASELINE_LEX, fuzzyMinLen: 4, fuzzyOnlyIfNoExact: true };

    const f = (o: Partial<FusionOptions>): FusionOptions => ({
        strategy: { kind: 'model' }, semanticPenaltyWhenLexical: 0, penaltyTrigger: 1, fuzzyAlwaysShown: true, ...o,
    });
    const gate = { semanticPenaltyWhenLexical: Infinity, penaltyTrigger: 0, triggerFuzzy: true };
    const fusions: Record<string, FusionOptions> = {
        model: f({}),
        'gate any': f(gate),
        'gate partial/fuzzy only': f({ ...gate, triggerPartialOnly: true }),
        'gate any, tiered .72': f({ ...gate, strategy: { kind: 'tiered', strong: 0.72 } }),
        'gate any, tiered .3': f({ ...gate, strategy: { kind: 'tiered', strong: 0.3 } }),
        'gate any, rrf k10': f({ ...gate, strategy: { kind: 'rrf', k: 10, lexWeight: 1 } }),
        'gate any, rrf k10 w2': f({ ...gate, strategy: { kind: 'rrf', k: 10, lexWeight: 2 } }),
    };

    const out: string[] = [HEADER];
    for (const [cutLabel, opts] of [['cur', base], ['strict', strict]] as const) {
        const reports: Record<string, Awaited<ReturnType<typeof evaluateRobustWith>>> = {};
        for (const [name, fusion] of Object.entries(fusions)) {
            reports[name] = await evaluateRobustWith(dataset, opts, stepFor({ lex, fusion }), 'tune');
            out.push(line(`[${cutLabel}] ${name}`, reports[name]));
        }
        if (cutLabel === 'cur') {
            const a = reports['model'].full.results;
            const b = reports['gate any'].full.results;
            const title = new Map(dataset.tabs.map((t) => [t.id, t.title.slice(0, 40)]));
            a.forEach((ra, i) => {
                const rb = b[i];
                if (Math.abs(ra.f1 - rb.f1) < 1e-9) return;
                const lost = ra.shown.filter((id) => !rb.shown.includes(id));
                console.log(`${ra.query.kind.padEnd(12)} ${JSON.stringify(ra.query.q).padEnd(26)} ${ra.f1.toFixed(2)} -> ${rb.f1.toFixed(2)}  dropped: ${lost.map((id) => (ra.query.expected.includes(id) ? '*' : '') + title.get(id)).join(' / ')}`);
            });
        }
    }
    console.log(out.join('\n'));
});
