/**
 * Lab fork (ADR-016, QG néon): the "Néon nuit" render pass, drawn over the upstream frame.
 *
 *   night grade → floor grid → glass façade (city, rain, traffic) → lights (screens, racks,
 *   holo table, vault, cells, door) → signs → staging overlays (meeting beam, laser bars,
 *   guards' visors, map pins) → CRT and vignette → HUD and ticker (screen space).
 *
 * Everything is procedural: no image is loaded. "sobre" drops the motion-heavy parts (rain,
 * traffic, flicker, CRT); "coupé" keeps only what carries information (bars, pins, HUD).
 */

import type { OfficeState } from '../office/engine/officeState.js';
import type { Character, OfficeLayout } from '../office/types.js';
import { TILE_SIZE, TileType } from '../office/types.js';
import { labDirector } from './director.js';
import { type LabEffects, labEffects } from './effects.js';
import { getLabScene, type LabScene } from './scene.js';
import { countryPixel, MAP_H, MAP_W, WORLD } from './worldMap.js';

export interface LabFrame {
  offsetX: number;
  offsetY: number;
  zoom: number;
  width: number;
  height: number;
}

const NEON = {
  cyan: '#19f0ff',
  magenta: '#ff2bd6',
  violet: '#9b5cff',
  amber: '#ffb020',
  red: '#ff2a3d',
  green: '#3dff8c',
  ink: '#05020f',
};

/** Signs per area: text and colour. */
const SIGNS: Record<string, [string, string]> = {
  Conseil: ['CONSEIL', NEON.cyan],
  Pont: ['ALFRED', NEON.magenta],
  SOC: ['SOC', '#3aa0ff'],
  Coaching: ['COACH', NEON.green],
  Bibliothèque: ['BIBLIO', '#d36bff'],
  Serveurs: ['SERVEURS', NEON.cyan],
  Imprimerie: ['RAPPORT', '#a8a0ff'],
  Coffre: ['COFFRE', NEON.amber],
  DEV: ['DEV', NEON.magenta],
  Phare: ['VEILLE', '#4dff9a'],
  Garde: ['GARDE', '#3aa0ff'],
  Prison: ['POT DE MIEL', NEON.red],
  Sas: ['PORT 22', NEON.red],
};

const LIGHTS: Record<string, { color: string; radius: number; alpha: number }> = {
  LAB_RACK: { color: NEON.cyan, radius: 1.6, alpha: 0.28 },
  LAB_HOLO_TABLE: { color: NEON.cyan, radius: 3.2, alpha: 0.45 },
  LAB_VAULT: { color: NEON.amber, radius: 2.2, alpha: 0.22 },
  LAB_MAP: { color: '#3aa0ff', radius: 2.6, alpha: 0.32 },
  LAB_CONSOLE: { color: NEON.cyan, radius: 2, alpha: 0.3 },
  LAB_PRINTER: { color: NEON.magenta, radius: 1.6, alpha: 0.25 },
};

/** Countries seen recently stay lit on the map for a while (ms). */
const SEEN_MS = 10 * 60_000;
const seen = new Map<string, number>();

let tickerOffset = 0;
let lastNow = 0;

function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function glow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha: number,
): void {
  if (r <= 0 || alpha <= 0) return;
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
}

