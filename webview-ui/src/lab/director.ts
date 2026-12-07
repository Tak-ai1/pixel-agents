/**
 * Lab fork (ADR-016, QG néon): the staging. Every frame it reads the lab scene and moves
 * characters accordingly, by pinning them to tiles (Character.labPin):
 *
 *  - a delegation in progress → the two agents meet around the holographic table;
 *  - an intruder (a Cowrie session) → it comes in by the Sas door, two guards come and get
 *    it and walk it to a free cell, whose laser bars close; when its session ends the bars
 *    open (the bridge then removes it after a while).
 *
 * The guards are not agents: they live here, like the upstream greeter, and are drawn by
 * OfficeState.getCharacters(). Nothing here is sent anywhere.
 */

import { tickBlink } from '../office/engine/blink.js';
import { createCharacter, updateCharacter } from '../office/engine/characters.js';
import { advanceMatrixEffect, startMatrixEffect } from '../office/engine/matrixEffectState.js';
import type { OfficeState } from '../office/engine/officeState.js';
import { isWalkable } from '../office/layout/tileMap.js';
import { getLoadedCharacterCount } from '../office/sprites/spriteData.js';
import type { Character, LabPin, OfficeLayout, Seat } from '../office/types.js';
import { CharacterState, Direction, TILE_SIZE } from '../office/types.js';
import { type Cell, freeCell, type QgGeometry, qgGeometry, type Tile } from './areas.js';
import { getLabScene } from './scene.js';

const GUARD_IDS = [-900_000_001, -900_000_002];
/** Palette of the guards (clamped to the characters loaded). */
const GUARD_PALETTE = 5;
/** The intruder waits at the door at least this long while the guards come. */
const ARRIVE_MIN_SEC = 1.2;
/** ...and is walked to its cell anyway after this long. */
const ARRIVE_MAX_SEC = 10;
const NO_SEATS = new Map<string, Seat>();

type Phase = 'arrive' | 'escort' | 'jailed' | 'leaving';

interface Prisoner {
  phase: Phase;
  cell: number | null;
  t: number;
  /** Tiles the prisoner walked through, newest last: the guards follow it. */
  trail: Tile[];
  country: string | null;
}

interface Guard {
  ch: Character;
  escorting: number | null;
}

export type CellState = 'empty' | 'open' | 'closed';

export interface CellView {
  cell: Cell;
  state: CellState;
  country: string | null;
}

function place(ch: Character, tile: Tile): void {
  ch.tileCol = tile.col;
  ch.tileRow = tile.row;
  ch.x = tile.col * TILE_SIZE + TILE_SIZE / 2;
  ch.y = tile.row * TILE_SIZE + TILE_SIZE / 2;
  ch.path = [];
  ch.moveProgress = 0;
}

function at(ch: Character, tile: Tile): boolean {
  return ch.tileCol === tile.col && ch.tileRow === tile.row && ch.path.length === 0;
}

function near(ch: Character, tile: Tile, tiles: number): boolean {
  return Math.max(Math.abs(ch.tileCol - tile.col), Math.abs(ch.tileRow - tile.row)) <= tiles;
}

export class LabDirector {
  private layoutRef: OfficeLayout | null = null;
  private geo: QgGeometry | null = null;
  private guards: Guard[] = [];
  private readonly prisoners = new Map<number, Prisoner>();
  private pinned = new Set<number>();
  /** Seconds since start: drives the render pass animations. */
  time = 0;

  geometry(): QgGeometry | null {
    return this.geo;
  }

  /** Characters that are not agents (the guards), drawn with the others. */
  npcs(): Character[] {
    return this.guards.map((g) => g.ch);
  }

  isGuard(ch: Character): boolean {
    return GUARD_IDS.includes(ch.id);
  }

  /** An intruder is being brought in: the alarm turns. */
  alarm(): boolean {
    for (const p of this.prisoners.values()) {
      if (p.phase === 'arrive' || p.phase === 'escort') return true;
    }
    return false;
  }

