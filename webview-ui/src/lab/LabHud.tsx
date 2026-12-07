import { useEffect, useState } from 'react';

import { cycleLabEffects, EFFECT_LABELS, labEffects, onLabEffects } from './effects.js';

/** Lab fork (ADR-016): the effects switch of the QG néon (complets, sobres, coupés). */
export function LabHud() {
  const [mode, setMode] = useState(labEffects());
  useEffect(() => onLabEffects(setMode), []);
  return (
    <button
      type="button"
      onClick={() => cycleLabEffects()}
      title="Effets du QG néon : complets, sobres (sans pluie ni CRT) ou coupés"
      style={{
        position: 'absolute',
        right: 8,
        bottom: 30,
        padding: '2px 8px',
        font: 'bold 11px "Courier New", monospace',
        color: '#19f0ff',
        background: 'rgba(5,2,15,0.8)',
        border: '1px solid #19f0ff',
        cursor: 'pointer',
        zIndex: 5,
      }}
    >
      {EFFECT_LABELS[mode]}
    </button>
  );
}
