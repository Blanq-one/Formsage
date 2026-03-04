/**
 * FormSage Build Script
 * Bundles the content script (which can't use ES modules natively)
 * Popup, options, and service worker use native ES module imports.
 */

import * as esbuild from 'esbuild';

const isWatch = process.argv.includes('--watch');

const contentScriptConfig = {
    entryPoints: ['src/content/content-script.js'],
    bundle: true,
    outfile: 'src/content/content-script.bundle.js',
    format: 'iife',
    target: ['chrome110'],
    minify: false,
    sourcemap: false,
    logLevel: 'info',
};

async function build() {
    try {
        await esbuild.build(contentScriptConfig);
        console.log('Build complete');
    } catch (error) {
        console.error('Build failed:', error);
        process.exit(1);
    }
}

async function watch() {
    try {
        const ctx = await esbuild.context(contentScriptConfig);
        await ctx.watch();
        console.log('Watching for changes...');
    } catch (error) {
        console.error('Watch setup failed:', error);
        process.exit(1);
    }
}

if (isWatch) {
    watch();
} else {
    build();
}
