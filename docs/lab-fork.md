# Lab fork

This fork (branch `lab`) adds one thing to Pixel Agents: the agents of a self-hosted
homelab appear in the office next to the Claude Code sessions. The upstream code is
kept as is, except for two one-line guards (`agentPersistence.ts`, `fileWatcher.ts`)
and the wiring in `adapters/vscode/extension.ts`.

## How it works

- The homelab runs an **event broadcaster** that serves a read-only Server-Sent Events
  stream: a snapshot on connect, then events (turns, tools, consultations between agents,
  actions waiting for a signed confirmation, weekly report, honeypot intruders). The
  stream carries metadata only: no message text, no tool arguments, no IP addresses.
- `server/src/lab/` mirrors that state (`labState.ts`), derives the cast to show
  (`labView.ts`) and reconciles it with the agent store (`labBridge.ts`), sending the
  office only the differences, with the same messages the hook handler uses.
- Lab characters are hooks-only external agents with their own id range. They are never
  persisted and never scanned for transcripts: the broadcaster is the source of truth.
- The office **displays**; it sends nothing back. Confirmations stay in the homelab's own
  chat, behind its own authentication and signatures.

## Settings

- `pixel-agents.lab.fluxUrl`: HTTPS URL of the stream (machine scope). Empty disables
  the bridge.
- Token: command **Pixel Agents (lab): Set Flux Token**. It is stored in VS Code
  SecretStorage (the OS credential store), never in `settings.json`.

## Look of the lab agents

Create a user Directory named like a lab character (`Alfred`, `Socrate`, `Future`,
`Ember`, `Courtier`, `Intrus`) and give it default characters: the bridge dresses that
character with them. Areas map on the same names.

## Build

The CI (`.github/workflows/lab.yml`) installs from the lockfile, runs the checks and
tests, builds the VSIX, verifies it in an extension host and publishes it as an
artifact with its SHA-256. The extension id is `tak-ai1.pixel-agents`, so the
Marketplace never replaces it; uninstall the upstream extension first (both would
install the same Claude Code hooks).
