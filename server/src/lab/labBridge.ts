/**
 * Lab bridge: shows the lab's agents (ADR-014 broadcaster) in the office.
 *
 * The lab is not a CLI the office launches, so it is not a HookProvider: its
 * characters are hooks-only external agents owned by this bridge. Each update
 * computes the wanted cast (labView) and sends the office only the difference,
 * through the same store messages the hook handler uses. Agent fields are kept
 * in step so a client that connects later gets the same picture
 * (resendAgentActivity). Nothing is persisted: the broadcaster is the truth.
 */

import type { Directory } from '../../../core/src/messages.js';
import { createAgentState } from '../agentState.js';
import type { AgentStateStore } from '../agentStateStore.js';
import { readConfig } from '../configPersistence.js';
import { assignPaletteIfNeeded } from '../paletteAssigner.js';
import type { AgentState } from '../types.js';
import {
  INTRUDER_LINGER_MS,
  LAB_ID_BASE,
  LAB_PROJECT_DIR,
  LAB_PROVIDER_ID,
  SCENE_REPEAT_MS,
} from './labConstants.js';
import {
  describeEvent,
  eventTime,
  labScene,
  TICKER_SIZE,
  tickerFromHistory,
  type TickerLine,
} from './labScene.js';
import { applyLabEvent, emptyLabState, type LabState, stateFromSnapshot } from './labState.js';
import { type LabCharacter, labLink, labView } from './labView.js';

interface Shown {
  agentId: number;
  character: LabCharacter;
}

/** A user Directory named like the character: its default characters dress it. */
function directoryFor(label: string): Directory | undefined {
  try {
    const found = readConfig().directories.find((d) => d.name === label);
    return found ? { ...found, source: 'user' } : undefined;
  } catch {
    return undefined;
  }
}

export class LabBridge {
  private state: LabState = emptyLabState();
  private online = false;
  private nextId = LAB_ID_BASE;
  private readonly shown = new Map<string, Shown>();
  /** Departed intruders still shown for a while (see INTRUDER_LINGER_MS). */
  private readonly leaving = new Map<string, { country?: string }>();
  private readonly leaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Ticker lines (history then live) and the last scene sent, as JSON. */
  private ticker: TickerLine[] = [];
  private lastScene = '';
  /** The scene is re-sent now and then, so an office opened later gets it too. */
  private readonly sceneTimer: ReturnType<typeof setInterval>;
  private readonly onRemoved = (id: number) => {
    // Closed from the office: forget it; the next update brings it back if still wanted.
    for (const [key, s] of this.shown) {
      if (s.agentId === id) this.shown.delete(key);
    }
  };

  constructor(
    private readonly store: AgentStateStore,
    private readonly lingerMs = INTRUDER_LINGER_MS,
  ) {
    store.on('agentRemoved', this.onRemoved);
    this.sceneTimer = setInterval(() => this.sendScene(true), SCENE_REPEAT_MS);
    this.sceneTimer.unref?.();
  }

  /** The cast as currently shown (key → agent id), for tests and diagnostics. */
  get characters(): ReadonlyMap<string, number> {
    return new Map([...this.shown].map(([key, s]) => [key, s.agentId]));
  }

  /** Chat path a click on this character opens (see labLink), or null. */
  linkFor(agentId: number): string | null {
    for (const [key, s] of this.shown) {
      if (s.agentId === agentId) return labLink(key, this.state, this.online);
    }
    return null;
  }

  snapshot(data: unknown): void {
    this.state = stateFromSnapshot(data);
    this.ticker = tickerFromHistory((data as { historique?: unknown } | null)?.historique);
    this.online = true;
    this.render();
  }

  event(data: unknown): void {
    this.keepDeparting(data);
    const line = describeEvent(data, this.state);
    if (line) {
      const ts = eventTime((data as { ts?: unknown }).ts);
      this.ticker = [...this.ticker, { ts, text: line }].slice(-TICKER_SIZE);
    }
    if (applyLabEvent(this.state, data) || line) this.render();
  }

  setOnline(isOnline: boolean): void {
    if (this.online === isOnline) return;
    this.online = isOnline;
    this.render();
  }

  /** Remove every lab character (bridge switched off). */
  dispose(): void {
    this.store.off('agentRemoved', this.onRemoved);
    clearInterval(this.sceneTimer);
    for (const timer of this.leaveTimers.values()) {
      clearTimeout(timer);
    }
    this.leaveTimers.clear();
    this.leaving.clear();
    for (const { agentId } of [...this.shown.values()]) {
      this.store.delete(agentId);
    }
    this.shown.clear();
  }

