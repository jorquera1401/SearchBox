import type { RankedTab } from '../../src/shared/messages';
import { dot, NO_MATCH } from './cutoff-lib';

/** Hubness correction: centre the query on a fixed mean query vector, tabs on the open tabs' mean. */
export function centredScores(query: Float32Array, tabs: Float32Array[], meanQuery: Float32Array): number[] {
    const d = query.length;
    const meanTab = new Float32Array(d);
    for (const t of tabs) for (let j = 0; j < d; j++) meanTab[j] += t[j] / tabs.length;
    const q = new Float32Array(d);
    for (let j = 0; j < d; j++) q[j] = query[j] - meanQuery[j];
    // |q| is constant per query; dividing keeps the scale comparable across queries but does not change order.
    const qn = Math.sqrt(dot(q, q)) || 1;
    return tabs.map((t) => {
        let num = 0;
        let nn = 0;
        for (let j = 0; j < d; j++) {
            const c = t[j] - meanTab[j];
            num += q[j] * c;
            nn += c * c;
        }
        return num / (qn * (Math.sqrt(nn) || 1));
    });
}


export interface ZConfig {
    /** The best tab must sit this many std above the mean, or nothing matches. */
    minZ: number;
    /** Tabs at or above mean + keepZ * std are shown (keepZ <= minZ). */
    keepZ: number;
}

export function zCutoffFn(ranked: RankedTab[], config: ZConfig): number {
    if (ranked.length === 0) return NO_MATCH;
    if (ranked.length === 1) return ranked[0].score;
    let mean = 0;
    for (const r of ranked) mean += r.score;
    mean /= ranked.length;
    let variance = 0;
    for (const r of ranked) variance += (r.score - mean) ** 2;
    const std = Math.sqrt(variance / ranked.length);
    if (std === 0 || ranked[0].score < mean + config.minZ * std) return NO_MATCH;
    return mean + config.keepZ * std;
}

