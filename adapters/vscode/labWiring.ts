import * as vscode from 'vscode';

import type { AgentStateStore } from '../../server/src/agentStateStore.js';
import { FluxClient } from '../../server/src/lab/fluxClient.js';
import { LabBridge } from '../../server/src/lab/labBridge.js';
import {
  COMMAND_LAB_CLEAR_TOKEN,
  COMMAND_LAB_OPEN,
  COMMAND_LAB_SET_TOKEN,
  CONFIG_KEY_LAB_CHAT_URL,
  CONFIG_KEY_LAB_FLUX_URL,
  LAB_TOKEN_MIN_LENGTH,
  SECRET_KEY_LAB_FLUX_TOKEN,
} from './labConstants.js';

/**
 * Starts the lab bridge (fork) when both the stream URL (setting) and its token
 * (SecretStorage) are set, and restarts it when either changes. HTTPS only: the
 * token must never travel in clear.
 */
export function startLabBridge(
  context: vscode.ExtensionContext,
  store: AgentStateStore,
): vscode.Disposable {
  let client: FluxClient | null = null;
  let bridge: LabBridge | null = null;
  let generation = 0;

  const stop = () => {
    client?.stop();
    client = null;
    bridge?.dispose();
    bridge = null;
  };

  const restart = async () => {
    const mine = ++generation;
    stop();
    const config = vscode.workspace.getConfiguration();
    const url = config.get<string>(CONFIG_KEY_LAB_FLUX_URL, '').trim();
    const token = await context.secrets.get(SECRET_KEY_LAB_FLUX_TOKEN);
    if (mine !== generation || !url || !token) return;
    if (!url.startsWith('https://')) {
      void vscode.window.showWarningMessage(
        'Pixel Agents (lab) : le flux doit être en HTTPS, le jeton ne part jamais en clair.',
      );
      return;
    }
    const current = new LabBridge(store);
    bridge = current;
    client = new FluxClient(url, token, {
      snapshot: (data) => current.snapshot(data),
      event: (data) => current.event(data),
      online: (isOnline) => current.setOnline(isOnline),
      log: (message) => console.log(message),
    });
    void client.start();
  };

  const disposables: vscode.Disposable[] = [
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(CONFIG_KEY_LAB_FLUX_URL)) void restart();
    }),
    context.secrets.onDidChange((e) => {
      if (e.key === SECRET_KEY_LAB_FLUX_TOKEN) void restart();
    }),
    vscode.commands.registerCommand(COMMAND_LAB_SET_TOKEN, async () => {
      const tooShort = `${LAB_TOKEN_MIN_LENGTH} caractères au moins`;
      const token = await vscode.window.showInputBox({
        title: 'Pixel Agents (lab) : jeton du flux',
        prompt: 'Jeton porteur du consommateur, gardé dans le coffre de secrets de VS Code.',
        password: true,
        ignoreFocusOut: true,
        validateInput: (value) => (value.trim().length >= LAB_TOKEN_MIN_LENGTH ? null : tooShort),
      });
      if (token) await context.secrets.store(SECRET_KEY_LAB_FLUX_TOKEN, token.trim());
    }),
    vscode.commands.registerCommand(COMMAND_LAB_CLEAR_TOKEN, async () => {
      await context.secrets.delete(SECRET_KEY_LAB_FLUX_TOKEN);
    }),
    // Click on a lab character: open its page in the chat, in the browser. A link, never a
    // command: the chat checks the session and the owner, and confirmations stay its signed cards.
    vscode.commands.registerCommand(COMMAND_LAB_OPEN, async (agentId: unknown) => {
      if (typeof agentId !== 'number') return;
      const path = bridge?.linkFor(agentId);
      if (!path) return;
      const base = vscode.workspace
        .getConfiguration()
        .get<string>(CONFIG_KEY_LAB_CHAT_URL, '')
        .trim()
        .replace(/\/+$/, '');
      if (!base.startsWith('https://')) {
        void vscode.window.showInformationMessage(
          `Pixel Agents (lab) : réglez ${CONFIG_KEY_LAB_CHAT_URL} (HTTPS) pour ouvrir les agents dans le chat.`,
        );
        return;
      }
      await vscode.env.openExternal(vscode.Uri.parse(`${base}${path}`, true));
    }),
  ];

  void restart();
  return new vscode.Disposable(() => {
    generation++;
    stop();
    for (const d of disposables) {
      d.dispose();
    }
  });
}