export function renderLab(ctx: CanvasRenderingContext2D, office: OfficeState, f: LabFrame): void {
  const layout = office.getLayout();
  const scene = getLabScene();
  const fx = labEffects();
  const t = labDirector.time;
  const now = Date.now();
  const dt = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 0;
  lastNow = now;
  const z = f.zoom;
  const S = (wx: number) => f.offsetX + wx * z;
  const T = (wy: number) => f.offsetY + wy * z;
  const mapW = layout.cols * TILE_SIZE * z;
  const mapH = layout.rows * TILE_SIZE * z;

  ctx.save();
  if (fx !== 'coupe') {
    // Night: everything sinks into violet; lights are added back below.
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = '#6150a8';
    ctx.fillRect(f.offsetX, f.offsetY, mapW, mapH);
    ctx.globalCompositeOperation = 'lighter';
    drawGrid(ctx, layout, office, S, T, z);
    drawFacade(ctx, layout, office, S, T, z, t, fx);
    drawLights(ctx, layout, S, T, z, t, scene, fx);
    drawAreaWash(ctx, S, T, z, t, scene);
  }
  ctx.globalCompositeOperation = 'source-over';
  drawSigns(ctx, S, T, z, t, fx);
  drawCells(ctx, S, T, z, t, fx);
  drawMeetings(ctx, office, S, T, z, t, scene, fx);
  drawCharactersFx(ctx, office, S, T, z, t, scene, fx);
  drawMap(ctx, layout, S, T, z, t, scene, now);
  if (fx === 'complet') drawCrt(ctx, f);
  ctx.restore();
  drawHud(ctx, f, scene, dt, fx);
}

// ── Floor grid ──────────────────────────────────────────────────────────────

function drawGrid(
  ctx: CanvasRenderingContext2D,
  layout: OfficeLayout,
  office: OfficeState,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
): void {
  const map = office.tileMap;
  ctx.strokeStyle = 'rgba(25,240,255,0.10)';
  ctx.lineWidth = Math.max(1, z * 0.25);
  ctx.beginPath();
  for (let r = 0; r < layout.rows; r++) {
    for (let c = 0; c < layout.cols; c++) {
      const tile = map[r]?.[c];
      if (tile === undefined || tile === TileType.WALL || tile === TileType.VOID) continue;
      const x = S(c * TILE_SIZE);
      const y = T(r * TILE_SIZE);
      ctx.moveTo(x, y);
      ctx.lineTo(x + TILE_SIZE * z, y);
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + TILE_SIZE * z);
    }
  }
  ctx.stroke();
}

// ── Glass façade: the city at night behind the north wall ────────────────────

function facadeTiles(layout: OfficeLayout, office: OfficeState): number[][] {
  // Wall tiles of the top rows with floor right below: [col, row]
  const out: number[][] = [];
  const map = office.tileMap;
  for (let r = 0; r < Math.min(3, layout.rows - 1); r++) {
    for (let c = 0; c < layout.cols; c++) {
      if (map[r]?.[c] !== TileType.WALL) continue;
      const below = map[r + 1]?.[c];
      if (below !== undefined && below !== TileType.WALL && below !== TileType.VOID)
        out.push([c, r]);
    }
  }
  return out;
}

