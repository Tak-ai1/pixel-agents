/** Provider id of the agents the lab bridge owns (never persisted, never scanned). */
export const LAB_PROVIDER_ID = 'lab';

/** Pseudo project dir of lab agents: not a filesystem path, so it never matches a workspace. */
export const LAB_PROJECT_DIR = 'lab:';

/**
 * First id of lab agents. Restored agents keep their persisted ids, so the lab
 * takes its own range, below the sub-agent shadow store (1_000_000).
 */
export const LAB_ID_BASE = 500_000;

/**
 * How long a departed intruder stays in the office. Honeypot sessions last seconds
 * and the broadcaster reports arrival and departure in the same batch, so without
 * it an intruder would vanish the moment it appears.
 */
export const INTRUDER_LINGER_MS = 30_000;
/** The lab scene (ADR-016) is re-sent this often, for offices opened in between. */
export const SCENE_REPEAT_MS = 5_000;

/** Whether an agent belongs to the lab bridge. */
export function isLabAgent(agent: { providerId?: string }): boolean {
  return agent.providerId === LAB_PROVIDER_ID;
}
