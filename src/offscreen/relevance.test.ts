import { describe, expect, it } from 'vitest';
import type { RankedTab } from '../shared/messages';
import { centredScores, computeCutoff, NO_MATCH, type RelevanceConfig } from './relevance';
import { MODELS } from './models';

const E5: RelevanceConfig = MODELS['e5-small'].relevance;

const rank = (...scores: number[]): RankedTab[] =>
    scores.map((score, i) => ({ id: i + 1, score })).sort((a, b) => b.score - a.score);

function passing(scores: RankedTab[], config = E5): number {
    const cutoff = computeCutoff(scores, config);
    return scores.filter((s) => s.score >= cutoff).length;
}

/**
 * Centred scores captured by the eval harness against its 81 labelled tabs
 * (e5-small, q8, the shipped embeddingText and meanQuery.json). These are the
 * distributions minZ was tuned on, so a regression in either shows up here
 * rather than in the browser. Re-capture if the text format or model changes.
 */
const CAPTURED_81_TABS = {
    // "facturas" -> the "Facturación 2026" sheet, alone at the top.
    facturas: rank(
        0.358, 0.177, 0.173, 0.172, 0.135, 0.134, 0.130, 0.123, 0.115, 0.111, 0.110, 0.100, 0.094,
        0.091, 0.084, 0.076, 0.073, 0.072, 0.061, 0.059, 0.048, 0.048, 0.044, 0.044, 0.041, 0.039,
        0.035, 0.033, 0.032, 0.023, 0.019, 0.017, 0.009, 0.009, 0.008, 0.003, 0.001, -0.003, -0.003,
        -0.004, -0.005, -0.007, -0.008, -0.010, -0.015, -0.016, -0.019, -0.020, -0.023, -0.026,
        -0.026, -0.029, -0.035, -0.039, -0.039, -0.042, -0.043, -0.044, -0.047, -0.053, -0.055,
        -0.058, -0.059, -0.061, -0.068, -0.072, -0.073, -0.082, -0.085, -0.093, -0.094, -0.097,
        -0.100, -0.104, -0.108, -0.116, -0.119, -0.135, -0.148, -0.149, -0.160
    ),
    // "invoice" -> "Invoices – Stripe" and the DigitalOcean invoice email.
    invoice: rank(
        0.463, 0.316, 0.258, 0.124, 0.108, 0.100, 0.094, 0.080, 0.074, 0.073, 0.071, 0.070, 0.068,
        0.068, 0.067, 0.063, 0.062, 0.057, 0.056, 0.050, 0.050, 0.037, 0.031, 0.030, 0.028, 0.025,
        0.017, 0.016, 0.014, 0.014, 0.008, 0.005, 0.005, 0.001, -0.002, -0.002, -0.007, -0.008,
        -0.009, -0.011, -0.012, -0.012, -0.014, -0.024, -0.029, -0.033, -0.033, -0.035, -0.036,
        -0.039, -0.039, -0.041, -0.041, -0.042, -0.043, -0.045, -0.047, -0.047, -0.048, -0.049,
        -0.050, -0.055, -0.055, -0.064, -0.067, -0.070, -0.075, -0.077, -0.077, -0.083, -0.088,
        -0.089, -0.097, -0.104, -0.112, -0.116, -0.123, -0.135, -0.142, -0.144, -0.157
    ),
    // "jardinería": no gardening tab is open.
    jardineria: rank(
        0.210, 0.172, 0.166, 0.139, 0.129, 0.092, 0.082, 0.078, 0.075, 0.071, 0.065, 0.064, 0.063,
        0.063, 0.061, 0.056, 0.054, 0.052, 0.051, 0.051, 0.050, 0.049, 0.045, 0.044, 0.044, 0.044,
        0.043, 0.041, 0.026, 0.024, 0.023, 0.022, 0.018, 0.018, 0.016, 0.015, 0.014, 0.012, 0.009,
        0.009, 0.007, 0.007, 0.006, 0.006, 0.000, -0.001, -0.003, -0.004, -0.005, -0.005, -0.006,
        -0.012, -0.017, -0.022, -0.027, -0.034, -0.034, -0.037, -0.040, -0.040, -0.045, -0.046,
        -0.052, -0.053, -0.055, -0.058, -0.060, -0.076, -0.076, -0.079, -0.081, -0.082, -0.089,
        -0.109, -0.110, -0.114, -0.120, -0.120, -0.133, -0.137, -0.155
    ),
    // "autom": a half-typed word, which embeds as noise.
    autom: rank(
        0.175, 0.157, 0.151, 0.150, 0.102, 0.093, 0.089, 0.079, 0.069, 0.061, 0.057, 0.052, 0.050,
        0.049, 0.047, 0.046, 0.046, 0.044, 0.038, 0.027, 0.026, 0.023, 0.022, 0.021, 0.015, 0.014,
        0.014, 0.014, 0.014, 0.013, 0.010, 0.010, 0.010, 0.007, 0.007, 0.005, 0.004, 0.002, -0.003,
        -0.007, -0.007, -0.007, -0.009, -0.012, -0.013, -0.015, -0.016, -0.018, -0.018, -0.019,
        -0.020, -0.020, -0.020, -0.021, -0.021, -0.025, -0.025, -0.027, -0.031, -0.032, -0.037,
        -0.037, -0.038, -0.040, -0.041, -0.047, -0.048, -0.049, -0.049, -0.055, -0.058, -0.063,
        -0.068, -0.070, -0.077, -0.079, -0.084, -0.109, -0.111, -0.120, -0.146
    ),
};

