// Shared by the model-*.eval.ts experiments: candidate models, embedding with
// each model's own pooling, and injection into the harness embedder cache.

import { readFileSync } from 'node:fs';
import { pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { computeCutoff } from '../../src/offscreen/relevance';
import { embeddingText } from '../../src/offscreen/vectorCache';
import { getEmbedder, type Dataset, type PipelineOptions } from '../harness';

export interface Candidate {
    key: string;
    id: string;
    queryPrefix: string;
    passagePrefix: string;
    pooling: 'mean' | 'cls';
    /** sentence-transformers Dense head (safetensors path) applied after pooling, as the original model does. */
    dense?: string;
}

const DENSE_PATH = process.env.DISTILUSE_DENSE ?? '';

export const CANDIDATES: Candidate[] = [
    { key: 'e5', id: 'Xenova/multilingual-e5-small', queryPrefix: 'query: ', passagePrefix: 'passage: ', pooling: 'mean' },
    { key: 'paraphrase', id: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', queryPrefix: '', passagePrefix: '', pooling: 'mean' },
    // The sentence-transformers model adds a 768->512 Dense+tanh after pooling; the ONNX export has only the encoder.
    { key: 'distiluse', id: 'Xenova/distiluse-base-multilingual-cased-v2', queryPrefix: '', passagePrefix: '', pooling: 'mean' },
    { key: 'distiluse-dense', id: 'Xenova/distiluse-base-multilingual-cased-v2', queryPrefix: '', passagePrefix: '', pooling: 'mean', dense: DENSE_PATH },
    { key: 'granite', id: 'onnx-community/granite-embedding-97m-multilingual-r2-ONNX', queryPrefix: '', passagePrefix: '', pooling: 'cls' },
];

const MIN_SEMANTIC_QUERY = 3;
export const BATCH = 32;

export function cacheId(c: Candidate): string {
    if (c.dense) return `${c.id}#dense`;
    return c.pooling === 'mean' ? c.id : `${c.id}#${c.pooling}`;
}

const pipes = new Map<string, Promise<FeatureExtractionPipeline>>();
export function loadPipe(c: Candidate): Promise<FeatureExtractionPipeline> {
    let p = pipes.get(c.id);
    if (!p) {
        p = pipeline('feature-extraction', c.id, { dtype: 'q8' }) as Promise<FeatureExtractionPipeline>;
        pipes.set(c.id, p);
    }
    return p;
}

function loadDense(path: string): { w: Float32Array; b: Float32Array; out: number; inp: number } {
    const buf = readFileSync(path);
    const n = Number(buf.readBigUInt64LE(0));
    const header = JSON.parse(buf.subarray(8, 8 + n).toString('utf8'));
    const tensor = (name: string) => {
        const [a, z] = header[name].data_offsets;
        const bytes = buf.subarray(8 + n + a, 8 + n + z);
        return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    };
    const [out, inp] = header['linear.weight'].shape;
    return { w: tensor('linear.weight'), b: tensor('linear.bias'), out, inp };
}

async function embedBatch(c: Candidate, texts: string[]): Promise<Float32Array[]> {
    const pipe = await loadPipe(c);
    if (c.dense) {
        const { w, b, out: o, inp } = loadDense(c.dense);
        const pooled: any = await pipe(texts, { pooling: 'mean', normalize: false });
        const data = pooled.data as Float32Array;
        return texts.map((_, j) => {
            const x = data.subarray(j * inp, (j + 1) * inp);
            const y = new Float32Array(o);
            let norm = 0;
            for (let r = 0; r < o; r++) {
                let s = b[r];
                for (let k = 0; k < inp; k++) s += w[r * inp + k] * x[k];
                y[r] = Math.tanh(s);
                norm += y[r] * y[r];
            }
            norm = Math.sqrt(norm);
            for (let r = 0; r < o; r++) y[r] /= norm;
            return y;
        });
    }
    const out: any = await pipe(texts, { pooling: c.pooling, normalize: true });
    const dim = out.dims[out.dims.length - 1];
    const data = out.data as Float32Array;
    return texts.map((_, j) => data.slice(j * dim, (j + 1) * dim));
}

/** Fills the harness cache for every text the evaluation will ask for, both splits. */
export async function prime(c: Candidate, dataset: Dataset): Promise<number> {
    const emb: any = getEmbedder(cacheId(c));
    const texts = [
        ...dataset.tabs.map((t) => c.passagePrefix + embeddingText(t.title, t.url)),
        ...dataset.queries.filter((q) => q.q.trim().length >= MIN_SEMANTIC_QUERY).map((q) => c.queryPrefix + q.q.trim()),
    ];
    const missing = [...new Set(texts.filter((t) => !emb.cache.has(t)))];
    for (let i = 0; i < missing.length; i += BATCH) {
        const batch = missing.slice(i, i + BATCH);
        const vecs = await embedBatch(c, batch);
        batch.forEach((t, j) => emb.cache.set(t, vecs[j]));
    }
    if (missing.length) {
        emb.dirty = true;
        emb.save();
    }
    const any = emb.cache.get(texts[0]) as Float32Array;
    return any.length;
}

export function options(c: Candidate, margin: number, minSpread: number): PipelineOptions {
    return {
        modelId: cacheId(c),
        queryPrefix: c.queryPrefix,
        passagePrefix: c.passagePrefix,
        embedText: (title, url) => embeddingText(title, url),
        cutoff: (ranked) => computeCutoff(ranked, { margin, minSpread }),
    };
}

