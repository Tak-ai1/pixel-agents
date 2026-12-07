#!/usr/bin/env node
// Lab fork (ADR-016), CI only: a stand-in for the lab broadcaster, replaying a scripted scene
// (a meeting at the Conseil, intruders escorted to the cells, an action waiting) so the QG
// can be screenshotted. Same SSE shape as the real one: `instantane`, then `evenement`.
//
//   FAKE_FLUX_TOKEN=... node scripts/lab/fake-flux.mjs 9999

import http from 'node:http';

const port = Number(process.argv[2] ?? 9999);
const token = process.env.FAKE_FLUX_TOKEN ?? '';
const start = Date.now() / 1000;
const ts = (s) => start - 600 + s;

const history = [
  { type: 'tour.debut', agent: 'future', prenom: 'Lina', mode: 'texte', ts: ts(10) },
  { type: 'tour.fin', agent: 'future', issue: 'ok', ts: ts(40) },
  { type: 'intrus.arrivee', id: 'h1', pays: 'Brésil', ts: ts(100) },
  { type: 'intrus.depart', id: 'h1', ts: ts(130) },
  { type: 'rapport.debut', semaine: '2026-W50', ts: ts(200) },
  { type: 'rapport.fin', semaine: '2026-W50', issue: 'ok', ts: ts(260) },
];

const snapshot = {
  ts: start,
  agents: {
    alfred: { occupe: false },
    socrate: { occupe: false },
    future: { occupe: false },
    ember: { occupe: true, depuis: start, prenom: 'Sam', mode: 'texte' },
  },
  outils: {},
  delegations: {},
  courtier: { attentes: {}, coupe_circuit: false },
  rapport: null,
  intrus: { presents: {}, autres: 0 },
  historique: history,
};

// [delay in seconds, event]
const script = [
  [1, { type: 'tour.debut', agent: 'alfred', prenom: 'Hamid', mode: 'voix' }],
  [2, { type: 'delegation.debut', de: 'alfred', vers: 'socrate', id: 'd1' }],
  [3, { type: 'outil.debut', agent: 'socrate', outil: 'etat_hote', id: 'o1' }],
  [4, { type: 'intrus.arrivee', id: 'z1', pays: 'Chine' }],
  [6, { type: 'intrus.arrivee', id: 'z2', pays: 'Roumanie' }],
  [8, { type: 'courtier.attente', id: 'a1', action: 'redemarrage', cible: 'grafana' }],
  [9, { type: 'intrus.arrivee', id: 'z3', pays: 'États-Unis' }],
];

http
  .createServer((req, res) => {
    if (req.url !== '/v1/flux' || req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write(`event: instantane\ndata: ${JSON.stringify(snapshot)}\n\n`);
    const timers = script.map(([delay, event]) =>
      setTimeout(() => {
        res.write(`event: evenement\ndata: ${JSON.stringify({ ...event, ts: Date.now() / 1000 })}\n\n`);
      }, delay * 1000),
    );
    const beat = setInterval(() => res.write(': battement\n\n'), 15_000);
    req.on('close', () => {
      timers.forEach(clearTimeout);
      clearInterval(beat);
    });
  })
  .listen(port, '127.0.0.1', () => console.log(`fake flux on ${port}`));