/**
 * Raw scores from an earlier capture with 7-11 open tabs. Kept for the
 * property below: at that size no z-score can reach minZ, by design.
 */
const SMALL_SETS = {
    escala: rank(0.837, 0.835, 0.831, 0.83, 0.809, 0.804, 0.804, 0.801, 0.799, 0.797, 0.79),
    formula: rank(0.822, 0.816, 0.813, 0.804, 0.801, 0.798, 0.795, 0.791, 0.789, 0.784, 0.771),
    jorge: rank(0.833, 0.811, 0.809, 0.808, 0.802, 0.798, 0.793),
};

describe('computeCutoff on captured distributions', () => {
    it('admits exactly the one matching tab for "facturas"', () => {
        expect(passing(CAPTURED_81_TABS.facturas)).toBe(1);
    });

    it('admits exactly the two invoices for "invoice"', () => {
        expect(passing(CAPTURED_81_TABS.invoice)).toBe(2);
    });

    it('admits nothing when no tab matches the concept', () => {
        expect(computeCutoff(CAPTURED_81_TABS.jardineria, E5)).toBe(NO_MATCH);
    });

    it('admits nothing for a half-typed word', () => {
        expect(computeCutoff(CAPTURED_81_TABS.autom, E5)).toBe(NO_MATCH);
    });

    it('admits nothing below 12 open tabs, leaving those searches to keyword matching', () => {
        // With n scores the top z-score is at most sqrt(n - 1): 3.16 for 11.
        // Measured at 5-12 tabs, keyword matching alone beat every gate tried.
        for (const scores of Object.values(SMALL_SETS)) {
            expect(computeCutoff(scores, E5)).toBe(NO_MATCH);
        }
    });
});

describe('computeCutoff edge cases', () => {
    it('admits nothing for zero or one tab', () => {
        expect(computeCutoff([], E5)).toBe(NO_MATCH);
        expect(computeCutoff(rank(0.42), E5)).toBe(NO_MATCH);
    });

    it('admits nothing when every score is equal', () => {
        expect(computeCutoff(rank(...new Array(20).fill(0.3)), E5)).toBe(NO_MATCH);
    });

    it('is unaffected by shifting or scaling every score', () => {
        const scores = CAPTURED_81_TABS.invoice;
        const moved = scores.map((s) => ({ ...s, score: s.score * 3 + 0.5 }));
        expect(passing(moved)).toBe(passing(scores));
    });

    it('admits more as minZ drops', () => {
        const scores = CAPTURED_81_TABS.facturas;
        expect(passing(scores, { minZ: 1.5 })).toBeGreaterThan(passing(scores, { minZ: 3.25 }));
    });
});

describe('centredScores', () => {
    /** Unit vectors sharing a large common direction, like e5's. */
    function hubbyVectors(): { tabs: Float32Array[]; query: Float32Array } {
        const dim = 4;
        const make = (distinct: number[]) => {
            const v = new Float32Array(dim);
            v[0] = 1; // the shared direction
            distinct.forEach((x, i) => (v[i + 1] = x));
            const norm = Math.hypot(...v);
            return v.map((x) => x / norm);
        };
        return {
            tabs: [make([0.3, 0, 0]), make([0, 0.3, 0]), make([0, 0, 0.3])],
            query: make([0, 0.2, 0]),
        };
    }

    it('separates the matching tab far more than raw cosine does', () => {
        const { tabs, query } = hubbyVectors();
        const raw = tabs.map((t) => t.reduce((sum, x, i) => sum + x * query[i], 0));
        const centred = centredScores(query, tabs, new Float32Array(query.length));

        const gap = (s: number[]) => s[1] - Math.max(s[0], s[2]);
        expect(gap(centred)).toBeGreaterThan(3 * gap(raw));
        expect(centred.indexOf(Math.max(...centred))).toBe(1);
    });

    it('returns one score per tab, in input order', () => {
        const { tabs, query } = hubbyVectors();
        expect(centredScores(query, tabs, new Float32Array(query.length))).toHaveLength(tabs.length);
    });

    it('survives a single tab, whose centred vector is zero', () => {
        const { tabs, query } = hubbyVectors();
        const [score] = centredScores(query, [tabs[0]], new Float32Array(query.length));
        expect(Number.isFinite(score)).toBe(true);
    });
});