  cellViews(): CellView[] {
    const geo = this.geo;
    if (!geo) return [];
    return geo.cells.map((cell, i) => {
      for (const p of this.prisoners.values()) {
        if (p.cell !== i) continue;
        const state: CellState = p.phase === 'jailed' ? 'closed' : 'open';
        return { cell, state, country: p.country };
      }
      return { cell, state: 'empty', country: null };
    });
  }

  update(office: OfficeState, dt: number): void {
    this.time += dt;
    const layout = office.getLayout();
    if (layout !== this.layoutRef || !this.geo) {
      this.layoutRef = layout;
      this.geo = qgGeometry(layout, office.tileMap, office.blockedTiles);
      this.guards = [];
    }
    const geo = this.geo;
    const pins = new Map<number, LabPin>();
    this.stageMeetings(geo, pins);
    this.stagePrisoners(office, geo, pins, dt);

    for (const [id, pin] of pins) {
      const ch = office.characters.get(id);
      if (ch) ch.labPin = pin;
    }
    for (const id of this.pinned) {
      if (pins.has(id)) continue;
      const ch = office.characters.get(id);
      if (!ch || !ch.labPin) continue;
      // Released: back to the upstream behaviour (seat when working, wandering otherwise).
      ch.labPin = null;
      if (ch.moveProgress === 0) ch.path = [];
      else ch.path = ch.path.slice(0, 1);
      if (ch.path.length === 0) ch.state = CharacterState.IDLE;
    }
    this.pinned = new Set(pins.keys());
    this.updateGuards(office, geo, dt);
  }

  private stageMeetings(geo: QgGeometry, pins: Map<number, LabPin>): void {
    const scene = getLabScene();
    if (!scene) return;
    const order: number[] = [];
    for (const m of scene.meetings) {
      for (const id of [m.from, m.to]) {
        if (Number.isFinite(id) && !order.includes(id)) order.push(id);
      }
    }
    order.forEach((id, i) => {
      const spot = geo.meetingSpots[i];
      if (spot) pins.set(id, spot);
    });
  }

  private stagePrisoners(
    office: OfficeState,
    geo: QgGeometry,
    pins: Map<number, LabPin>,
    dt: number,
  ): void {
    const scene = getLabScene();
    const present = new Set<number>();
    for (const intruder of scene?.intruders ?? []) {
      const ch = office.characters.get(intruder.id);
      if (!ch) continue;
      present.add(intruder.id);
      let p = this.prisoners.get(intruder.id);
      if (!p) {
        // An intruder never takes a seat: it comes in by the door.
        if (ch.seatId) {
          const seat = office.seats.get(ch.seatId);
          if (seat) seat.assigned = false;
          ch.seatId = null;
        }
        if (geo.sasDoor) place(ch, geo.sasDoor);
        p = { phase: 'arrive', cell: null, t: 0, trail: [], country: intruder.country };
        this.prisoners.set(intruder.id, p);
      }
      p.t += dt;
      p.country = intruder.country ?? p.country;
      if (intruder.leaving && p.phase !== 'leaving') {
        p.phase = 'leaving';
        this.releaseGuards(intruder.id);
      }
      const last = p.trail[p.trail.length - 1];
      if (!last || last.col !== ch.tileCol || last.row !== ch.tileRow) {
        p.trail.push({ col: ch.tileCol, row: ch.tileRow });
        if (p.trail.length > 8) p.trail.shift();
      }
    }
    for (const id of [...this.prisoners.keys()]) {
      if (present.has(id)) continue;
      this.prisoners.delete(id);
      this.releaseGuards(id);
    }

    const taken = new Set<number>();
    for (const p of this.prisoners.values()) {
      if (p.cell !== null) taken.add(p.cell);
    }
    let waiting = 0;
    for (const [id, p] of this.prisoners) {
      const ch = office.characters.get(id)!;
      if (p.cell === null && p.phase !== 'leaving') {
        p.cell = freeCell(geo.cells, taken);
        if (p.cell !== null) taken.add(p.cell);
      }
      const cell = p.cell !== null ? geo.cells[p.cell] : null;
      const door = geo.sasWait[waiting] ?? geo.sasDoor;
      switch (p.phase) {
        case 'arrive': {
          if (door) pins.set(id, { ...door, dir: Direction.UP });
          waiting++;
          if (!cell) break;
          const free = this.guards.filter((g) => g.escorting === null);
          if (free.length === this.guards.length && this.guards.length > 0) {
            for (const g of this.guards) g.escorting = id;
          }
          const mine = this.guards.filter((g) => g.escorting === id);
          const here = { col: ch.tileCol, row: ch.tileRow };
          const ready = mine.length === 0 || mine.every((g) => near(g.ch, here, 2));
          if ((p.t >= ARRIVE_MIN_SEC && ready) || p.t >= ARRIVE_MAX_SEC) {
            p.phase = 'escort';
            p.t = 0;
          }
          break;
        }
        case 'escort': {
          if (!cell) break;
          pins.set(id, { ...cell.spot, dir: Direction.DOWN });
          if (at(ch, cell.spot)) {
            p.phase = 'jailed';
            this.releaseGuards(id);
          }
          break;
        }
        case 'jailed':
        case 'leaving':
          if (cell) pins.set(id, { ...cell.spot, dir: Direction.DOWN });
          break;
      }
    }
  }