function drawFacade(
  ctx: CanvasRenderingContext2D,
  layout: OfficeLayout,
  office: OfficeState,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
  t: number,
  fx: LabEffects,
): void {
  const tiles = facadeTiles(layout, office);
  if (tiles.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.beginPath();
  for (const [c, r] of tiles) {
    ctx.rect(S(c * TILE_SIZE), T((r - 1) * TILE_SIZE + 5), TILE_SIZE * z, (TILE_SIZE + 10) * z);
  }
  ctx.clip();
  const top = T((tiles[0][1] - 1) * TILE_SIZE + 5);
  const bottom = top + (TILE_SIZE + 10) * z;
  const left = S(0);
  const width = layout.cols * TILE_SIZE * z;
  // Sky
  const sky = ctx.createLinearGradient(0, top, 0, bottom);
  sky.addColorStop(0, '#120428');
  sky.addColorStop(0.6, '#2a0b45');
  sky.addColorStop(1, '#4a1250');
  ctx.fillStyle = sky;
  ctx.fillRect(left, top, width, bottom - top);
  // Skyline, two depths; lit windows twinkle
  for (let layer = 0; layer < 2; layer++) {
    const step = (layer === 0 ? 5 : 7) * z;
    const drift = fx === 'complet' ? (t * (layer === 0 ? 1.5 : 4)) % 400 : 0;
    for (let i = -2; i * step < width + step * 2; i++) {
      const k = i + Math.floor(drift / step) + layer * 1000;
      const h = (0.35 + hash(k) * 0.6) * (bottom - top) * (layer === 0 ? 0.9 : 0.7);
      const x = left + i * step - (drift % step);
      const w = step * (0.7 + hash(k + 7) * 0.5);
      ctx.fillStyle = layer === 0 ? '#1a0f33' : '#0b0618';
      ctx.fillRect(x, bottom - h, w, h);
      for (let wy = bottom - h + 2 * z; wy < bottom - z; wy += 2.5 * z) {
        for (let wx = x + z; wx < x + w - z; wx += 2 * z) {
          const lit = hash(k * 31 + Math.floor(wy) * 7 + Math.floor(wx));
          if (lit < 0.72) continue;
          const on = fx !== 'complet' || hash(lit * 999 + Math.floor(t / 3)) > 0.08;
          if (!on) continue;
          ctx.fillStyle = lit > 0.93 ? NEON.magenta : lit > 0.85 ? NEON.cyan : '#ffd27a';
          ctx.globalAlpha = layer === 0 ? 0.45 : 0.85;
          ctx.fillRect(wx, wy, z * 0.8, z * 0.8);
          ctx.globalAlpha = 1;
        }
      }
      if (hash(k + 3) > 0.82) {
        // rooftop neon strip
        ctx.fillStyle = hash(k + 5) > 0.5 ? NEON.magenta : NEON.cyan;
        ctx.globalAlpha = 0.8;
        ctx.fillRect(x, bottom - h, w, Math.max(1, z * 0.6));
        ctx.globalAlpha = 1;
      }
    }
  }
  // Big sign over the city
  ctx.globalCompositeOperation = 'lighter';
  const cx = left + width / 2;
  ctx.font = `bold ${Math.round(9 * z)}px "Courier New", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const flick = fx === 'complet' && hash(Math.floor(t * 8)) < 0.04 ? 0.35 : 1;
  ctx.shadowColor = NEON.magenta;
  ctx.shadowBlur = 10 * z;
  ctx.fillStyle = NEON.magenta;
  ctx.globalAlpha = 0.9 * flick;
  ctx.fillText('LAB//QG', cx, top + (bottom - top) * 0.32);
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  if (fx === 'complet') {
    // Traffic: flying cars cross the sky
    for (let i = 0; i < 6; i++) {
      const speed = (18 + hash(i) * 30) * z;
      const dirSign = i % 2 ? 1 : -1;
      const span = width + 40 * z;
      const pos = (t * speed + hash(i + 11) * span) % span;
      const x = dirSign > 0 ? left - 20 * z + pos : left + width + 20 * z - pos;
      const y = top + (0.15 + hash(i + 21) * 0.5) * (bottom - top);
      ctx.fillStyle = i % 3 === 0 ? NEON.red : '#fff3c4';
      ctx.fillRect(x, y, 2 * z, 0.7 * z);
      glow(ctx, x + z, y, 4 * z, i % 3 === 0 ? NEON.red : NEON.amber, 0.35);
    }
    // Rain on the glass
    ctx.strokeStyle = 'rgba(160,200,255,0.35)';
    ctx.lineWidth = Math.max(1, z * 0.2);
    ctx.beginPath();
    for (let i = 0; i < 160; i++) {
      const x = left + hash(i) * width + ((t * 20 * z) % (6 * z));
      const y =
        top + ((hash(i + 500) * (bottom - top) + t * (60 + hash(i) * 40) * z) % (bottom - top));
      ctx.moveTo(x, y);
      ctx.lineTo(x - 0.8 * z, y + 3 * z);
    }
    ctx.stroke();
  }
  // Glass reflection
  ctx.globalCompositeOperation = 'lighter';
  const sheen = ctx.createLinearGradient(left, top, left + width * 0.3, bottom);
  sheen.addColorStop(0, 'rgba(25,240,255,0.10)');
  sheen.addColorStop(1, 'rgba(25,240,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(left, top, width, bottom - top);
  ctx.restore();
}

// ── Lights ──────────────────────────────────────────────────────────────────

/** Half the pixel width of a light-emitting item, to centre its glow. */
function halfWidth(type: string): number {
  if (type === 'LAB_HOLO_TABLE' || type === 'LAB_MAP') return 24;
  if (type === 'LAB_VAULT' || type === 'LAB_CONSOLE') return 16;
  return 8;
}

function drawLights(
  ctx: CanvasRenderingContext2D,
  layout: OfficeLayout,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
  t: number,
  scene: LabScene | null,
  fx: LabEffects,
): void {
  const pending = (scene?.pending ?? 0) > 0;
  const breaker = scene?.breaker ?? false;
  const busy = scene?.busy ?? 0;
  for (const item of layout.furniture) {
    const base = item.type.split(':')[0];
    const cx = S(item.col * TILE_SIZE + halfWidth(base));
    const cy = T(item.row * TILE_SIZE + 12);
    if (base.startsWith('PC_')) {
      glow(ctx, cx, cy, 1.8 * TILE_SIZE * z, NEON.cyan, 0.22);
      continue;
    }
    const light = LIGHTS[base];
    if (!light) continue;
    let alpha = light.alpha;
    let color = light.color;
    if (base === 'LAB_VAULT') {
      if (breaker) {
        color = NEON.red;
        alpha = 0.5 + 0.4 * Math.sin(t * 10);
      } else if (pending) {
        alpha = 0.35 + 0.3 * Math.sin(t * 4);
      }
    }
    if (base === 'LAB_PRINTER' && scene?.report) alpha = 0.35 + 0.25 * Math.sin(t * 6);
    glow(ctx, cx, cy, light.radius * TILE_SIZE * z, color, alpha);
    if (base === 'LAB_RACK') {
      // LEDs: their pace follows the lab's real activity.
      const pace = 1 + Math.min(8, busy) * 1.5;
      for (let u = 0; u < 8; u++) {
        const on = fx === 'coupe' || hash(item.col * 17 + u + Math.floor(t * pace)) > 0.45;
        if (!on) continue;
        const lx = S(item.col * TILE_SIZE + 4 + (u % 2) * 2);
        const ly = T(item.row * TILE_SIZE + 5 + u * 3);
        ctx.fillStyle = u % 3 === 0 ? NEON.cyan : NEON.green;
        ctx.fillRect(lx, ly, z, z);
      }
    }
    if (base === 'LAB_VAULT' && breaker && fx !== 'coupe') {
      // Revolving beacon
      const a = t * 6;
      ctx.save();
      ctx.translate(cx, cy - 8 * z);
      ctx.rotate(a);
      const beam = ctx.createLinearGradient(0, 0, 4 * TILE_SIZE * z, 0);
      beam.addColorStop(0, 'rgba(255,42,61,0.55)');
      beam.addColorStop(1, 'rgba(255,42,61,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 4 * TILE_SIZE * z, -0.25, 0.25);
      ctx.fill();
      ctx.restore();
    }
  }
}

function drawAreaWash(
  ctx: CanvasRenderingContext2D,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
  t: number,
  scene: LabScene | null,
): void {
  const geo = labDirector.geometry();
  if (!geo) return;
  // The door glows red; while an intruder is brought in, the alarm sweeps the Garde.
  if (geo.sasDoor) {
    const x = S(geo.sasDoor.col * TILE_SIZE + TILE_SIZE);
    const y = T(geo.sasDoor.row * TILE_SIZE + 4);
    glow(ctx, x, y, 3 * TILE_SIZE * z, NEON.red, 0.25 + 0.1 * Math.sin(t * 2));
  }
  const garde = geo.areaBounds.get('Garde');
  if (garde && labDirector.alarm()) {
    ctx.fillStyle = NEON.red;
    ctx.globalAlpha = 0.08 + 0.07 * Math.max(0, Math.sin(t * 7));
    ctx.fillRect(
      S(garde.col0 * TILE_SIZE),
      T(garde.row0 * TILE_SIZE),
      (garde.col1 - garde.col0 + 1) * TILE_SIZE * z,
      (garde.row1 - garde.row0 + 1) * TILE_SIZE * z,
    );
    ctx.globalAlpha = 1;
  }
  if (scene && !scene.online) {
    // Stream down: the whole QG dims to standby blue
    ctx.fillStyle = 'rgba(40,60,120,0.10)';
    ctx.fillRect(S(0), T(0), 9999, 9999);
  }
}

// ── Signs ───────────────────────────────────────────────────────────────────

function drawSigns(
  ctx: CanvasRenderingContext2D,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
  t: number,
  fx: LabEffects,
): void {
  const geo = labDirector.geometry();
  if (!geo) return;
  ctx.font = `bold ${Math.max(7, Math.round(5 * z))}px "Courier New", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let i = 0;
  for (const [label, [text, color]] of Object.entries(SIGNS)) {
    const b = geo.areaBounds.get(label);
    if (!b) continue;
    i++;
    const x = S(((b.col0 + b.col1 + 1) / 2) * TILE_SIZE);
    const y = label === 'Sas' ? T((b.row1 + 1) * TILE_SIZE - 7) : T(b.row0 * TILE_SIZE + 1.5);
    let alpha = 0.95;
    if (fx === 'complet') {
      const n = hash(i * 13 + Math.floor(t * 10));
      if (n < 0.025) alpha = 0.2;
      else if (n < 0.06) alpha = 0.6;
    }
    ctx.globalAlpha = alpha;
    if (fx !== 'coupe') {
      ctx.shadowColor = color;
      ctx.shadowBlur = 6 * z;
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = alpha * 0.35;
    ctx.fillText(text, x, y);
    ctx.globalAlpha = 1;
  }
}

// ── Cells: laser bars ───────────────────────────────────────────────────────

function drawCells(
  ctx: CanvasRenderingContext2D,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
  t: number,
  fx: LabEffects,
): void {
  for (const view of labDirector.cellViews()) {
    const { col0, col1, row } = view.cell.front;
    const x0 = S(col0 * TILE_SIZE);
    const x1 = S((col1 + 1) * TILE_SIZE);
    const y = T(row * TILE_SIZE);
    const hgt = 14 * z;
    if (view.state === 'closed') {
      ctx.globalCompositeOperation = 'lighter';
      glow(ctx, (x0 + x1) / 2, y - hgt / 2, (x1 - x0) * 0.9, NEON.red, 0.35);
      ctx.fillStyle = NEON.red;
      for (let x = x0 + 2 * z; x < x1 - z; x += 3 * z) {
        const flick = fx === 'complet' ? 0.6 + 0.4 * hash(x + Math.floor(t * 20)) : 0.9;
        ctx.globalAlpha = flick;
        ctx.fillRect(x, y - hgt, Math.max(1, 0.6 * z), hgt);
      }
      ctx.globalAlpha = 1;
      ctx.fillRect(x0, y - hgt, x1 - x0, Math.max(1, 0.6 * z));
      ctx.fillRect(x0, y - Math.max(1, 0.6 * z), x1 - x0, Math.max(1, 0.6 * z));
      ctx.globalCompositeOperation = 'source-over';
      if (view.country) {
        ctx.font = `${Math.max(7, Math.round(4 * z))}px "Courier New", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = '#ffd0d6';
        ctx.fillText(view.country.toUpperCase(), (x0 + x1) / 2, y - hgt - z);
      }
    } else {
      ctx.strokeStyle = view.state === 'open' ? 'rgba(255,42,61,0.9)' : 'rgba(255,42,61,0.35)';
      ctx.lineWidth = Math.max(1, 0.5 * z);
      ctx.setLineDash(view.state === 'open' ? [2 * z, 2 * z] : [z, 3 * z]);
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

// ── Meetings: hologram and beam ─────────────────────────────────────────────

function head(ch: Character, S: (x: number) => number, T: (y: number) => number) {
  return { x: S(ch.x), y: T(ch.y - 20) };
}

function drawMeetings(
  ctx: CanvasRenderingContext2D,
  office: OfficeState,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
  t: number,
  scene: LabScene | null,
  fx: LabEffects,
): void {
  const table = office.getLayout().furniture.find((f) => f.type === 'LAB_HOLO_TABLE');
  const meetings = scene?.meetings ?? [];
  if (table) {
    const cx = S(table.col * TILE_SIZE + 24);
    const cy = T(table.row * TILE_SIZE + 6);
    const active = meetings.length > 0;
    ctx.globalCompositeOperation = 'lighter';
    // Rotating rings of the projector
    const r = (active ? 12 : 8) * z;
    for (let k = 0; k < 3; k++) {
      ctx.strokeStyle = k === 1 ? 'rgba(255,43,214,0.55)' : 'rgba(25,240,255,0.6)';
      ctx.lineWidth = Math.max(1, 0.5 * z);
      ctx.beginPath();
      const spin = fx === 'coupe' ? k : t * (0.8 + k * 0.5) + k;
      ctx.ellipse(
        cx,
        cy - 6 * z,
        r * (1 - k * 0.22),
        r * 0.35 * (1 + k * 0.4),
        spin,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    }
    glow(ctx, cx, cy - 6 * z, r * 1.6, NEON.cyan, active ? 0.4 : 0.2);
    ctx.globalCompositeOperation = 'source-over';
    if (active) {
      const m = meetings[0];
      const label = (m.tool ?? 'consultation').toUpperCase();
      ctx.font = `bold ${Math.max(7, Math.round(4.5 * z))}px "Courier New", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.shadowColor = NEON.cyan;
      ctx.shadowBlur = 6 * z;
      ctx.fillStyle = NEON.cyan;
      ctx.fillText(label, cx, cy - 20 * z);
      ctx.shadowBlur = 0;
    }
  }
  // Beam between the two at the table, once both are there
  for (const m of meetings) {
    const a = office.characters.get(m.from);
    const b = office.characters.get(m.to);
    if (!a || !b || a.path.length > 0 || b.path.length > 0) continue;
    const pa = head(a, S, T);
    const pb = head(b, S, T);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(25,240,255,0.7)';
    ctx.lineWidth = Math.max(1, 0.6 * z);
    ctx.setLineDash(fx === 'coupe' ? [] : [3 * z, 2 * z]);
    ctx.lineDashOffset = -t * 20 * z;
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalCompositeOperation = 'source-over';
  }
}

// ── Characters: guards' visors, intruders' glitch ───────────────────────────

function drawCharactersFx(
  ctx: CanvasRenderingContext2D,
  office: OfficeState,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
  t: number,
  scene: LabScene | null,
  fx: LabEffects,
): void {
  for (const g of labDirector.npcs()) {
    if (g.matrixEffect) continue;
    const x = S(g.x);
    const y = T(g.y - 23);
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, x, y, 4 * z, NEON.red, 0.5);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = NEON.red;
    ctx.fillRect(x - 3 * z, y, 6 * z, Math.max(1, 0.8 * z));
    // badge light bar, red/blue
    const blue = Math.floor(t * 4) % 2 === 0;
    ctx.fillStyle = blue ? '#3aa0ff' : NEON.red;
    ctx.fillRect(x - 1.5 * z, y - 6 * z, 3 * z, Math.max(1, z));
  }
  for (const intruder of scene?.intruders ?? []) {
    const ch = office.characters.get(intruder.id);
    if (!ch || ch.matrixEffect) continue;
    const x = S(ch.x);
    const y = T(ch.y - 14);
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, x, y, 9 * z, intruder.leaving ? '#777777' : NEON.red, 0.3);
    if (fx === 'complet' && hash(intruder.id + Math.floor(t * 12)) < 0.12) {
      // glitch: a displaced slice
      ctx.fillStyle = 'rgba(25,240,255,0.5)';
      ctx.fillRect(x - 6 * z, y - (4 - hash(t) * 8) * z, 12 * z, z);
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}

// ── Map of the intruders' countries ─────────────────────────────────────────

function drawMap(
  ctx: CanvasRenderingContext2D,
  layout: OfficeLayout,
  S: (x: number) => number,
  T: (y: number) => number,
  z: number,
  t: number,
  scene: LabScene | null,
  now: number,
): void {
  const screen = layout.furniture.find((f) => f.type === 'LAB_MAP');
  if (!screen) return;
  for (const i of scene?.intruders ?? []) {
    if (i.country) seen.set(i.country, now);
  }
  for (const [country, at] of seen) {
    if (now - at > SEEN_MS) seen.delete(country);
  }
  const ox = screen.col * TILE_SIZE + 2;
  const oy = screen.row * TILE_SIZE + 4;
  ctx.fillStyle = 'rgba(58,160,255,0.55)';
  for (let y = 0; y < MAP_H; y++) {
    const row = WORLD[y];
    for (let x = 0; x < MAP_W; x++) {
      if (row[x] === '#') ctx.fillRect(S(ox + x), T(oy + y), Math.ceil(z), Math.ceil(z));
    }
  }
  const live = new Set((scene?.intruders ?? []).map((i) => i.country).filter(Boolean));
  ctx.globalCompositeOperation = 'lighter';
  for (const [country] of seen) {
    const p = countryPixel(country);
    if (!p) continue;
    const x = S(ox + p.x);
    const y = T(oy + p.y);
    const isLive = live.has(country);
    const pulse = isLive ? 0.6 + 0.4 * Math.sin(t * 6) : 0.35;
    glow(ctx, x, y, (isLive ? 5 : 3) * z, NEON.red, pulse);
    ctx.fillStyle = isLive ? '#ffffff' : NEON.red;
    ctx.fillRect(x - z / 2, y - z / 2, Math.max(1, z), Math.max(1, z));
  }
  ctx.globalCompositeOperation = 'source-over';
}

// ── CRT ─────────────────────────────────────────────────────────────────────

let scanPattern: CanvasPattern | null = null;

function drawCrt(ctx: CanvasRenderingContext2D, f: LabFrame): void {
  if (!scanPattern) {
    const tile = document.createElement('canvas');
    tile.width = 1;
    tile.height = 3;
    const tctx = tile.getContext('2d');
    if (tctx) {
      tctx.fillStyle = 'rgba(0,0,0,0.18)';
      tctx.fillRect(0, 2, 1, 1);
      scanPattern = ctx.createPattern(tile, 'repeat');
    }
  }
  if (scanPattern) {
    ctx.fillStyle = scanPattern;
    ctx.fillRect(0, 0, f.width, f.height);
  }
  const v = ctx.createRadialGradient(
    f.width / 2,
    f.height / 2,
    Math.min(f.width, f.height) * 0.35,
    f.width / 2,
    f.height / 2,
    Math.max(f.width, f.height) * 0.75,
  );
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(5,2,15,0.55)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, f.width, f.height);
}

// ── HUD and ticker (screen space) ───────────────────────────────────────────

function clock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  f: LabFrame,
  scene: LabScene | null,
  dt: number,
  fx: LabEffects,
): void {
  if (!scene) return;
  const dpr = globalThis.devicePixelRatio || 1;
  const bandH = Math.round(22 * dpr);
  const y0 = f.height - bandH;
  ctx.save();
  ctx.fillStyle = 'rgba(5,2,15,0.88)';
  ctx.fillRect(0, y0, f.width, bandH);
  ctx.fillStyle = NEON.magenta;
  ctx.fillRect(0, y0, f.width, Math.max(1, Math.round(dpr)));
  ctx.font = `bold ${Math.round(12 * dpr)}px "Courier New", monospace`;
  ctx.textBaseline = 'middle';
  const label = scene.online ? ' LAB//QG ▸ ' : ' FLUX COUPÉ ▸ ';
  const labelW = ctx.measureText(label).width + 8 * dpr;
  // Scrolling ticker
  const lines = scene.ticker.length
    ? scene.ticker
        .slice()
        .reverse()
        .map((l) => `${clock(l.ts)}  ${l.text}`)
    : ['En attente des événements du lab…'];
  const text = lines.join('   ◆   ');
  ctx.font = `${Math.round(12 * dpr)}px "Courier New", monospace`;
  const textW = ctx.measureText(text).width + 60 * dpr;
  if (fx !== 'coupe') tickerOffset = (tickerOffset + dt * 45 * dpr) % textW;
  else tickerOffset = 0;
  ctx.save();
  ctx.beginPath();
  ctx.rect(labelW, y0, f.width - labelW, bandH);
  ctx.clip();
  ctx.fillStyle = NEON.cyan;
  for (let x = labelW + 8 * dpr - tickerOffset; x < f.width; x += textW) {
    ctx.fillText(text, x, y0 + bandH / 2 + dpr);
  }
  ctx.restore();
  ctx.fillStyle = scene.online ? NEON.magenta : NEON.amber;
  ctx.fillRect(0, y0 + Math.round(dpr), labelW, bandH);
  ctx.fillStyle = NEON.ink;
  ctx.font = `bold ${Math.round(12 * dpr)}px "Courier New", monospace`;
  ctx.fillText(label, 4 * dpr, y0 + bandH / 2 + dpr);

  // Status chips, top-left, right of the zoom buttons (left 8, 40 wide)
  const chips: Array<[string, string]> = [];
  chips.push(
    scene.online ? ['FLUX EN DIRECT', NEON.green] : ['FLUX COUPÉ, RECONNEXION…', NEON.amber],
  );
  if (scene.pending > 0) chips.push([`SIGNATURE ATTENDUE : ${scene.pending}`, NEON.amber]);
  if (scene.breaker) chips.push(['COUPE-CIRCUIT', NEON.red]);
  const jailed = labDirector.cellViews().filter((c) => c.state !== 'empty').length;
  const cells = labDirector.cellViews().length;
  if (cells > 0) {
    const more = scene.others > 0 ? ` (+${scene.others})` : '';
    chips.push([`POT DE MIEL ${jailed}/${cells}${more}`, jailed > 0 ? NEON.red : '#7a6aa8']);
  }
  if (scene.report) chips.push([`RAPPORT ${scene.report}`, '#a8a0ff']);
  ctx.font = `bold ${Math.round(10 * dpr)}px "Courier New", monospace`;
  let x = 60 * dpr;
  const cy = 10 * dpr;
  for (const [text, color] of chips) {
    const w = ctx.measureText(text).width + 12 * dpr;
    ctx.fillStyle = 'rgba(5,2,15,0.8)';
    ctx.fillRect(x, cy - 8 * dpr, w, 16 * dpr);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, dpr);
    ctx.strokeRect(x + 0.5, cy - 8 * dpr + 0.5, w - 1, 16 * dpr - 1);
    ctx.fillStyle = color;
    ctx.fillText(text, x + 6 * dpr, cy + dpr);
    x += w + 6 * dpr;
  }
  ctx.restore();
}
