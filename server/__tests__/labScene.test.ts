import { describe, expect, it, vi } from 'vitest';

import { AgentStateStore } from '../src/agentStateStore.js';
import { LabBridge } from '../src/lab/labBridge.js';
import {
  describeEvent,
  eventTime,
  labScene,
  TICKER_SIZE,
  tickerFromHistory,
} from '../src/lab/labScene.js';
import { applyLabEvent, stateFromSnapshot } from '../src/lab/labState.js';
import { INTRUDER_PREFIX } from '../src/lab/labView.js';

function idle() {
  return stateFromSnapshot({
    agents: {},
    outils: {},
    delegations: {},
    courtier: { attentes: {} },
    intrus: { presents: {} },
  });
}

function scenes(store: AgentStateStore): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  store.on('broadcast', (m) => {
    if (m.type === 'labScene') out.push(m);
  });
  return out;
}

describe('lab scene: ticker lines', () => {
  it('describes what matters, in French, and skips the noise', () => {
    expect(
      describeEvent({ type: 'tour.debut', agent: 'alfred', prenom: 'Hamid', mode: 'voix' }),
    ).toBe('Alfred répond à Hamid (voix)');
    expect(
      describeEvent({ type: 'delegation.debut', de: 'alfred', vers: 'socrate', id: 'd' }),
    ).toBe('Alfred consulte Socrate au Conseil');
    expect(
      describeEvent({ type: 'courtier.attente', id: 'a', action: 'redemarrage', cible: 'grafana' }),
    ).toBe('Courtier : redémarrer grafana, attend ta signature');
    expect(describeEvent({ type: 'intrus.arrivee', id: 'i', pays: 'Chili' })).toBe(
      'Intrus (Chili) au port 22 : escorté au pot de miel',
    );
    expect(
      describeEvent({ type: 'outil.fin', agent: 'socrate', outil: 'journaux', id: 'o' }),
    ).toBeNull();
    expect(
      describeEvent({ type: 'delegation.fin', de: 'alfred', vers: 'socrate', id: 'd' }),
    ).toBeNull();
    expect(describeEvent({ type: 'tour.debut', agent: 'inconnu' })).toBeNull();
    expect(describeEvent('nope')).toBeNull();
  });

  it('names a departing intruder from the state before the event', () => {
    const state = idle();
    applyLabEvent(state, { type: 'intrus.arrivee', id: 'z', pays: 'Brésil' });
    expect(describeEvent({ type: 'intrus.depart', id: 'z' }, state)).toBe(
      'Intrus (Brésil) reparti',
    );
  });

  it('reads epoch seconds and milliseconds', () => {
    expect(eventTime(1_765_000_000.5)).toBe(1_765_000_000_500);
    expect(eventTime(1_765_000_000_500)).toBe(1_765_000_000_500);
    expect(eventTime('x', 42)).toBe(42);
  });

  it('keeps the last lines of the history', () => {
    const history = Array.from({ length: TICKER_SIZE + 10 }, (_, i) => ({
      type: 'tour.debut',
      agent: 'future',
      ts: 1_000 + i,
    }));
    const lines = tickerFromHistory(history);
    expect(lines).toHaveLength(TICKER_SIZE);
    expect(lines.at(-1)).toEqual({
      ts: (1_000 + TICKER_SIZE + 9) * 1000,
      text: 'Future prend un tour',
    });
    expect(tickerFromHistory(null)).toEqual([]);
  });
});

describe('lab scene: staging', () => {
  it('turns delegations into meetings and lists intruders by office id', () => {
    const state = idle();
    applyLabEvent(state, { type: 'delegation.debut', de: 'alfred', vers: 'socrate', id: 'd1' });
    applyLabEvent(state, { type: 'outil.debut', agent: 'socrate', outil: 'etat_hote', id: 'o1' });
    applyLabEvent(state, { type: 'intrus.arrivee', id: 'i1', pays: 'Roumanie' });
    applyLabEvent(state, { type: 'courtier.attente', id: 'a1', action: 'notification' });
    const ids = new Map([
      ['alfred', 500_000],
      ['socrate', 500_001],
      [`${INTRUDER_PREFIX}i1`, 500_007],
      [`${INTRUDER_PREFIX}i0`, 500_006],
    ]);
    const leaving = new Map([['i0', { country: 'Chili' }]]);
    const scene = labScene(state, true, ids, leaving, []);
    expect(scene.meetings).toEqual([{ from: 500_000, to: 500_001, tool: 'etat_hote' }]);
    expect(scene.intruders).toEqual([
      { id: 500_007, country: 'Roumanie', leaving: false },
      { id: 500_006, country: 'Chili', leaving: true },
    ]);
    expect(scene.pending).toBe(1);
    expect(scene.busy).toBe(1);
  });

  it('stages nothing live while the stream is down', () => {
    const state = idle();
    applyLabEvent(state, { type: 'delegation.debut', de: 'alfred', vers: 'socrate', id: 'd1' });
    applyLabEvent(state, { type: 'courtier.coupe_circuit' });
    const scene = labScene(
      state,
      false,
      new Map([
        ['alfred', 1],
        ['socrate', 2],
      ]),
      new Map(),
      [],
    );
    expect(scene).toMatchObject({
      online: false,
      meetings: [],
      pending: 0,
      breaker: false,
      busy: 0,
    });
  });
});

describe('lab scene: bridge', () => {
  it('broadcasts the scene on change only, with the ticker', () => {
    const store = new AgentStateStore();
    const bridge = new LabBridge(store);
    const sent = scenes(store);
    bridge.snapshot({ historique: [{ type: 'rapport.debut', semaine: '2026-W50', ts: 10 }] });
    expect(sent).toHaveLength(1);
    expect(sent[0].ticker).toEqual([{ ts: 10_000, text: 'Rapport 2026-W50 en rédaction' }]);
    bridge.event({ type: 'outil.fin', agent: 'socrate', outil: 'x', id: 'nope' });
    expect(sent).toHaveLength(1); // nothing changed, nothing sent
    bridge.event({ type: 'delegation.debut', de: 'alfred', vers: 'ember', id: 'd2', ts: 20 });
    expect(sent).toHaveLength(2);
    const last = sent[1] as { meetings: unknown[]; ticker: Array<{ text: string }> };
    expect(last.meetings).toHaveLength(1);
    expect(last.ticker.at(-1)!.text).toBe('Alfred consulte Ember au Conseil');
    bridge.dispose();
  });

  it('re-sends the scene for offices opened later, and stops on dispose', () => {
    vi.useFakeTimers();
    try {
      const store = new AgentStateStore();
      const bridge = new LabBridge(store);
      const sent = scenes(store);
      bridge.snapshot({});
      vi.advanceTimersByTime(5_000);
      expect(sent).toHaveLength(2);
      bridge.dispose();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
