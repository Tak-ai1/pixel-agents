import { afterEach, describe, expect, it, vi } from 'vitest';

import { toPersistedAgent } from '../src/agentPersistence.js';
import { AgentStateStore } from '../src/agentStateStore.js';
import { LabBridge } from '../src/lab/labBridge.js';
import { applyLabEvent, MAX_INTRUDERS, stateFromSnapshot } from '../src/lab/labState.js';
import { BROKER_KEY, INTRUDER_PREFIX, labView, REPORT_KEY } from '../src/lab/labView.js';

const SNAPSHOT = {
  ts: 1,
  agents: {
    alfred: { occupe: true, depuis: 1, prenom: 'Hamid', mode: 'voix' },
    socrate: { occupe: false },
    future: { occupe: false },
    ember: { occupe: false },
    argus: { occupe: false },
  },
  outils: { o1: { agent: 'socrate', outil: 'etat_hote', depuis: 1 } },
  delegations: { d1: { de: 'alfred', vers: 'socrate', depuis: 1 } },
  courtier: { attentes: {}, coupe_circuit: false },
  rapport: null,
  intrus: { presents: { i1: { depuis: 1, pays: 'Roumanie' } }, autres: 0 },
  historique: [],
};

function idle() {
  return stateFromSnapshot({
    agents: {},
    outils: {},
    delegations: {},
    courtier: { attentes: {} },
    intrus: { presents: {} },
  });
}

function recorder(store: AgentStateStore): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  // The lab scene (ADR-016) has its own tests (labScene.test.ts).
  store.on('broadcast', (m) => {
    if (m.type !== 'labScene') messages.push(m);
  });
  return messages;
}

describe('lab state mirror', () => {
  it('reads a snapshot', () => {
    const state = stateFromSnapshot(SNAPSHOT);
    expect(state.agents.alfred).toEqual({ busy: true, firstName: 'Hamid', mode: 'voix' });
    expect(state.tools.get('o1')).toEqual({ agent: 'socrate', tool: 'etat_hote' });
    expect(state.delegations.get('d1')).toEqual({ from: 'alfred', to: 'socrate' });
    expect(state.intruders.get('i1')).toEqual({ country: 'Roumanie' });
    expect(state.report).toBeNull();
  });

  it('follows Argus (ADR-019) like the other agents', () => {
    const state = idle();
    const event = { type: 'tour.debut', agent: 'argus', prenom: 'Hamid' };
    expect(applyLabEvent(state, event)).toBe(true);
    const argus = labView(state, true).get('argus')!;
    expect(argus.label).toBe('Argus');
    expect(argus.active).toBe(true);
    expect(argus.tools[0].status).toBe('Répond à Hamid');
  });

  it('ignores junk', () => {
    const state = stateFromSnapshot('nope');
    expect(applyLabEvent(state, { type: 'tour.debut', agent: 'inconnu' })).toBe(false);
    expect(applyLabEvent(state, { type: 'autre' })).toBe(false);
    expect(applyLabEvent(state, null)).toBe(false);
    expect(state.agents.future.busy).toBe(false);
  });

  it('ends the tools of a turn with the turn', () => {
    const state = idle();
    applyLabEvent(state, { type: 'tour.debut', agent: 'socrate' });
    applyLabEvent(state, { type: 'outil.debut', id: 'x', agent: 'socrate', outil: 'journaux' });
    applyLabEvent(state, { type: 'tour.fin', agent: 'socrate', issue: 'ok' });
    expect(state.tools.size).toBe(0);
    expect(state.agents.socrate.busy).toBe(false);
  });

  it('caps intruders like the broadcaster', () => {
    const state = idle();
    for (let i = 0; i < MAX_INTRUDERS + 2; i++) {
      applyLabEvent(state, { type: 'intrus.arrivee', id: `i${i}`, pays: 'France' });
    }
    expect(state.intruders.size).toBe(MAX_INTRUDERS);
    expect(state.otherIntruders).toBe(2);
    applyLabEvent(state, { type: 'intrus.depart', id: 'jamais-vu' });
    expect(state.otherIntruders).toBe(1);
  });
});

