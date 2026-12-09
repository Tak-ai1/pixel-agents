import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { freeCell, LAB_AREA_MAPPINGS, qgGeometry, withLabAreas } from '../src/lab/areas.js';
import { parseLabScene } from '../src/lab/scene.js';
import { countryPixel, MAP_H, MAP_W, normaliseCountry, WORLD } from '../src/lab/worldMap.js';
import { layoutToTileMap } from '../src/office/layout/layoutSerializer.js';
import type { OfficeLayout } from '../src/office/types.js';
import { Direction } from '../src/office/types.js';

const layout = JSON.parse(
  readFileSync(new URL('../public/assets/default-layout-2.json', import.meta.url), 'utf8'),
) as OfficeLayout;

describe('QG layout (ADR-016)', () => {
  it('is revision 2 with the QG areas', () => {
    expect(layout.layoutRevision).toBe(2);
    expect(layout.tiles).toHaveLength(layout.cols * layout.rows);
    expect(layout.areaTiles).toHaveLength(layout.cols * layout.rows);
    const labels = (layout.areas ?? []).map((a) => a.label);
    for (const label of ['Conseil', 'Pont', 'SOC', 'DEV', 'Garde', 'Sas', 'Prison', 'Coffre']) {
      expect(labels).toContain(label);
    }
    // Every lab character's mapped area exists in the QG.
    for (const areas of Object.values(LAB_AREA_MAPPINGS)) {
      for (const area of areas) expect(labels).toContain(area);
    }
  });

  it('gives each desk character a seat in its own area (Argus at the Phare)', () => {
    const seatAreas = new Set(
      layout.furniture
        .filter((f) => f.type === 'CUSHIONED_BENCH')
        .map((f) => layout.areaTiles?.[f.row * layout.cols + f.col]),
    );
    for (const name of ['Alfred', 'Socrate', 'Future', 'Ember', 'Argus']) {
      for (const area of LAB_AREA_MAPPINGS[name]) expect(seatAreas).toContain(area);
    }
  });

  it('places meetings, guards, the door and five cells', () => {
    const geo = qgGeometry(layout, layoutToTileMap(layout), new Set());
    expect(geo.meetingSpots.length).toBeGreaterThanOrEqual(4);
    // The first two face each other across the table.
    expect([geo.meetingSpots[0].dir, geo.meetingSpots[1].dir]).toEqual([
      Direction.RIGHT,
      Direction.LEFT,
    ]);
    expect(geo.guardPosts.length).toBeGreaterThanOrEqual(2);
    expect(geo.sasDoor).toEqual({ col: 22, row: 28 });
    expect(geo.sasWait.length).toBeGreaterThan(0);
    expect(geo.cells.map((c) => c.label)).toEqual([
      'Cellule 1',
      'Cellule 2',
      'Cellule 3',
      'Cellule 4',
      'Cellule 5',
    ]);
    for (const cell of geo.cells) {
      expect(cell.tiles).toContainEqual(cell.spot);
      expect(cell.front.row).toBe(18);
    }
  });

  it('hands out free cells in order, none when full', () => {
    const geo = qgGeometry(layout, layoutToTileMap(layout), new Set());
    expect(freeCell(geo.cells, new Set([0, 1]))).toBe(2);
    expect(freeCell(geo.cells, new Set([0, 1, 2, 3, 4]))).toBeNull();
  });

  it("lets the user's own area mappings win", () => {
    const merged = withLabAreas({ Alfred: ['DEV'], Other: ['X'] });
    expect(merged.Alfred).toEqual(['DEV']);
    expect(merged.Socrate).toEqual(['SOC']);
    expect(merged.Other).toEqual(['X']);
  });
});

describe('lab scene message', () => {
  it('parses defensively', () => {
    const scene = parseLabScene({
      online: true,
      meetings: [{ from: 1, to: 2, tool: 'etat_hote' }, 'junk'],
      intruders: [{ id: 3, country: 'Chili', leaving: false }],
      pending: 2,
      ticker: [{ ts: 5, text: 'ok' }, { ts: 6 }],
    });
    expect(scene.meetings).toEqual([{ from: 1, to: 2, tool: 'etat_hote' }]);
    expect(scene.intruders[0]).toEqual({ id: 3, country: 'Chili', leaving: false });
    expect(scene).toMatchObject({ online: true, pending: 2, breaker: false, report: null });
    expect(scene.ticker).toEqual([{ ts: 5, text: 'ok' }]);
    expect(parseLabScene({}).online).toBe(false);
  });
});

describe('intruders map', () => {
  it('is a 44 × 22 world', () => {
    expect(WORLD).toHaveLength(MAP_H);
    for (const row of WORLD) expect(row).toHaveLength(MAP_W);
  });

  it('finds countries by their French name, accents or not', () => {
    expect(normaliseCountry('  États-Unis ')).toBe('etats unis');
    expect(countryPixel('États Unis')).toEqual(countryPixel('États-Unis')); // GeoLite2 spelling
    expect(countryPixel('Royaume-Uni')).not.toBeNull();
    const china = countryPixel('Chine')!;
    expect(china.x).toBeGreaterThan(30);
    expect(china.y).toBeLessThan(MAP_H / 2);
    expect(countryPixel('Bresil')).toEqual(countryPixel('Brésil'));
    expect(countryPixel('Atlantide')).toBeNull();
  });
});
