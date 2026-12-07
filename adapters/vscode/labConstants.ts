// ── Lab bridge (fork) ───────────────────────────────────────
/** URL of the lab broadcaster's SSE stream (contributes.configuration). */
export const CONFIG_KEY_LAB_FLUX_URL = 'pixel-agents.lab.fluxUrl';
/** Bearer token of the stream, kept in VS Code SecretStorage, never in settings. */
export const SECRET_KEY_LAB_FLUX_TOKEN = 'pixel-agents.lab.fluxToken';
export const COMMAND_LAB_SET_TOKEN = 'pixel-agents.lab.setToken';
export const COMMAND_LAB_CLEAR_TOKEN = 'pixel-agents.lab.clearToken';
/** Base URL of the lab's chat: a click on a lab character opens its page there (links only). */
export const CONFIG_KEY_LAB_CHAT_URL = 'pixel-agents.lab.chatUrl';
/** Internal command (not contributed): open the chat page of a lab character, by agent id. */
export const COMMAND_LAB_OPEN = 'pixel-agents.lab.open';
/** The broadcaster's consumer tokens are at least this long. */
export const LAB_TOKEN_MIN_LENGTH = 32;