  private render(): void {
    const wanted = labView(this.state, this.online, this.leaving);
    for (const [key, s] of [...this.shown]) {
      if (!wanted.has(key)) {
        this.shown.delete(key);
        this.store.delete(s.agentId);
      }
    }
    for (const [key, character] of wanted) {
      const current = this.shown.get(key);
      if (current) {
        this.update(current, character);
      } else {
        this.create(key, character);
      }
    }
    this.sendScene(false);
  }

  /** Broadcast the scene when it changed (or always, for offices opened since). */
  private sendScene(always: boolean): void {
    const ids = new Map([...this.shown].map(([key, s]) => [key, s.agentId]));
    const scene = labScene(this.state, this.online, ids, this.leaving, this.ticker);
    const json = JSON.stringify(scene);
    if (!always && json === this.lastScene) return;
    this.lastScene = json;
    this.store.broadcast(scene as unknown as Record<string, unknown>);
  }

  /** Before an intruder's departure is applied, keep it on screen for a while. */
  private keepDeparting(data: unknown): void {
    const event = data as { type?: unknown; id?: unknown } | null;
    if (event?.type !== 'intrus.depart' || typeof event.id !== 'string') return;
    const intruder = this.state.intruders.get(event.id);
    if (!intruder) return;
    const id = event.id;
    this.leaving.set(id, { ...intruder });
    clearTimeout(this.leaveTimers.get(id));
    this.leaveTimers.set(
      id,
      setTimeout(() => {
        this.leaveTimers.delete(id);
        this.leaving.delete(id);
        this.render();
      }, this.lingerMs),
    );
  }

  private create(key: string, character: LabCharacter): void {
    const id = this.nextId++;
    const agent = createAgentState({
      id,
      sessionId: `${LAB_PROVIDER_ID}-${key}`,
      isExternal: true,
      projectDir: LAB_PROJECT_DIR,
      jsonlFile: '',
      hooksOnly: true,
      hookDelivered: true,
      providerId: LAB_PROVIDER_ID,
      directoryName: character.label,
      lastDataAt: Date.now(),
    });
    assignPaletteIfNeeded(agent, this.store, { directory: directoryFor(character.label) });
    this.store.set(id, agent);
    const empty: LabCharacter = {
      label: character.label,
      active: false,
      permission: false,
      tools: [],
    };
    const shown: Shown = { agentId: id, character: empty };
    this.shown.set(key, shown);
    this.update(shown, character);
  }

  private update(shown: Shown, next: LabCharacter): void {
    const agent = this.store.get(shown.agentId);
    if (!agent) return;
    const id = shown.agentId;
    const before = new Map(shown.character.tools.map((t) => [t.id, t]));
    const after = new Map(next.tools.map((t) => [t.id, t]));

    for (const [toolId, tool] of before) {
      const kept = after.get(toolId);
      if (kept && kept.status === tool.status) continue;
      this.toolDone(agent, toolId);
    }
    for (const [toolId, tool] of after) {
      const was = before.get(toolId);
      if (was && was.status === tool.status) continue;
      agent.activeToolIds.add(toolId);
      agent.activeToolStatuses.set(toolId, tool.status);
      agent.activeToolNames.set(toolId, tool.name);
      this.store.broadcast({
        type: 'agentToolStart',
        id,
        toolId,
        status: tool.status,
        toolName: tool.name,
        permissionActive: next.permission || undefined,
      });
    }

    if (next.permission && !shown.character.permission) {
      agent.permissionSent = true;
      this.store.broadcast({ type: 'agentToolPermission', id });
    } else if (!next.permission && shown.character.permission) {
      agent.permissionSent = false;
      this.store.broadcast({ type: 'agentToolPermissionClear', id });
    }

    if (next.active && !shown.character.active) {
      agent.isWaiting = false;
      agent.turnActive = true;
      this.store.broadcast({ type: 'agentStatus', id, status: 'active' });
    } else if (!next.active && shown.character.active) {
      agent.isWaiting = true;
      agent.turnActive = false;
      this.store.broadcast({ type: 'agentStatus', id, status: 'waiting' });
    }

    agent.lastDataAt = Date.now();
    shown.character = next;
  }

  private toolDone(agent: AgentState, toolId: string): void {
    agent.activeToolIds.delete(toolId);
    agent.activeToolStatuses.delete(toolId);
    agent.activeToolNames.delete(toolId);
    this.store.broadcast({ type: 'agentToolDone', id: agent.id, toolId });
  }
}
