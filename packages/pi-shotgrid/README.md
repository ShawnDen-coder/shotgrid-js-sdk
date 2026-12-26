# pi-shotgrid-guard

[中文](README.zh-CN.md) | [English](README.md)

A standalone [Pi coding agent](https://github.com/badlogic/pi-mono) extension package for **using and safely guarding `shotgrid-cli`**—combining configurable policy, read-only CLI shortcut commands, and diff-backed write approval.

## Install

```sh
pi install ./packages/pi-shotgrid
```

Or try it for a single session:

```sh
pi -e ./packages/pi-shotgrid/src/index.ts
```

## Quick CLI Commands (Direct, Zero LLM Tokens)

All read-only shortcuts are declaratively defined in `src/config.ts` and automatically reuse your `/sg-project` default context:

- `/sg-auth` — check active authentication profile and token expiry
- `/sg-entities [--search <text>]` — list ShotGrid entity API names
- `/sg-explain <Entity>[.<field>]` — inspect entity fields, types, and allowed operations
- `/sg-get <Entity/ID> [--fields ...]` — read one record
- `/sg-find <Entity> [-w <expr>...] [--limit <n>]` — query records with bounded default limit
- `/sg-summarize <Entity> --agg <field:type> [--by <field>]` — aggregate records on the server

## Guard & Context Commands

- `/sg-ro [on|off|status]` — toggle read-only (`SG:RO`) vs write-approval (`SG:RW`) mode
- `/sg-project <id|clear>` — set or clear default project ID injected into prompts and slash commands
- `/sg-status` — show active CLI executable, guard mode, and project context

## Configuration

Override defaults via environment variables (`SHOTGRID_CLI_BIN`, `SHOTGRID_GUARD_READ_ONLY`, `SHOTGRID_DEFAULT_PROJECT`), an optional `.pi-shotgrid.json` in the workspace root, or programmatic overrides passed to `shotgridGuardExtension(pi, overrides)`.

Invalid `defaultReadOnly` / `SHOTGRID_GUARD_READ_ONLY` values always fail closed (`true`).

## Safety Features

- **Read-only by default (`SG:RO`)**: Blocks remote writes (`create`, `update`, `delete`, `revive`), `unknown` verbs (fail-closed), `SHOTGRID_READ_ONLY=0` overrides, and nested shell wrappers (`eval`, `iex`, `bash -c`, `pwsh -Command`, `cmd /c`, `node -e`, `python -c`, `xargs`, `Start-Process`) while allowing previews (`--validate` or `-n`/`--dry-run` without `-y`).
- **Dynamic CLI contract**: Discovers `effect`, `dryRun`, `diff`, and value-taking flags directly from `shotgrid commands --json` and `inspect <cmd> --json`.
- **Live diff approval (`SG:RW`)**: After `/sg-ro off`, intercepts mutating calls (including chained commands and `$(...)` / backtick substitutions), executes a safe preview (`-n --diff --json` or `-n --json`), and requests `ctx.ui.confirm(...)` approval.

## Tests

```sh
pnpm --filter pi-shotgrid-guard test
pnpm --filter pi-shotgrid-guard typecheck
```
