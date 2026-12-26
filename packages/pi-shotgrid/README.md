# pi-shotgrid

[中文](README.zh-CN.md) | [English](README.md)

The full [Pi coding agent](https://github.com/badlogic/pi-mono) plugin for **`shotgrid-cli`**—providing a first-class structured `shotgrid` tool, full read/write slash commands, configurable policy, and diff-backed safety approvals.

## Install

```sh
pi install ./packages/pi-shotgrid
```

Or try it for a single session:

```sh
pi -e ./packages/pi-shotgrid/extensions/index.ts
```

## First-Class `shotgrid` Tool (For the LLM)

Registers a structured `shotgrid` tool via `pi.registerTool(...)` so the model invokes ShotGrid directly without fragile shell escaping:

- Accepts `{ command, target?, args?, input?, dryRun?, diff?, format? }`
- Renders **Markdown tables** by default (`format: "auto"` / `"table"`), **Mermaid relationship flowcharts** on demand (`format: "graph"`), or raw JSON (`format: "json"`), while preserving parsed JSON in `details.data`
- Passes structured `input` JSON through a temporary UTF-8 file (`-f`), avoiding PowerShell/Bash quoting issues
- Automatically injects default `-p <projectId>` and bounded `--limit` on reads
- Enforces `SG:RO` read-only default and `SG:RW` live diff preview + `ctx.ui.confirm(...)` approval before writes
- Keeps `bash` `tool_call` interception active so direct shell calls follow the exact same policy

## Slash Commands (Direct CLI Execution)

All commands are declaratively configured in `extensions/config.ts`:

- **Discovery & Auth**: `/sg-auth`, `/sg-commands`, `/sg-inspect <command>`
- **Schema & Read**: `/sg-entities [--search <text>]`, `/sg-explain <Entity>[.<field>]`, `/sg-get <Entity/ID>`, `/sg-graph <Entity/ID>`, `/sg-find <Entity> [-w ...]`, `/sg-summarize <Entity> --agg <field:type>`
- **Safe Writes (`SG:RW` + preview & confirm)**: `/sg-create`, `/sg-update`, `/sg-delete`, `/sg-revive`
- **Context & Mode**: `/sg-ro [on|off|status]`, `/sg-project <id|clear>`, `/sg-status`

## Bundled Skills & Prompt Templates

- `skills/shotgrid-cli/SKILL.md` — workflow guidance synced with the repository root skill
- `prompts/sg-triage.md` (`/sg-triage`) — summarize and triage active project tasks
- `prompts/sg-review-change.md` (`/sg-review-change`) — inspect field schema and preview a safe diff

## Configuration

Override defaults via environment variables (`SHOTGRID_CLI_BIN`, `SHOTGRID_GUARD_READ_ONLY`, `SHOTGRID_DEFAULT_PROJECT`), an optional `.pi-shotgrid.json` in the workspace root, or programmatic overrides passed to `shotgridExtension(pi, overrides)`.

Invalid `defaultReadOnly` / `SHOTGRID_GUARD_READ_ONLY` values always fail closed (`true`).

## Tests

```sh
pnpm --filter pi-shotgrid test
pnpm --filter pi-shotgrid typecheck
```
