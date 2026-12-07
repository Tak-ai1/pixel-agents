#!/usr/bin/env node
// Lab fork (ADR-016), CI only: starts the QG server against the fake broadcaster, checks that
// its WebSocket is read-only, and screenshots the office (qg-shots/) for review.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { chromium } from '@playwright/test';
import WebSocket from 'ws';

const token = 'ci-'.padEnd(40, 'x');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-'));
const tokenFile = path.join(home, 'jeton');
fs.writeFileSync(tokenFile, token);
const shots = path.resolve('qg-shots');
fs.mkdirSync(shots, { recursive: true });
const procs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => {
  console.error(`ÉCHEC : ${msg}`);
  for (const p of procs) p.kill();
  process.exit(1);
};

function run(cmd, args, env) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: 'inherit' });
  procs.push(p);
  return p;
}

run('node', ['scripts/lab/fake-flux.mjs', '9999'], { FAKE_FLUX_TOKEN: token });
run('node', ['dist-qg/qg.js'], {
  HOME: home,
  LAB_QG_FLUX_URL: 'http://127.0.0.1:9999/v1/flux',
  LAB_QG_FLUX_TOKEN_FILE: tokenFile,
  LAB_QG_PORT: '8080',
  LAB_QG_HOST: '127.0.0.1',
});

let up = false;
for (let i = 0; i < 60 && !up; i++) {
  await sleep(500);
  up = await fetch('http://127.0.0.1:8080/healthz').then((r) => r.ok, () => false);
}
if (!up) fail('le serveur QG ne répond pas');
for (const p of ['/api/hooks/claude', '/terminal/1', '/api/usage/claude']) {
  const r = await fetch(`http://127.0.0.1:8080${p}`, { method: 'POST', body: '{}' });
  if (r.status !== 404) fail(`${p} répond ${r.status} (attendu : 404)`);
}

// Read-only: a write is refused, the office is told it is read-only.
const seen = [];
await new Promise((resolve, reject) => {
  const ws = new WebSocket('ws://127.0.0.1:8080/ws');
  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'saveLayout', layout: { version: 1, cols: 1, rows: 1 } }));
    ws.send(JSON.stringify({ type: 'webviewReady' }));
  });
  ws.on('message', (data) => seen.push(JSON.parse(data.toString())));
  ws.on('error', reject);
  setTimeout(() => {
    ws.close();
    resolve();
  }, 7000);
});
const access = seen.find((m) => m.type === 'officeAccess');
if (!access || access.readOnly !== true) fail('le bureau ne se dit pas en lecture seule');
if (!seen.some((m) => m.type === 'layoutLoaded')) fail('pas de plan reçu');
if (!seen.some((m) => m.type === 'labScene')) fail('pas de scène du lab reçue');
const layout = seen.find((m) => m.type === 'layoutLoaded').layout;
if (layout?.layoutRevision !== 2) fail(`plan de révision ${layout?.layoutRevision}, attendu 2`);
console.log(`WebSocket : lecture seule, ${seen.length} messages, plan QG révision 2`);

const browser = await chromium.launch();
const errors = [];
async function shoot(name, effects, times) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  if (effects) {
    await page.addInitScript((m) => localStorage.setItem('pixel-agents.lab.effects', m), effects);
  }
  await page.goto('http://127.0.0.1:8080/');
  let elapsed = 0;
  for (const [at, suffix] of times) {
    await sleep(at - elapsed);
    elapsed = at;
    await page.screenshot({ path: path.join(shots, `${name}-${suffix}.png`) });
  }
  await page.close();
}
await shoot('qg', null, [
  [2500, '1-arrivee'],
  [7000, '2-reunion'],
  [14000, '3-escorte'],
  [24000, '4-cellules'],
]);
await shoot('qg-coupe', 'coupe', [[12000, 'scene']]);
await browser.close();
for (const p of procs) p.kill();
if (errors.length) fail(`erreurs dans la page :\n${errors.join('\n')}`);
console.log(`Captures dans ${shots}`);
