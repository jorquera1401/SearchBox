// Scores one query against the open tabs and decides which tabs are relevant.
//
// Both halves were chosen by measurement (eval/, `npm run eval`), against a
// labelled set of 81 tabs and 155 queries, at 12, 25, 50 and 81 open tabs.
//
// Hubness. Raw cosine puts a few generic tabs ("(5) Feed | LinkedIn", a
// budget spreadsheet) near the top for almost any query, because every e5
// vector shares a large common direction. Centring removes it: tab vectors on
// the mean of the open tabs, the query on the mean of a bank of generic
// queries, precomputed per model (meanQuery.json). Ranking MRR 64.8 -> 80.9.
//
// The cutoff. A fixed score never worked: e5 puts every raw score between
// 0.76 and 0.84. The previous gate, top-minus-median spread, was tuned on 11
// tabs and passed for nearly every query once 80 were open, so no-match
// queries always showed ~6 wrong tabs. A z-score is scale-free: a tab counts
// when it sits `minZ` standard deviations above the mean of the open tabs.
//
// A consequence worth knowing: with n tabs no score can exceed a z of
// sqrt(n - 1), so at minZ 3.25 the model adds nothing below 12 open tabs and
// only orders the keyword matches. That is deliberate. Measured at 5-12 tabs,
// keyword matching alone beat every semantic gate tried.

import type { RankedTab } from '../shared/messages';

export interface RelevanceConfig {
    /** Standard deviations above the mean a tab must reach to be shown. */
    minZ: number;
}

/** No tab can reach this, so a flat distribution admits nothing. */
export const NO_MATCH = Infinity;

/**
 * Cosine similarity after centring, one score per tab in input order.
 * @param meanQuery The mean query vector for the model, see meanQuery.json.
 */
export function centredScores(query: Float32Array, tabs: Float32Array[], meanQuery: Float32Array): number[] {
    const dim = query.length;

    const meanTab = new Float32Array(dim);
    for (const tab of tabs) for (let j = 0; j < dim; j++) meanTab[j] += tab[j] / tabs.length;

    const q = new Float32Array(dim);
    let qNorm = 0;
    for (let j = 0; j < dim; j++) {
        q[j] = query[j] - meanQuery[j];
        qNorm += q[j] * q[j];
    }
    qNorm = Math.sqrt(qNorm) || 1;

    return tabs.map((tab) => {
        let dot = 0;
        let norm = 0;
        for (let j = 0; j < dim; j++) {
            const c = tab[j] - meanTab[j];
            dot += q[j] * c;
            norm += c * c;
        }
        return dot / (qNorm * (Math.sqrt(norm) || 1));
    });
}

/**
 * @param ranked Scored tabs, best first.
 * @returns The score a tab must reach, or NO_MATCH if nothing stands out.
 */
export function computeCutoff(ranked: RankedTab[], config: RelevanceConfig): number {
    if (ranked.length < 2) return NO_MATCH;

    let mean = 0;
    for (const { score } of ranked) mean += score;
    mean /= ranked.length;

    let variance = 0;
    for (const { score } of ranked) variance += (score - mean) ** 2;
    const std = Math.sqrt(variance / ranked.length);

    const cutoff = mean + config.minZ * std;
    // Also catches half-typed words: they embed as noise and score flat.
    if (std === 0 || ranked[0].score < cutoff) return NO_MATCH;
    return cutoff;
}
