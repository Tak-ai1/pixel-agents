/**
 * What the office should show for a given lab state: one entry per character,
 * keyed by a stable id. Pure; the bridge reconciles it with the agent store.
 *
 * Labels are French: they are read by the lab's owner in the office.
 */

import { LAB_AGENTS, type LabAgentId, type LabState } from './labState.js';

export interface LabTool {
  id: string;
  status: string;
  name: string;
}

export interface LabCharacter {
  /** Name shown under the character (and the Directory key for Areas). */
  label: string;
  active: boolean;
  /** Permission bubble (a broker action waits for a signed confirmation). */
  permission: boolean;
  tools: LabTool[];
}

export const AGENT_NAMES: Record<LabAgentId, string> = {
  alfred: 'Alfred',
  socrate: 'Socrate',
  future: 'Future',
  ember: 'Ember',
  argus: 'Argus',
};

export const ACTION_LABELS: Record<string, string> = {
  redemarrage: 'redémarrer',
  bannissement: 'bannir une adresse',
  notification: 'notifier',
  publication: 'publier',
};

export const BROKER_KEY = 'courtier';
export const REPORT_KEY = 'rapport';
export const INTRUDER_PREFIX = 'intrus:';

function turnStatus(firstName: string | undefined, mode: string | undefined): string {
  const who = firstName ? `Répond à ${firstName}` : 'Répond';
  return mode === 'voix' ? `${who} (voix)` : who;
}

export function labView(
  state: LabState,
  online: boolean,
  leaving: ReadonlyMap<string, { country?: string }> = new Map(),
): Map<string, LabCharacter> {
  const view = new Map<string, LabCharacter>();

  if (!online) {
    // Keep the permanent cast in place and say why nothing moves.
    const offline = (label: string): LabCharacter => ({
      label,
      active: false,
      permission: false,
      tools: [{ id: 'lab-offline', status: 'Flux coupé, reconnexion…', name: 'lab' }],
    });
    for (const id of LAB_AGENTS) {
      view.set(id, offline(AGENT_NAMES[id]));
    }
    view.set(BROKER_KEY, offline('Courtier'));
    return view;
  }

  for (const id of LAB_AGENTS) {
    const turn = state.agents[id];
    const tools: LabTool[] = [];
    if (turn.busy) {
      tools.push({ id: 'lab-tour', status: turnStatus(turn.firstName, turn.mode), name: 'tour' });
    }
    for (const [delegationId, d] of state.delegations) {
      if (d.from === id) {
        tools.push({
          id: `lab-delegation-${delegationId}`,
          status: `Consulte ${AGENT_NAMES[d.to]}`,
          name: 'consulter_agent',
        });
      }
      if (d.to === id) {
        tools.push({
          id: `lab-consulte-${delegationId}`,
          status: `Consulté par ${AGENT_NAMES[d.from]}`,
          name: 'consultation',
        });
      }
    }
    for (const [toolId, t] of state.tools) {
      if (t.agent === id) {
        tools.push({ id: `lab-outil-${toolId}`, status: t.tool, name: t.tool });
      }
    }
    view.set(id, { label: AGENT_NAMES[id], active: tools.length > 0, permission: false, tools });
  }

  const brokerTools: LabTool[] = [];
  for (const [actionId, p] of state.pending) {
    const verb = ACTION_LABELS[p.action] ?? p.action;
    const what = p.target ? `${verb} ${p.target}` : verb;
    brokerTools.push({
      id: `lab-attente-${actionId}`,
      status: `Attend ta signature : ${what}`,
      name: 'attente',
    });
  }
  if (state.circuitBreaker) {
    brokerTools.push({
      id: 'lab-coupe-circuit',
      status: 'Coupe-circuit déclenché',
      name: 'alerte',
    });
  }
  view.set(BROKER_KEY, {
    label: 'Courtier',
    active: brokerTools.length > 0,
    permission: state.pending.size > 0,
    tools: brokerTools,
  });

  if (state.report !== null) {
    view.set(REPORT_KEY, {
      label: 'Rapport du lundi',
      active: true,
      permission: false,
      tools: [
        {
          id: 'lab-rapport',
          status: state.report ? `Rédige le rapport ${state.report}` : 'Rédige le rapport',
          name: 'rapport',
        },
      ],
    });
  }

  let first = true;
  for (const [intruderId, intruder] of state.intruders) {
    const where = intruder.country ?? 'pays inconnu';
    const others = first && state.otherIntruders > 0 ? ` (+${state.otherIntruders})` : '';
    first = false;
    view.set(`${INTRUDER_PREFIX}${intruderId}`, {
      label: 'Intrus',
      active: true,
      permission: false,
      tools: [{ id: 'lab-intrus', status: `Rôde depuis : ${where}${others}`, name: 'intrus' }],
    });
  }
  for (const [intruderId, intruder] of leaving) {
    if (state.intruders.has(intruderId)) continue;
    const where = intruder.country ?? 'pays inconnu';
    view.set(`${INTRUDER_PREFIX}${intruderId}`, {
      label: 'Intrus',
      active: true,
      permission: false,
      tools: [{ id: 'lab-intrus', status: `Repart (${where})`, name: 'intrus' }],
    });
  }

  return view;
}

/** Broker action ids as the broadcaster's contract allows them (URL-safe), checked again here. */
const ACTION_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Path in the lab's chat that a click on a character opens (ADR-015, links only):
 * an agent's page, or the conversation holding the latest broker card still waiting.
 * Null for characters without a page (report, intruders, idle broker).
 */
export function labLink(key: string, state: LabState, online: boolean): string | null {
  if ((LAB_AGENTS as readonly string[]).includes(key)) return `/a/${key}`;
  if (key !== BROKER_KEY || !online) return null;
  const latest = [...state.pending.keys()].pop();
  return latest && ACTION_ID.test(latest) ? `/action/${latest}` : null;
}
