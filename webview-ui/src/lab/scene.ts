/**
 * Lab fork (ADR-016, QG néon): the latest `labScene` message from the lab bridge.
 *
 * Kept outside React: the staging (director) and the render pass read it every frame.
 */

export interface LabMeeting {
  from: number;
  to: number;
  tool: string | null;
}

export interface LabIntruder {
  id: number;
  country: string | null;
  leaving: boolean;
}

export interface LabTickerLine {
  ts: number;
  text: string;
}

export interface LabScene {
  online: boolean;
  meetings: LabMeeting[];
  intruders: LabIntruder[];
  others: number;
  pending: number;
  breaker: boolean;
  report: string | null;
  busy: number;
  ticker: LabTickerLine[];
}

let current: LabScene | null = null;

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const list = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    : [];

/** Parse a `labScene` message defensively (it crosses a process boundary). */
export function parseLabScene(msg: Record<string, unknown>): LabScene {
  return {
    online: msg.online === true,
    meetings: list(msg.meetings).map((m) => ({
      from: num(m.from, NaN),
      to: num(m.to, NaN),
      tool: strOrNull(m.tool),
    })),
    intruders: list(msg.intruders).map((i) => ({
      id: num(i.id, NaN),
      country: strOrNull(i.country),
      leaving: i.leaving === true,
    })),
    others: num(msg.others),
    pending: num(msg.pending),
    breaker: msg.breaker === true,
    report: strOrNull(msg.report),
    busy: num(msg.busy),
    ticker: list(msg.ticker)
      .map((t) => ({ ts: num(t.ts), text: typeof t.text === 'string' ? t.text : '' }))
      .filter((t) => t.text),
  };
}

export function setLabScene(msg: Record<string, unknown>): void {
  current = parseLabScene(msg);
}

export function getLabScene(): LabScene | null {
  return current;
}
