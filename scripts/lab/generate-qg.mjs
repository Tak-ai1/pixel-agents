#!/usr/bin/env node
// Lab fork: generates the "QG néon" office (ADR-016) — the default layout (revision 2) and the
// lab furniture sprites (original pixel art, drawn here in code). No dependency: node:zlib only.
//
//   node scripts/lab/generate-qg.mjs
//
// Outputs (committed): webview-ui/public/assets/default-layout-2.json and
// webview-ui/public/assets/furniture/LAB_* (manifest.json + PNG).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const assets = path.join(root, 'webview-ui', 'public', 'assets');

// ── PNG writer (RGBA, filter 0) ─────────────────────────────────────────────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── Tiny pixel canvas ───────────────────────────────────────────────────────

class Sprite {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.px = Buffer.alloc(w * h * 4);
  }
  set(x, y, hex) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || !hex) return;
    const v = parseInt(hex.slice(1), 16);
    const i = (y * this.w + x) * 4;
    this.px[i] = (v >> 16) & 0xff;
    this.px[i + 1] = (v >> 8) & 0xff;
    this.px[i + 2] = v & 0xff;
    this.px[i + 3] = 255;
  }
  rect(x, y, w, h, hex) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, hex);
  }
  frame(x, y, w, h, hex) {
    this.rect(x, y, w, 1, hex);
    this.rect(x, y + h - 1, w, 1, hex);
    this.rect(x, y, 1, h, hex);
    this.rect(x + w - 1, y, 1, h, hex);
  }
  png() {
    return encodePng(this.w, this.h, this.px);
  }
}

// Néon nuit palette (ADR-016, QG.3)
const C = {
  ink: '#07040f',
  body: '#161127',
  body2: '#221a3b',
  edge: '#33285a',
  steel: '#4a3f78',
  cyan: '#19f0ff',
  cyanDim: '#0d7f8c',
  magenta: '#ff2bd6',
  magentaDim: '#8c1676',
  amber: '#ffb020',
  amberDim: '#8a5a0c',
  red: '#ff2a3d',
  green: '#3dff8c',
  paper: '#d8d0ff',
};

function rack() {
  const s = new Sprite(16, 32);
  s.rect(1, 2, 14, 30, C.body);
  s.frame(1, 2, 14, 30, C.edge);
  s.rect(2, 3, 12, 1, C.steel);
  for (let u = 0; u < 8; u++) {
    const y = 5 + u * 3;
    s.rect(3, y, 10, 2, C.body2);
    s.set(4, y, u % 3 === 0 ? C.cyan : C.green);
    s.set(6, y, u % 2 ? C.magenta : C.cyanDim);
    s.rect(9, y + 1, 3, 1, C.edge);
  }
  s.rect(1, 31, 14, 1, C.ink);
  return s;
}

function holoTable() {
  const s = new Sprite(48, 32);
  // pedestal
  s.rect(18, 20, 12, 10, C.body);
  s.frame(18, 20, 12, 10, C.edge);
  // table top (ellipse-ish slab)
  s.rect(4, 12, 40, 9, C.body2);
  s.rect(2, 14, 44, 5, C.body2);
  s.rect(4, 12, 40, 1, C.steel);
  s.rect(2, 18, 44, 1, C.edge);
  // emitter ring
  s.rect(14, 14, 20, 3, C.ink);
  s.rect(15, 15, 18, 1, C.cyan);
  for (let x = 6; x < 42; x += 6) s.set(x, 16, C.magenta);
  s.rect(0, 30, 48, 2, C.ink);
  return s;
}

function vault() {
  const s = new Sprite(32, 32);
  s.rect(1, 4, 30, 27, C.body);
  s.frame(1, 4, 30, 27, C.steel);
  s.frame(4, 7, 24, 21, C.edge);
  // dial
  s.rect(12, 13, 8, 8, C.body2);
  s.frame(12, 13, 8, 8, C.amberDim);
  s.rect(15, 16, 2, 2, C.amber);
  // bolts and status strip
  for (const [x, y] of [
    [6, 9],
    [25, 9],
    [6, 25],
    [25, 25],
  ])
    s.set(x, y, C.steel);
  s.rect(8, 23, 16, 1, C.amberDim);
  s.rect(1, 31, 30, 1, C.ink);
  return s;
}

function bunk() {
  const s = new Sprite(16, 16);
  s.rect(1, 4, 14, 10, C.body2);
  s.frame(1, 4, 14, 10, C.edge);
  s.rect(2, 5, 12, 4, '#2d2550');
  s.rect(2, 5, 4, 3, C.paper);
  s.rect(1, 14, 14, 2, C.ink);
  return s;
}

