/**
 * Lab fork (ADR-016, QG néon): where things happen in the QG, read from the layout's named
 * areas and lab furniture — never from fixed coordinates, so the layout editor stays usable.
 * Pure functions; a layout without the QG areas simply stages less.
 */

import { isWalkable } from '../office/layout/tileMap.js';
import type { OfficeLayout, TileType as TileTypeVal } from '../office/types.js';
import { Direction } from '../office/types.js';

export interface Tile {
  col: number;
  row: number;
}

export interface Spot extends Tile {
  dir: Direction;
}

export interface Cell {
  label: string;
  /** Where the prisoner stands. */
  spot: Tile;
  tiles: Tile[];
  /** The open side of the cell, where the laser bars are drawn (row below the last cell row). */
  front: { col0: number; col1: number; row: number };
}

export interface QgGeometry {
  meetingSpots: Spot[];
  guardPosts: Spot[];
  /** The door intruders come in by (the Sas tile at the edge), and where they wait. */
  sasDoor: Tile | null;
  sasWait: Tile[];
  cells: Cell[];
  /** Pixel-free: tile bounds of each labelled area, for signs and lights. */
  areaBounds: Map<string, { col0: number; row0: number; col1: number; row1: number }>;
}

/** Lab characters (Directory names given by the bridge) → their QG areas. */
export const LAB_AREA_MAPPINGS: Readonly<Record<string, string[]>> = {
  Alfred: ['Pont'],
  Socrate: ['SOC'],
  Future: ['Coaching'],
  Ember: ['Bibliothèque'],
  Argus: ['Phare'],
  Courtier: ['Coffre'],
  'Rapport du lundi': ['Imprimerie'],
  Intrus: ['Sas'],
};

/** The user's own mappings win; the lab's fill in the rest. */
export function withLabAreas(user: Record<string, string[]>): Record<string, string[]> {
  return { ...LAB_AREA_MAPPINGS, ...user };
}

export const CELL_PREFIX = 'Cellule';

type Blocked = Set<string>;

function walkable(t: Tile, tileMap: TileTypeVal[][], blocked: Blocked): boolean {
  return isWalkable(t.col, t.row, tileMap, blocked);
}

function tilesByArea(layout: OfficeLayout): Map<string, Tile[]> {
  const out = new Map<string, Tile[]>();
  const labels = layout.areaTiles ?? [];
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    if (!label) continue;
    const tile = { col: i % layout.cols, row: Math.floor(i / layout.cols) };
    const list = out.get(label);
    if (list) list.push(tile);
    else out.set(label, [tile]);
  }
  return out;
}

function centroidPick(tiles: Tile[]): Tile {
  const c = tiles.reduce((a, t) => ({ col: a.col + t.col, row: a.row + t.row }), {
    col: 0,
    row: 0,
  });
  const cx = c.col / tiles.length;
  const cy = c.row / tiles.length;
  return tiles.reduce((best, t) =>
    Math.hypot(t.col - cx, t.row - cy) < Math.hypot(best.col - cx, best.row - cy) ? t : best,
  );
}

function footprint(type: string): { w: number; h: number } {
  if (type === 'LAB_HOLO_TABLE' || type === 'LAB_MAP') return { w: 3, h: 2 };
  if (type === 'LAB_CONSOLE' || type === 'LAB_VAULT') return { w: 2, h: 2 };
  return { w: 1, h: 2 };
}

/** Free tiles around a piece of furniture, each facing it. */
function around(
  col: number,
  row: number,
  w: number,
  h: number,
  tileMap: TileTypeVal[][],
  blocked: Blocked,
): Spot[] {
  const spots: Spot[] = [];
  for (let r = row; r < row + h; r++) {
    spots.push({ col: col - 1, row: r, dir: Direction.RIGHT });
    spots.push({ col: col + w, row: r, dir: Direction.LEFT });
  }
  for (let c = col; c < col + w; c++) {
    spots.push({ col: c, row: row + h, dir: Direction.UP });
    spots.push({ col: c, row: row - 1, dir: Direction.DOWN });
  }
  return spots.filter((s) => walkable(s, tileMap, blocked));
}

export function qgGeometry(
  layout: OfficeLayout,
  tileMap: TileTypeVal[][],
  blocked: Blocked,
): QgGeometry {
  const byArea = tilesByArea(layout);
  const free = (label: string) =>
    (byArea.get(label) ?? []).filter((t) => walkable(t, tileMap, blocked));

  const areaBounds = new Map<string, { col0: number; row0: number; col1: number; row1: number }>();
  for (const [label, tiles] of byArea) {
    areaBounds.set(label, {
      col0: Math.min(...tiles.map((t) => t.col)),
      row0: Math.min(...tiles.map((t) => t.row)),
      col1: Math.max(...tiles.map((t) => t.col)),
      row1: Math.max(...tiles.map((t) => t.row)),
    });
  }

  // Meetings: around the holographic table, else anywhere in the Conseil.
  const table = layout.furniture.find((f) => f.type === 'LAB_HOLO_TABLE');
  let meetingSpots: Spot[] = table
    ? around(table.col, table.row, 3, 2, tileMap, blocked)
    : free('Conseil').map((t) => ({ ...t, dir: Direction.DOWN }));
  // Facing pairs first: left/right of the table, then the rest.
  meetingSpots = [
    ...meetingSpots.filter((s) => s.dir === Direction.RIGHT || s.dir === Direction.LEFT),
    ...meetingSpots.filter((s) => s.dir === Direction.UP || s.dir === Direction.DOWN),
  ];

  // Guards stand in front of the consoles of the Garde, else anywhere there.
  const consoles = layout.furniture.filter((f) => f.type === 'LAB_CONSOLE');
  let guardPosts: Spot[] = consoles.flatMap((f) => {
    const { w, h } = footprint(f.type);
    return around(f.col, f.row, w, h, tileMap, blocked).filter((s) => s.dir === Direction.UP);
  });
  if (guardPosts.length < 2) {
    guardPosts = [...guardPosts, ...free('Garde').map((t) => ({ ...t, dir: Direction.DOWN }))];
  }

  const sas = free('Sas');
  const sasDoor = sas.length
    ? sas.reduce((a, t) => (t.row > a.row || (t.row === a.row && t.col < a.col) ? t : a))
    : null;
  const sasWait = sas
    .filter((t) => !sasDoor || t.row < sasDoor.row)
    .sort((a, b) => a.row - b.row || a.col - b.col);

  const cells: Cell[] = [];
  for (const [label, tiles] of [...byArea].sort(([a], [b]) => a.localeCompare(b, 'fr'))) {
    if (!label.startsWith(CELL_PREFIX)) continue;
    const open = tiles.filter((t) => walkable(t, tileMap, blocked));
    if (open.length === 0) continue;
    const b = areaBounds.get(label)!;
    cells.push({
      label,
      spot: centroidPick(open),
      tiles,
      front: { col0: b.col0, col1: b.col1, row: b.row1 + 1 },
    });
  }

  return { meetingSpots, guardPosts, sasDoor, sasWait, cells, areaBounds };
}

/** First free cell index, or null when all are taken. */
export function freeCell(cells: readonly Cell[], taken: ReadonlySet<number>): number | null {
  for (let i = 0; i < cells.length; i++) {
    if (!taken.has(i)) return i;
  }
  return null;
}
