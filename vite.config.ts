import { defineConfig, type Plugin } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import manifest from './manifest.json';

const ORT_DIST = resolve(__dirname, 'node_modules/onnxruntime-web/dist');

// The only runtime file shipped: the WebAssembly binary, which is data. Its JS
// glue is embedded in the ORT bundle, and embedder.ts sets wasmPaths to
// { wasm } so ORT uses that embedded glue rather than import()ing a .mjs by
// URL. The plain variant matches the embedded glue; jspi and asyncify belong
// to other glue builds and are not needed.
const ORT_FILES = ['ort-wasm-simd-threaded.wasm'];

// Copies the WASM binary to ort/. Without it shipped locally the runtime would
// need a CDN, which is both blocked by the extension CSP and remote code.
function copyOrtRuntime(): Plugin {
    return {
        name: 'copy-ort-runtime',
        apply: 'build',

        // Vite emits its own hashed copy from the runtime's `new URL(...)`.
        // wasmPaths points at ort/, so that copy is dead weight.
        generateBundle(_options, bundle) {
            for (const fileName of Object.keys(bundle)) {
                if (/ort-wasm.*\.wasm$/.test(fileName)) delete bundle[fileName];
            }
        },

        writeBundle(options) {
            const target = join(options.dir ?? 'dist', 'ort');
            mkdirSync(target, { recursive: true });

            for (const file of ORT_FILES) {
                const from = join(ORT_DIST, file);
                if (!existsSync(from)) {
                    this.error(`ORT runtime file missing: ${file}`);
                }
                copyFileSync(from, join(target, file));
            }
        },
    };
}

/**
 * Removes code paths that could load executable code from outside the
 * package. They never run here (see embedder.ts), but the Web Store judges the
 * code shipped, not the code executed: 1.3.0 was rejected as "remotely hosted
 * code" (Blue Argon) for these exact lines.
 *
 * Each patch must match exactly once. If a library update changes the code,
 * the build fails, rather than shipping half-patched.
 */
const REMOTE_CODE_PATCHES: { file: RegExp; name: string; find: RegExp; replace: string }[] = [
    {
        // Defaults wasmPaths to jsdelivr when unset.
        file: /@huggingface\/transformers\/dist\/transformers\.web\.js$/,
        name: 'transformers jsdelivr wasmPaths default',
        find: /`https:\/\/cdn\.jsdelivr\.net\/npm\/onnxruntime-web@\$\{ONNX_ENV\.versions\.web\}\/dist\/`/g,
        replace: '`./ort/`',
    },
    {
        // Imports ORT's JS glue by URL when the embedded glue is not used.
        file: /onnxruntime-web\/dist\/ort\.wasm\.bundle\.min\.mjs$/,
        name: 'ORT import() of a module URL',
        find: /([\w$]+)=async ([\w$]+)=>\(await import\(\/\*webpackIgnore:true\*\/ \/\*@vite-ignore\*\/\2\)\)\.default/g,
        replace: '$1=async()=>{throw new Error("Tab Wind: loading ORT code by URL is disabled")}',
    },
    {
        // Fetches a cross-origin script into a blob: URL to run it as a module or worker.
        file: /onnxruntime-web\/dist\/ort\.wasm\.bundle\.min\.mjs$/,
        name: 'ORT fetch of a script into a blob URL',
        find: /([\w$]+)=async ([\w$]+)=>\{let ([\w$]+)=await\(await fetch\(\2,\{credentials:"same-origin"\}\)\)\.blob\(\);return URL\.createObjectURL\(\3\)\}/g,
        replace: '$1=async()=>{throw new Error("Tab Wind: loading ORT code by URL is disabled")}',
    },
];

function stripRemoteCode(): Plugin {
    const applied = new Map<string, number>();

    return {
        name: 'strip-remote-code',
        apply: 'build',
        enforce: 'pre',

        transform(code, id) {
            const path = id.split('?')[0];
            let out = code;
            for (const patch of REMOTE_CODE_PATCHES) {
                if (!patch.file.test(path)) continue;
                const matches = out.match(patch.find)?.length ?? 0;
                if (matches !== 1) {
                    this.error(`strip-remote-code: "${patch.name}" matched ${matches} times in ${path}, expected 1`);
                }
                out = out.replace(patch.find, patch.replace);
                applied.set(patch.name, matches);
            }
            return out === code ? null : { code: out, map: null };
        },

        // Backstop over the final output, whatever its source: no code CDNs,
        // and no import() of a computed URL other than crxjs's own loader for
        // the content script, which imports a chrome.runtime.getURL() path.
        generateBundle(_options, bundle) {
            for (const patch of REMOTE_CODE_PATCHES) {
                if (!applied.has(patch.name)) this.error(`strip-remote-code: "${patch.name}" was never applied`);
            }
            const forbidden: [RegExp, string][] = [
                [/https?:\/\/(cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|esm\.run|cdn\.skypack\.dev)/, 'a code CDN URL'],
                [/\bimport\(\s*(?!chrome\.runtime\.getURL\()(?!["'`]\.{0,2}\/)[\w$]/, 'an import() of a computed URL'],
            ];
            for (const [fileName, chunk] of Object.entries(bundle)) {
                if (chunk.type !== 'chunk') continue;
                for (const [pattern, what] of forbidden) {
                    const match = pattern.exec(chunk.code);
                    if (match) {
                        const at = chunk.code.slice(Math.max(0, match.index - 60), match.index + 60);
                        this.error(`strip-remote-code: ${fileName} contains ${what}: …${at}…`);
                    }
                }
            }
        },
    };
}

export default defineConfig({
    plugins: [stripRemoteCode(), crx({ manifest }), copyOrtRuntime()],
    resolve: {
        alias: {
            // We run on WASM, so drop the unused WebGPU JS. Safe because
            // transformers guards its usage behind `if (ONNX_ENV.webgpu)`.
            'onnxruntime-web/webgpu': 'onnxruntime-web/wasm',
        },
    },
    build: {
        rollupOptions: {
            input: {
                // crxjs only picks up entries named in the manifest; offscreen
                // documents are created programmatically.
                offscreen: 'offscreen.html',
            },
        },
    },
});