function mapScreen() {
  const s = new Sprite(48, 32);
  s.rect(0, 2, 48, 26, C.edge);
  s.rect(2, 4, 44, 22, '#060a18');
  // faint graticule; continents and pins are drawn live by the lab render pass
  for (let x = 4; x < 46; x += 6) s.rect(x, 4, 1, 22, '#0b1630');
  for (let y = 6; y < 26; y += 5) s.rect(2, y, 44, 1, '#0b1630');
  s.rect(20, 28, 8, 3, C.body);
  s.rect(16, 31, 16, 1, C.ink);
  return s;
}

function printer() {
  const s = new Sprite(16, 32);
  s.rect(1, 12, 14, 19, C.body);
  s.frame(1, 12, 14, 19, C.edge);
  s.rect(3, 14, 10, 2, C.ink);
  s.rect(4, 6, 8, 8, C.paper);
  s.rect(5, 8, 6, 1, C.steel);
  s.rect(5, 10, 5, 1, C.steel);
  s.set(12, 18, C.green);
  s.set(12, 20, C.magenta);
  s.rect(3, 24, 10, 1, C.cyanDim);
  s.rect(1, 31, 14, 1, C.ink);
  return s;
}

function console_() {
  const s = new Sprite(32, 32);
  s.rect(1, 14, 30, 16, C.body);
  s.frame(1, 14, 30, 16, C.edge);
  s.rect(3, 4, 26, 11, C.edge);
  s.rect(4, 5, 24, 9, '#061018');
  s.rect(6, 7, 10, 1, C.cyanDim);
  s.rect(6, 9, 14, 1, C.cyanDim);
  s.rect(6, 11, 7, 1, C.magentaDim);
  for (let x = 4; x < 28; x += 3) s.set(x, 18, x % 2 ? C.cyan : C.steel);
  s.rect(1, 30, 30, 2, C.ink);
  return s;
}

const FURNITURE = [
  { id: 'LAB_RACK', name: 'Baie de serveurs', category: 'electronics', sprite: rack(), fw: 1, fh: 2, bg: 1 },
  { id: 'LAB_HOLO_TABLE', name: 'Table holographique', category: 'misc', sprite: holoTable(), fw: 3, fh: 2, bg: 1 },
  { id: 'LAB_VAULT', name: 'Coffre des signatures', category: 'misc', sprite: vault(), fw: 2, fh: 2, bg: 1 },
  { id: 'LAB_BUNK', name: 'Couchette', category: 'misc', sprite: bunk(), fw: 1, fh: 1, bg: 0 },
  { id: 'LAB_MAP', name: 'Carte des intrus', category: 'electronics', sprite: mapScreen(), fw: 3, fh: 2, bg: 1 },
  { id: 'LAB_PRINTER', name: 'Imprimante du rapport', category: 'electronics', sprite: printer(), fw: 1, fh: 2, bg: 1 },
  { id: 'LAB_CONSOLE', name: 'Console de garde', category: 'electronics', sprite: console_(), fw: 2, fh: 2, bg: 1 },
];

