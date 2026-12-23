import { cp, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
// Reuse esbuild already present in the monorepo (via apps/web/vite or apps/api/tsx) — zero new downloads.
let esbuild;
for (const candidate of [
  resolve('node_modules/esbuild'),
  resolve('../web/node_modules/vite/node_modules/esbuild'),
  resolve('../../node_modules/esbuild'),
]) {
  try {
    esbuild = require(candidate);
    break;
  } catch {
    // try next
  }
}
if (!esbuild) {
  const { readdirSync } = await import('node:fs');
  const pnpmDir = resolve('../../node_modules/.pnpm');
  const match = readdirSync(pnpmDir).find((name) => name.startsWith('esbuild@'));
  if (!match) throw new Error('Could not locate esbuild in workspace node_modules.');
  esbuild = require(resolve(pnpmDir, match, 'node_modules/esbuild'));
}

await mkdir('dist', { recursive: true });

await Promise.all([
  esbuild.build({
    entryPoints: ['src/background.ts'],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    outfile: 'dist/background.js',
  }),
  esbuild.build({
    entryPoints: ['src/content.ts'],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: 'dist/content.js',
  }),
  esbuild.build({
    entryPoints: ['src/popup.ts'],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    outfile: 'dist/popup.js',
  }),
  esbuild.build({
    entryPoints: ['src/sidepanel.ts'],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    outfile: 'dist/sidepanel.js',
  }),
]);

await Promise.all([
  cp('manifest.json', 'dist/manifest.json'),
  cp('popup.html', 'dist/popup.html'),
  cp('popup.css', 'dist/popup.css'),
  cp('sidepanel.html', 'dist/sidepanel.html'),
  cp('sidepanel.css', 'dist/sidepanel.css'),
]);

console.log('Chrome extension built cleanly to apps/extension/dist/');
