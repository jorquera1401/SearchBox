import { defineConfig } from 'vitest/config';

// Search-quality evaluation, separate from the unit tests: it downloads the
// ~129 MB model on first run and is not something CI should do. `npm run eval`.
export default defineConfig({
    resolve: {
        alias: {
            // onnxruntime-node has no darwin-x64 binary, and the extension runs
            // the WASM runtime anyway: scoring on the same one keeps the eval
            // honest about numerics.
            'onnxruntime-node': 'onnxruntime-web',
        },
    },
    test: {
        include: ['eval/**/*.eval.ts'],
        // Inlined so the alias above applies to transformers' own import.
        server: { deps: { inline: ['@huggingface/transformers'] } },
        testTimeout: 30 * 60 * 1000,
        // Each file loads its own copy of the model; one at a time keeps memory sane.
        fileParallelism: false,
    },
});