describe('lab view', () => {
  it('shows who is answered, the consultation and its tool', () => {
    const view = labView(stateFromSnapshot(SNAPSHOT), true);
    const alfred = view.get('alfred')!;
    expect(alfred.active).toBe(true);
    const statuses = alfred.tools.map((t) => t.status);
    expect(statuses).toEqual(['Répond à Hamid (voix)', 'Consulte Socrate']);
    const socrate = view.get('socrate')!;
    expect(socrate.tools.map((t) => t.status)).toEqual(['Consulté par Alfred', 'etat_hote']);
    expect(view.get('future')!.active).toBe(false);
    expect(view.get(`${INTRUDER_PREFIX}i1`)!.tools[0].status).toBe('Rôde depuis : Roumanie');
    expect(view.has(REPORT_KEY)).toBe(false);
  });

  it('raises the permission bubble while an action waits', () => {
    const state = idle();
    applyLabEvent(state, {
      type: 'courtier.attente',
      id: 'a1',
      action: 'redemarrage',
      cible: 'grafana',
    });
    const broker = labView(state, true).get(BROKER_KEY)!;
    expect(broker.permission).toBe(true);
    expect(broker.tools[0].status).toBe('Attend ta signature : redémarrer grafana');
  });

  it('keeps the permanent cast offline and says so', () => {
    const view = labView(stateFromSnapshot(SNAPSHOT), false);
    expect([...view.keys()]).toEqual(['alfred', 'socrate', 'future', 'ember', 'argus', BROKER_KEY]);
    for (const character of view.values()) {
      expect(character.active).toBe(false);
      expect(character.tools[0].status).toBe('Flux coupé, reconnexion…');
    }
  });
});

