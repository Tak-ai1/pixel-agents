/**
 * Lab scene (ADR-016, QG néon): what the office stages beyond the characters themselves —
 * meetings at the Conseil, intruders escorted to the cells, the broker's vault, the ticker.
 *
 * Pure functions over the mirrored state; the bridge broadcasts the result as a `labScene`
 * message. Metadata only, like the stream itself: names, tool names, countries, actions.
 */

import { LAB_AGENTS, type LabAgentId, type LabState } from './labState.js';
import { ACTION_LABELS, AGENT_NAMES, INTRUDER_PREFIX } from './labView.js';

/** Lines kept for the ticker (the broadcaster's history holds 100 events). */
export const TICKER_SIZE = 40;

export interface TickerLine {
  /** Epoch milliseconds. */
  ts: number;
  text: string;
}

export interface LabSceneMessage {
  type: 'labScene';
  online: boolean;
  /** Delegations in progress, as office agent ids; `tool` = the consulted agent's tool. */
  meetings: Array<{ from: number; to: number; tool: string | null }>;
  /** Intruders on screen (agent ids); `leaving` = session over, shown a little longer. */
  intruders: Array<{ id: number; country: string | null; leaving: boolean }>;
  /** Intruders beyond the tracked ones. */
  others: number;
  /** Broker actions waiting for a signed confirmation. */
  pending: number;
  breaker: boolean;
  /** Week of the report being written, or null. */
  report: string | null;
  /** Busy agents plus tools in progress: drives the server room's pace. */
  busy: number;
  ticker: TickerLine[];
}

const STATUS_LABELS: Record<string, string> = {
  executee: 'exécutée',
  refusee: 'refusée',
  expiree: 'expirée',
  inconnue: 'inconnue',
  suspendue: 'suspendue',
  limite: 'limitée',
  echec: 'en échec',
};

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function agentName(value: unknown): string | undefined {
  return typeof value === 'string' && (LAB_AGENTS as readonly string[]).includes(value)
    ? AGENT_NAMES[value as LabAgentId]
    : undefined;
}

/** The broadcaster stamps events in epoch seconds; accept milliseconds too. */
export function eventTime(raw: unknown, now = Date.now()): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return now;
  return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
}

/**
 * One ticker line for an event, or null for the noise (tool ends, delegation ends) and for
 * anything malformed. `state` is the state BEFORE the event (an intruder's country is only
 * known until it leaves).
 */
export function describeEvent(raw: unknown, state?: LabState): string | null {
  const e = record(raw);
  if (!e) return null;
  switch (e.type) {
    case 'tour.debut': {
      const who = agentName(e.agent);
      if (!who) return null;
      const to = text(e.prenom) ? ` répond à ${e.prenom as string}` : ' prend un tour';
      return `${who}${to}${e.mode === 'voix' ? ' (voix)' : ''}`;
    }
    case 'tour.fin': {
      const who = agentName(e.agent);
      if (!who) return null;
      if (e.issue === 'erreur') return `${who} : tour en erreur`;
      if (e.issue === 'arret') return `${who} : tour arrêté`;
      return `${who} a répondu`;
    }
    case 'outil.debut': {
      const who = agentName(e.agent);
      const tool = text(e.outil);
      return who && tool ? `${who} · ${tool}` : null;
    }
    case 'outil.fin': {
      const who = agentName(e.agent);
      const tool = text(e.outil);
      return who && tool && e.erreur === true ? `${who} · ${tool} en erreur` : null;
    }
    case 'delegation.debut': {
      const from = agentName(e.de);
      const to = agentName(e.vers);
      return from && to ? `${from} consulte ${to} au Conseil` : null;
    }
    case 'courtier.attente': {
      const action = text(e.action);
      if (!action) return null;
      const verb = ACTION_LABELS[action] ?? action;
      const target = text(e.cible);
      return `Courtier : ${verb}${target ? ` ${target}` : ''}, attend ta signature`;
    }
    case 'courtier.decision': {
      const status = text(e.statut);
      if (!status) return null;
      const action = text(e.action);
      const what = action ? ` (${ACTION_LABELS[action] ?? action})` : '';
      return `Courtier : action${what} ${STATUS_LABELS[status] ?? status}`;
    }
    case 'courtier.coupe_circuit':
      return 'Coupe-circuit déclenché : le courtier ne propose plus rien';
    case 'rapport.debut':
      return text(e.semaine) ? `Rapport ${e.semaine as string} en rédaction` : null;
    case 'rapport.fin': {
      const week = text(e.semaine);
      if (!week) return null;
      return e.issue === 'ok' ? `Rapport ${week} prêt` : `Rapport ${week} en échec`;
    }
    case 'intrus.arrivee': {
      if (!text(e.id)) return null;
      const from = text(e.pays) ? ` (${e.pays as string})` : '';
      return `Intrus${from} au port 22 : escorté au pot de miel`;
    }
    case 'intrus.depart': {
      const id = text(e.id);
      if (!id) return null;
      const country = state?.intruders.get(id)?.country;
      return `Intrus${country ? ` (${country})` : ''} reparti`;
    }
    default:
      return null;
  }
}

/** Ticker lines from the snapshot's history (oldest first), the last TICKER_SIZE. */
export function tickerFromHistory(history: unknown, now = Date.now()): TickerLine[] {
  if (!Array.isArray(history)) return [];
  const lines: TickerLine[] = [];
  for (const event of history) {
    const line = describeEvent(event);
    if (line) lines.push({ ts: eventTime(record(event)?.ts, now), text: line });
  }
  return lines.slice(-TICKER_SIZE);
}

export function labScene(
  state: LabState,
  online: boolean,
  ids: ReadonlyMap<string, number>,
  leaving: ReadonlyMap<string, { country?: string }>,
  ticker: readonly TickerLine[],
): LabSceneMessage {
  const meetings: LabSceneMessage['meetings'] = [];
  if (online) {
    for (const { from, to } of state.delegations.values()) {
      const a = ids.get(from);
      const b = ids.get(to);
      if (a === undefined || b === undefined) continue;
      const tool = [...state.tools.values()].find((t) => t.agent === to)?.tool ?? null;
      meetings.push({ from: a, to: b, tool });
    }
  }
  const intruders: LabSceneMessage['intruders'] = [];
  const add = (key: string, country: string | undefined, isLeaving: boolean) => {
    const id = ids.get(`${INTRUDER_PREFIX}${key}`);
    if (id !== undefined) intruders.push({ id, country: country ?? null, leaving: isLeaving });
  };
  if (online) {
    for (const [key, { country }] of state.intruders) add(key, country, false);
  }
  for (const [key, { country }] of leaving) {
    if (!online || !state.intruders.has(key)) add(key, country, true);
  }
  const busyAgents = LAB_AGENTS.filter((a) => state.agents[a].busy).length;
  return {
    type: 'labScene',
    online,
    meetings,
    intruders,
    others: online ? state.otherIntruders : 0,
    pending: online ? state.pending.size : 0,
    breaker: online && state.circuitBreaker,
    report: online ? state.report : null,
    busy: online ? busyAgents + state.tools.size : 0,
    ticker: [...ticker],
  };
}
