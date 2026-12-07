#!/usr/bin/env node
// Lab fork (ADR-016): bundles the QG server into dist-qg/, next to the built webview and the
// bundled assets. Run after `npm run build:webview` (which fills dist/webview and dist/assets).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = path.join(root, 'dist-qg');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(root, 'server/src/lab/qg/qgServer.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node22',
  minify: true,
  outfile: path.join(out, 'qg.js'),
  external: ['fastify', '@fastify/websocket', '@fastify/static', '@fastify/cors', '@lydell/node-pty', 'node-pty'],
  logLevel: 'warning',
});

for (const dir of ['webview', 'assets']) {
  const src = path.join(root, 'dist', dir);
  if (!fs.existsSync(src)) throw new Error(`dist/${dir} manquant : lancer d'abord le build du webview`);
  fs.cpSync(src, path.join(out, dir), { recursive: true });
}
console.log('QG: dist-qg/ prêt');
