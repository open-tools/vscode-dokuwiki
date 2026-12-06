// Bundles the extension for desktop (Node) and web (webworker) hosts, plus the
// preview webview script. Usage: node esbuild.mjs [--production] [--watch]
import * as esbuild from 'esbuild';
import { rmSync } from 'node:fs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const common = {
    bundle: true,
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    logLevel: 'info',
};

/** @type {import('esbuild').BuildOptions[]} */
const builds = [
    {
        ...common,
        entryPoints: ['src/extension/extension.ts'],
        outfile: 'dist/extension.js',
        platform: 'node',
        format: 'cjs',
        target: 'node20',
        external: ['vscode'],
    },
    {
        ...common,
        entryPoints: ['src/extension/extension.ts'],
        outfile: 'dist/web/extension.js',
        platform: 'browser',
        format: 'cjs',
        target: 'es2022',
        external: ['vscode'],
        mainFields: ['browser', 'module', 'main'],
    },
    {
        ...common,
        entryPoints: ['src/webview/preview.ts'],
        outfile: 'dist/webview/preview.js',
        platform: 'browser',
        format: 'iife',
        target: 'es2022',
    },
];

// Start from an empty dist/ so no stale files (e.g. source maps) get packaged.
rmSync('dist', { recursive: true, force: true });

const contexts = await Promise.all(builds.map((options) => esbuild.context(options)));
if (watch) {
    await Promise.all(contexts.map((context) => context.watch()));
} else {
    await Promise.all(contexts.map((context) => context.rebuild()));
    await Promise.all(contexts.map((context) => context.dispose()));
}
