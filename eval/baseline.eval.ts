// The shipped configuration, scored on both splits: the real src/ code end
// to end (text, centring, cutoff, keyword filter, merge). Experiments compare
// against this. Before the eval-driven retune it scored 30.4 tune / 36.9 holdout.

import { it } from 'vitest';
import { centredScores, computeCutoff } from '../src/offscreen/relevance';
import { MEAN_QUERY, MODEL } from '../src/offscreen/models';
import { embeddingText } from '../src/offscreen/vectorCache';
import { evaluateRobust, formatFailures, formatRobust, loadDataset, type PipelineOptions } from './harness';

it('baseline: shipped configuration', async () => {
    const dataset = loadDataset();
    const options: PipelineOptions = {
        modelId: MODEL.id,
        queryPrefix: MODEL.queryPrefix,
        passagePrefix: MODEL.passagePrefix,
        embedText: (title, url) => embeddingText(title, url),
        score: (query, tabs) => centredScores(query, tabs, MEAN_QUERY),
        cutoff: (ranked) => computeCutoff(ranked, MODEL.relevance),
    };

    const tune = await evaluateRobust(dataset, options, 'tune');
    const holdout = await evaluateRobust(dataset, options, 'holdout');

    console.log(formatRobust('baseline / tune', tune));
    console.log(formatRobust('baseline / holdout', holdout));
    console.log('\nWorst tune queries:\n' + formatFailures(tune.full, dataset));
});