  private releaseGuards(prisonerId: number): void {
    for (const g of this.guards) {
      if (g.escorting === prisonerId) g.escorting = null;
    }
  }

  private updateGuards(office: OfficeState, geo: QgGeometry, dt: number): void {
    const posts = geo.guardPosts;
    const count = getLoadedCharacterCount();
    if (this.guards.length === 0 && posts.length > 0 && count > 0) {
      const palette = Math.min(GUARD_PALETTE, count - 1);
      this.guards = GUARD_IDS.map((id, i) => {
        const ch = createCharacter(id, palette, null, null, 1);
        place(ch, i === 0 ? posts[0] : posts[posts.length - 1]);
        ch.isActive = false;
        startMatrixEffect(ch, 'spawn');
        return { ch, escorting: null };
      });
    }
    this.guards.forEach((g, i) => {
      const post = i === 0 ? posts[0] : posts[posts.length - 1];
      const p = g.escorting !== null ? this.prisoners.get(g.escorting) : undefined;
      const prisoner = g.escorting !== null ? office.characters.get(g.escorting) : undefined;
      if (p && prisoner && p.phase === 'arrive') {
        // Come and stand by the intruder at the door, one on each side.
        const sides = i === 0 ? [-1, -2] : [1, 2];
        const spots = [
          ...sides.map((dc) => ({ col: prisoner.tileCol + dc, row: prisoner.tileRow })),
          ...sides.map((dc) => ({ col: prisoner.tileCol + dc, row: prisoner.tileRow - 1 })),
          { col: prisoner.tileCol, row: prisoner.tileRow - 1 - i },
        ];
        const spot = spots.find((t) =>
          isWalkable(t.col, t.row, office.tileMap, office.blockedTiles),
        );
        if (spot) g.ch.labPin = { ...spot, dir: i === 0 ? Direction.RIGHT : Direction.LEFT };
      } else if (p && p.trail.length > 0) {
        // Walk it to its cell, a step or two behind it.
        const back = p.trail[Math.max(0, p.trail.length - 2 - i)];
        g.ch.labPin = { ...back, dir: g.ch.dir };
      } else if (post) {
        g.ch.labPin = post;
      }
      tickBlink(g.ch, dt, false);
      advanceMatrixEffect(g.ch, dt);
      updateCharacter(g.ch, dt, [], NO_SEATS, office.tileMap, office.blockedTiles);
    });
  }
}

export const labDirector = new LabDirector();