for (const f of FURNITURE) {
  const dir = path.join(assets, 'furniture', f.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${f.id}.png`), f.sprite.png());
  const manifest = {
    id: f.id,
    name: f.name,
    category: f.category,
    type: 'asset',
    canPlaceOnWalls: false,
    canPlaceOnSurfaces: false,
    backgroundTiles: f.bg,
    file: `${f.id}.png`,
    width: f.sprite.w,
    height: f.sprite.h,
    footprintW: f.fw,
    footprintH: f.fh,
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

// ── Layout ──────────────────────────────────────────────────────────────────
// One character per tile. '#' wall, ' ' void; letters are floors, mapped to an area label,
// a floor pattern and a colour below. Lower-case = same zone, but left without an area label
// (seats there stay "unzoned", where Claude Code sessions sit).

const MAP = [
  '                                            ', //  0
  '############################################', //  1  glass façade (north)
  '#CCCCCCCCCCC#AAAASSSSFFFFEEEEE#RRRRRRRRRRRR#', //  2
  '#CCCCCCCCCCC#AAAASSSSFFFFEEEEE#RRRRRRRRRRRR#', //  3
  '#CCCCCCCCCCC#AAAASSSSFFFFEEEEE#RRRRRRRRRRRR#', //  4
  '#CCCCCCCCCCC#AAAASSSSFFFFEEEEE#IIIIIIKKKKKK#', //  5
  '#CCCCCCCCCCC#AAAASSSSFFFFEEEEE#IIIIIIKKKKKK#', //  6
  '#CCCCCCCCCCC#AAAASSSSFFFFEEEEE#IIIIIIKKKKKK#', //  7
  '#CCCCCCCCCCC#AAAASSSSFFFFEEEEE#IIIIIIKKKKKK#', //  8
  '#CCCCCCCCCCC#AAAASSSSFFFFEEEEE#IIIIIIKKKKKK#', //  9
  '######hh#############hh##############hh#####', // 10
  '#hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh#', // 11
  '#hhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhhh#', // 12
  '########hh############hh####################', // 13
  '#DDDDDDDDDDPPPPP#GGGGGGGGGGG#LL#MM#NN#OO#QQ#', // 14
  '#DDDDDDDDDDPPPPP#GGGGGGGGGGG#LL#MM#NN#OO#QQ#', // 15
  '#DDDDDDDDDDPPPPP#GGGGGGGGGGG#LL#MM#NN#OO#QQ#', // 16
  '#DDDDDDDDDDPPPPP#GGGGGGGGGGG#LL#MM#NN#OO#QQ#', // 17
  '#DDDDDDDDDDPPPPP#GGGGGGGGGGG#JJJJJJJJJJJJJJ#', // 18
  '#DDDDDDDDDDDDDDD#GGGGGGGGGGGGJJJJJJJJJJJJJJ#', // 19
  '#DDDDDDDDDDDDDDD#GGGGGGGGGGGGJJJJJJJJJJJJJJ#', // 20
  '#DDDDDDDDDDDDDDD#GGGGGGGGGGG#JJJJJJJJJJJJJJ#', // 21
  '#DDDDDDDDDDDDDDD#GGGGGGGGGGG#JJJJJJJJJJJJJJ#', // 22
  '#DDDDDDDDDDDDDDD#GGGGGGGGGGG#JJJJJJJJJJJJJJ#', // 23
  '#DDDDDDDDDDDDDDD#GGGGXXXXGGG#JJJJJJJJJJJJJJ#', // 24
  '#DDDDDDDDDDDDDDD#GGGGXXXXGGG#JJJJJJJJJJJJJJ#', // 25
  '#DDDDDDDDDDDDDDD#GGGGXXXXGGG#JJJJJJJJJJJJJJ#', // 26
  '#DDDDDDDDDDDDDDD#GGGGXXXXGGG#JJJJJJJJJJJJJJ#', // 27
  '######################XX####################', // 28  Sas door (PORT 22)
  '                                            ', // 29
];

// letter → [area label | null, floor pattern (1-9), colour]
const hsl = (h, s, b, c) => ({ h, s, b, c, colorize: true });
const ZONES = {
  C: ['Conseil', 7, hsl(232, 45, -48, -20)],
  A: ['Pont', 1, hsl(268, 42, -52, -22)],
  S: ['SOC', 1, hsl(205, 45, -52, -22)],
  F: ['Coaching', 1, hsl(150, 35, -55, -22)],
  E: ['Bibliothèque', 1, hsl(300, 38, -52, -22)],
  R: ['Serveurs', 5, hsl(190, 40, -55, -20)],
  I: ['Imprimerie', 1, hsl(250, 35, -52, -22)],
  K: ['Coffre', 1, hsl(38, 45, -55, -25)],
  h: [null, 9, hsl(258, 30, -62, -15)],
  D: ['DEV', 3, hsl(285, 40, -54, -20)],
  P: ['Phare', 1, hsl(140, 40, -55, -22)],
  G: ['Garde', 5, hsl(215, 40, -56, -20)],
  X: ['Sas', 5, hsl(355, 45, -52, -18)],
  J: ['Prison', 5, hsl(345, 30, -60, -18)],
  L: ['Cellule 1', 5, hsl(355, 50, -56, -18)],
  M: ['Cellule 2', 5, hsl(355, 50, -56, -18)],
  N: ['Cellule 3', 5, hsl(355, 50, -56, -18)],
  O: ['Cellule 4', 5, hsl(355, 50, -56, -18)],
  Q: ['Cellule 5', 5, hsl(355, 50, -56, -18)],
};
const WALL = hsl(262, 38, -66, -10);
const AREA_COLORS = {
  Conseil: '#19f0ff',
  Pont: '#ff2bd6',
  SOC: '#3aa0ff',
  Coaching: '#3dff8c',
  Bibliothèque: '#d36bff',
  Serveurs: '#19c8ff',
  Imprimerie: '#a8a0ff',
  Coffre: '#ffb020',
  DEV: '#ff2bd6',
  Phare: '#4dff9a',
  Garde: '#3aa0ff',
  Sas: '#ff2a3d',
  Prison: '#ff2a3d',
  'Cellule 1': '#ff2a3d',
  'Cellule 2': '#ff2a3d',
  'Cellule 3': '#ff2a3d',
  'Cellule 4': '#ff2a3d',
  'Cellule 5': '#ff2a3d',
};

const rows = MAP.length;
const cols = MAP[0].length;
for (const [i, line] of MAP.entries()) {
  if (line.length !== cols) throw new Error(`row ${i}: ${line.length} columns, expected ${cols}`);
}

const tiles = [];
const tileColors = [];
const areaTiles = [];
for (const line of MAP) {
  for (const ch of line) {
    if (ch === ' ') {
      tiles.push(255);
      tileColors.push(null);
      areaTiles.push(null);
    } else if (ch === '#') {
      tiles.push(0);
      tileColors.push(WALL);
      areaTiles.push(null);
    } else {
      const zone = ZONES[ch];
      if (!zone) throw new Error(`unknown tile '${ch}'`);
      tiles.push(zone[1]);
      tileColors.push(zone[2]);
      areaTiles.push(zone[0]);
    }
  }
}

let n = 0;
const furniture = [];
const place = (type, col, row) => {
  furniture.push({ uid: `qg-${String(++n).padStart(3, '0')}`, type, col, row });
};
// Desk facing up: desk 3×2, PC on it, bench below (the seat).
const desk = (col, row, pc = 'PC_FRONT_OFF') => {
  place('DESK_FRONT', col, row);
  place(pc, col + 1, row);
  place('CUSHIONED_BENCH', col + 1, row + 2);
};

// Conseil: holographic table, nothing to sit on (meetings stand around it).
place('LAB_HOLO_TABLE', 5, 5);
place('WHITEBOARD', 2, 0);
place('LARGE_PAINTING', 8, 0);
place('LARGE_PLANT', 1, 7);
place('PLANT', 10, 2);

// Pont, SOC, Coaching, Bibliothèque: one desk each.
desk(13, 3);
desk(17, 3);
desk(21, 3);
desk(26, 3);
place('CLOCK', 15, 0);
place('SMALL_PAINTING', 19, 0);
place('HANGING_PLANT', 23, 0);
place('DOUBLE_BOOKSHELF', 26, 0);
place('BOOKSHELF', 28, 1);
place('PLANT_2', 29, 8);
place('POT', 13, 9);

// Serveurs: a row of racks; Imprimerie and Coffre below.
for (const c of [31, 32, 33, 34, 36, 37, 38, 39, 41, 42]) place('LAB_RACK', c, 2);
desk(32, 6);
place('LAB_PRINTER', 35, 5);
desk(38, 6);
place('LAB_VAULT', 41, 5);

// Hall decor.
place('PLANT', 1, 11);
place('BIN', 42, 12);

// DEV: five desks (unzoned seats are handled below), a coffee corner. The sixth desk, top
// right, is the Phare: Argus's watch post (ADR-019), a zone of its own.
for (const r of [15, 20]) for (const c of [2, 7, 12]) desk(c, r, 'PC_FRONT_OFF');
place('COFFEE_TABLE', 3, 25);
place('LARGE_PLANT', 13, 25);
place('PLANT_2', 1, 24);

// Garde: consoles and the intruders' map, no chairs (guards stand).
place('LAB_CONSOLE', 18, 15);
place('LAB_MAP', 22, 15);
place('LAB_CONSOLE', 25, 15);
place('PLANT', 26, 22);

// Prison: one bunk per cell.
for (const c of [29, 32, 35, 38, 41]) place('LAB_BUNK', c, 14);

// Seats of the DEV lab stay without an area label: Claude Code sessions (no Directory) take
// unzoned seats first, lab agents take the seats of their own areas.
for (const f of furniture) {
  if (f.type !== 'CUSHIONED_BENCH') continue;
  const i = f.row * cols + f.col;
  if (areaTiles[i] === 'DEV') areaTiles[i] = null;
}

const labels = [...new Set(areaTiles.filter(Boolean))];
const layout = {
  version: 1,
  cols,
  rows,
  layoutRevision: 2,
  tiles,
  tileColors,
  furniture,
  areas: labels.map((label) => ({ label, color: AREA_COLORS[label] ?? '#19f0ff' })),
  areaTiles,
};
fs.writeFileSync(path.join(assets, 'default-layout-2.json'), `${JSON.stringify(layout)}\n`);
console.log(
  `QG: ${cols}×${rows}, ${furniture.length} meubles, ${labels.length} zones, ${FURNITURE.length} sprites`,
);
