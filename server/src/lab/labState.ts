/**
 * Mirror of the lab event broadcaster's state (lab-agents `diffuseur`, ADR-014).
 *
 * The broadcaster sends a snapshot (`instantane`) on connect, then live events
 * (`evenement`). This module applies both to a plain state object, exactly as
 * the broadcaster does, so the office can be rebuilt from either. Pure: no I/O,
 * no timers; unknown events and malformed fields are ignored.
 */

/** Intruders the broadcaster shows at once; the rest are only counted. */
export const MAX_INTRUDERS = 5;

export const LAB_AGENTS = ['alfred', 'socrate', 'future', 'ember', 'argus'] as const;
export type LabAgentId = (typeof LAB_AGENTS)[number];

export interface LabTurn {
  busy: boolean;
  firstName?: string;
  mode?: string;
}

export interface LabState {
  agents: Record<LabAgentId, LabTurn>;
  /** Running tools by event id. */
  tools: Map<string, { agent: LabAgentId; tool: string }>;
  /** Running consultations by event id. */
  delegations: Map<string, { from: LabAgentId; to: LabAgentId }>;
  /** Broker actions waiting for a signed confirmation, by action id. */
  pending: Map<string, { action: string; target?: string }>;
  circuitBreaker: boolean;
  /** Weekly honeypot report being drafted (ISO week), or null. */
  report: string | null;
  /** Honeypot intruders shown (opaque id → country), at most a handful. */
  intruders: Map<string, { country?: string }>;
  /** Intruders not shown (over the broadcaster's cap). */
  otherIntruders: number;
}

export function emptyLabState(): LabState {
  return {
    agents: {
      alfred: { busy: false },
      socrate: { busy: false },
      future: { busy: false },
      ember: { busy: false },
      argus: { busy: false },
    },
    tools: new Map(),
    delegations: new Map(),
    pending: new Map(),
    circuitBreaker: false,
    report: null,
    intruders: new Map(),
    otherIntruders: 0,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function isAgent(value: unknown): value is LabAgentId {
  return typeof value === 'string' && (LAB_AGENTS as readonly string[]).includes(value);
}

function turnFrom(raw: unknown): LabTurn {
  if (!isRecord(raw) || raw.occupe !== true) return { busy: false };
  return { busy: true, firstName: str(raw.prenom), mode: str(raw.mode) };
}

/** Build the state from a snapshot (`instantane`). */
export function stateFromSnapshot(snapshot: unknown): LabState {
  const state = emptyLabState();
  if (!isRecord(snapshot)) return state;
  if (isRecord(snapshot.agents)) {
    for (const id of LAB_AGENTS) {
      state.agents[id] = turnFrom(snapshot.agents[id]);
    }
  }
  if (isRecord(snapshot.outils)) {
    for (const [id, raw] of Object.entries(snapshot.outils)) {
      if (isRecord(raw) && isAgent(raw.agent) && str(raw.outil)) {
        state.tools.set(id, { agent: raw.agent, tool: raw.outil as string });
      }
    }
  }
  if (isRecord(snapshot.delegations)) {
    for (const [id, raw] of Object.entries(snapshot.delegations)) {
      if (isRecord(raw) && isAgent(raw.de) && isAgent(raw.vers)) {
        state.delegations.set(id, { from: raw.de, to: raw.vers });
      }
    }
  }
  const broker = snapshot.courtier;
  if (isRecord(broker)) {
    if (isRecord(broker.attentes)) {
      for (const [id, raw] of Object.entries(broker.attentes)) {
        if (isRecord(raw) && str(raw.action)) {
          state.pending.set(id, { action: raw.action as string, target: str(raw.cible) });
        }
      }
    }
    state.circuitBreaker = broker.coupe_circuit === true;
  }
  if (isRecord(snapshot.rapport)) state.report = str(snapshot.rapport.semaine) ?? '';
  const intruders = snapshot.intrus;
  if (isRecord(intruders)) {
    if (isRecord(intruders.presents)) {
      for (const [id, raw] of Object.entries(intruders.presents)) {
        state.intruders.set(id, { country: isRecord(raw) ? str(raw.pays) : undefined });
      }
    }
    if (typeof intruders.autres === 'number' && intruders.autres > 0) {
      state.otherIntruders = intruders.autres;
    }
  }
  return state;
}

/** Apply one live event (`evenement`) in place. Returns false when ignored. */
export function applyLabEvent(state: LabState, event: unknown): boolean {
  if (!isRecord(event)) return false;
  const id = str(event.id);
  switch (event.type) {
    case 'tour.debut':
      if (!isAgent(event.agent)) return false;
      state.agents[event.agent] = {
        busy: true,
        firstName: str(event.prenom),
        mode: str(event.mode),
      };
      return true;
    case 'tour.fin': {
      if (!isAgent(event.agent)) return false;
      const agent = event.agent;
      state.agents[agent] = { busy: false };
      for (const [toolId, tool] of state.tools) {
        if (tool.agent === agent) state.tools.delete(toolId);
      }
      return true;
    }
    case 'outil.debut':
      if (!id || !isAgent(event.agent) || !str(event.outil)) return false;
      state.tools.set(id, { agent: event.agent, tool: event.outil as string });
      return true;
    case 'outil.fin':
      return id !== undefined && state.tools.delete(id);
    case 'delegation.debut':
      if (!id || !isAgent(event.de) || !isAgent(event.vers)) return false;
      state.delegations.set(id, { from: event.de, to: event.vers });
      return true;
    case 'delegation.fin':
      return id !== undefined && state.delegations.delete(id);
    case 'courtier.attente':
      if (!id || !str(event.action)) return false;
      state.pending.set(id, { action: event.action as string, target: str(event.cible) });
      return true;
    case 'courtier.decision':
      return id !== undefined && state.pending.delete(id);
    case 'courtier.coupe_circuit':
      state.circuitBreaker = true;
      return true;
    case 'rapport.debut':
      state.report = str(event.semaine) ?? '';
      return true;
    case 'rapport.fin':
      state.report = null;
      return true;
    case 'intrus.arrivee':
      if (!id) return false;
      if (state.intruders.size < MAX_INTRUDERS) {
        state.intruders.set(id, { country: str(event.pays) });
      } else {
        state.otherIntruders += 1;
      }
      return true;
    case 'intrus.depart':
      if (!id) return false;
      if (!state.intruders.delete(id)) state.otherIntruders = Math.max(0, state.otherIntruders - 1);
      return true;
    default:
      return false;
  }
}
