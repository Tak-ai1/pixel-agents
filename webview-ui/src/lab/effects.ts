/**
 * Lab fork (ADR-016): how much of the QG néon effects to draw. Kept by the browser
 * (localStorage), so it works the same in VS Code and in the online QG.
 */

export type LabEffects = 'complet' | 'sobre' | 'coupe';

const KEY = 'pixel-agents.lab.effects';
const ORDER: LabEffects[] = ['complet', 'sobre', 'coupe'];
export const EFFECT_LABELS: Record<LabEffects, string> = {
  complet: 'Effets : complets',
  sobre: 'Effets : sobres',
  coupe: 'Effets : coupés',
};

function initial(): LabEffects {
  try {
    const saved = globalThis.localStorage?.getItem(KEY);
    if (saved === 'complet' || saved === 'sobre' || saved === 'coupe') return saved;
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 'sobre';
  } catch {
    // storage refused (sandboxed webview): keep the default
  }
  return 'complet';
}

let mode: LabEffects = initial();
const listeners = new Set<(m: LabEffects) => void>();

export function labEffects(): LabEffects {
  return mode;
}

export function cycleLabEffects(): LabEffects {
  mode = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
  try {
    globalThis.localStorage?.setItem(KEY, mode);
  } catch {
    // not kept across reloads, still applied
  }
  for (const listener of listeners) listener(mode);
  return mode;
}

export function onLabEffects(listener: (m: LabEffects) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
