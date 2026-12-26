# pi-shotgrid-guard

[中文](README.zh-CN.md) | [English](README.md)

A standalone [Pi coding agent](https://github.com/badlogic/pi-mono) extension package that wraps `shotgrid-cli` with **read-only default enforcement** and **diff-backed write approval**.

## Install

```sh
pi install ./packages/pi-shotgrid
```

Or try it for a single session:

```sh
pi -e ./packages/pi-shotgrid/src/index.ts
```

## Features

- **Read-only by default (`SG:RO`)**: Blocks remote writes (`create`, `update`, `delete`, `revive`), `SHOTGRID_READ_ONLY=0` overrides, and PowerShell/shell wrappers (`eval`, `iex`, `bash -c`, `pwsh -Command`, `cmd /c`) while allowing previews (`--validate` or `-n`/`--dry-run` without `-y`).
- **Live diff approval (`SG:RW`)**: After `/sg-ro off`, intercepts mutating commands (including chained commands and `$(...)` / backtick substitutions), runs a read-only preview (`-n --diff --json` or `-n --json`), and requests `ctx.ui.confirm(...)` approval.
- **Slash commands**: `/sg-ro [on|off|status]`, `/sg-project <id|clear>`, `/sg-status`.

## Tests

```sh
pnpm --filter pi-shotgrid-guard test
pnpm --filter pi-shotgrid-guard typecheck
```