describe('lab bridge', () => {
  it('creates the cast as hooks-only lab agents, never persisted', () => {
    const store = new AgentStateStore();
    const bridge = new LabBridge(store);
    bridge.snapshot(SNAPSHOT);
    const names = [...store.values()].map((a) => a.directoryName);
    expect(names).toEqual(['Alfred', 'Socrate', 'Future', 'Ember', 'Argus', 'Courtier', 'Intrus']);
    for (const agent of store.values()) {
      expect(agent.providerId).toBe('lab');
      expect(agent.hooksOnly).toBe(true);
      expect(agent.isExternal).toBe(true);
      expect(toPersistedAgent(agent)).toBeNull();
    }
    const alfred = store.get(bridge.characters.get('alfred')!)!;
    expect(alfred.turnActive).toBe(true);
    expect([...alfred.activeToolStatuses.values()]).toContain('Répond à Hamid (voix)');
  });

  it('sends only the differences', () => {
    const store = new AgentStateStore();
    const bridge = new LabBridge(store);
    bridge.snapshot({ ...SNAPSHOT, agents: {}, outils: {}, delegations: {}, intrus: {} });
    const messages = recorder(store);
    const future = bridge.characters.get('future')!;

    bridge.event({ type: 'tour.debut', agent: 'future', prenom: 'Lina', mode: 'texte' });
    expect(messages).toEqual([
      {
        type: 'agentToolStart',
        id: future,
        toolId: 'lab-tour',
        status: 'Répond à Lina',
        toolName: 'tour',
        permissionActive: undefined,
      },
      { type: 'agentStatus', id: future, status: 'active' },
    ]);

    messages.length = 0;
    bridge.event({ type: 'tour.fin', agent: 'future', issue: 'ok' });
    expect(messages).toEqual([
      { type: 'agentToolDone', id: future, toolId: 'lab-tour' },
      { type: 'agentStatus', id: future, status: 'waiting' },
    ]);
    expect(store.get(future)!.activeToolIds.size).toBe(0);
  });

  it('shows and clears the broker permission', () => {
    const store = new AgentStateStore();
    const bridge = new LabBridge(store);
    bridge.snapshot({});
    const messages = recorder(store);
    const broker = bridge.characters.get(BROKER_KEY)!;
    bridge.event({ type: 'courtier.attente', id: 'a1', action: 'publication', cible: '2026-W50' });
    expect(messages).toContainEqual({ type: 'agentToolPermission', id: broker });
    expect(store.get(broker)!.permissionSent).toBe(true);
    messages.length = 0;
    bridge.event({ type: 'courtier.decision', id: 'a1', statut: 'executee' });
    expect(messages).toContainEqual({ type: 'agentToolPermissionClear', id: broker });
    expect(store.get(broker)!.permissionSent).toBe(false);
  });

  it('links a click to the chat: agent page, latest waiting card, nothing else', () => {
    const store = new AgentStateStore();
    const bridge = new LabBridge(store);
    bridge.snapshot({});
    const broker = bridge.characters.get(BROKER_KEY)!;
    expect(bridge.linkFor(bridge.characters.get('future')!)).toBe('/a/future');
    expect(bridge.linkFor(broker)).toBeNull(); // nothing waits
    bridge.event({ type: 'courtier.attente', id: 'Ab3_d-1', action: 'redemarrage' });
    bridge.event({ type: 'courtier.attente', id: 'Zz9', action: 'notification' });
    expect(bridge.linkFor(broker)).toBe('/action/Zz9');
    bridge.event({ type: 'courtier.decision', id: 'Zz9', statut: 'refusee' });
    expect(bridge.linkFor(broker)).toBe('/action/Ab3_d-1');
    bridge.event({ type: 'courtier.attente', id: '../logout', action: 'notification' });
    expect(bridge.linkFor(broker)).toBeNull(); // not a card id: no link
    bridge.event({ type: 'intrus.arrivee', id: 'i1', pays: 'Chili' });
    expect(bridge.linkFor(bridge.characters.get(`${INTRUDER_PREFIX}i1`)!)).toBeNull();
    expect(bridge.linkFor(42)).toBeNull(); // not a lab character
  });

  it('keeps agent links offline, drops stale card links', () => {
    const store = new AgentStateStore();
    const bridge = new LabBridge(store);
    bridge.snapshot({});
    bridge.event({ type: 'courtier.attente', id: 'a1', action: 'notification' });
    bridge.setOnline(false);
    expect(bridge.linkFor(bridge.characters.get('alfred')!)).toBe('/a/alfred');
    expect(bridge.linkFor(bridge.characters.get(BROKER_KEY)!)).toBeNull();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lets intruders come and go, lingering after they leave', () => {
    vi.useFakeTimers();
    const store = new AgentStateStore();
    const bridge = new LabBridge(store, 1_000);
    bridge.snapshot({});
    const removed: number[] = [];
    store.on('agentRemoved', (id) => removed.push(id));
    // Same batch, as the broadcaster sends short honeypot sessions.
    bridge.event({ type: 'intrus.arrivee', id: 'z9', pays: 'Brésil' });
    bridge.event({ type: 'intrus.depart', id: 'z9' });
    const intruder = bridge.characters.get(`${INTRUDER_PREFIX}z9`)!;
    expect(store.get(intruder)!.directoryName).toBe('Intrus');
    expect([...store.get(intruder)!.activeToolStatuses.values()]).toEqual(['Repart (Brésil)']);
    expect(removed).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(removed).toEqual([intruder]);
    expect(bridge.characters.has(`${INTRUDER_PREFIX}z9`)).toBe(false);
  });

  it('stops lingering timers on dispose', () => {
    vi.useFakeTimers();
    const store = new AgentStateStore();
    const bridge = new LabBridge(store, 1_000);
    bridge.snapshot({});
    bridge.event({ type: 'intrus.arrivee', id: 'z1' });
    bridge.event({ type: 'intrus.depart', id: 'z1' });
    bridge.dispose();
    expect(vi.getTimerCount()).toBe(0);
    expect(store.size).toBe(0);
  });

  it('marks the cast offline, then removes it on dispose', () => {
    const store = new AgentStateStore();
    const bridge = new LabBridge(store);
    bridge.snapshot(SNAPSHOT);
    bridge.setOnline(false);
    expect(store.size).toBe(6); // the five agents and the broker
    const alfred = store.get(bridge.characters.get('alfred')!)!;
    expect([...alfred.activeToolStatuses.values()]).toEqual(['Flux coupé, reconnexion…']);
    expect(alfred.turnActive).toBe(false);
    bridge.dispose();
    expect(store.size).toBe(0);
  });

  it('brings back a character closed from the office', () => {
    const store = new AgentStateStore();
    const bridge = new LabBridge(store);
    bridge.snapshot({});
    const ember = bridge.characters.get('ember')!;
    store.delete(ember);
    bridge.event({ type: 'tour.debut', agent: 'ember' });
    const back = bridge.characters.get('ember')!;
    expect(back).not.toBe(ember);
    expect(store.get(back)!.turnActive).toBe(true);
  });
});
