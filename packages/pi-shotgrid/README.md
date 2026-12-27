[English](README.md) · [简体中文](README.zh-CN.md)

# pi-shotgrid

Full [Pi coding agent](https://github.com/badlogic/pi-mono) plugin for **`shotgrid-cli`**. It adds a structured `shotgrid` tool, 16 slash commands, bundled skill and prompt templates, Markdown/Mermaid rendering, and fail-closed diff-backed approval guards.

Published on **npmjs.org** with the `pi-package` keyword and `pi` manifest, so it is indexed on the [Pi package gallery](https://pi.dev/packages).

## Prerequisites

Install **`shotgrid-cli`** separately (this plugin invokes the external `shotgrid` executable and has zero npm runtime dependencies):

```sh
npm install -g shotgrid-cli
shotgrid --version
```

If `shotgrid` is not on your `PATH`, point the plugin to it via `SHOTGRID_CLI_BIN` or `.pi-shotgrid.json`. See the [CLI README](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/packages/cli/README.md) for authentication setup.

## Install

Requires **Node.js 22+**.

### From npmjs.org / Pi package gallery

```sh
pi install npm:pi-shotgrid
```

> **GitHub Packages mirror:** Also published as `@shawnden-coder/pi-shotgrid`. GitHub Packages' npm registry requires authentication (a classic PAT with `read:packages`) even for public packages:
>
> ```sh
> npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
> pi install npm:@shawnden-coder/pi-shotgrid
> ```

### From a local checkout

```sh
pi install ./packages/pi-shotgrid
```

Or load it for a single session without installing:

```sh
pi -e ./packages/pi-shotgrid/extensions/index.ts
```

## Structured `shotgrid` tool (for the LLM)

Registered via `pi.registerTool(...)` so the model calls ShotGrid with typed fields instead of fragile shell quoting:

```json
{
  "command": "find",
  "target": "Task",
  "args": ["-w", "sg_status_list=ip", "--fields", "content,task_assignees"],
  "format": "table"
}
```

| Parameter | Purpose |
| --- | --- |
| `command` (required) | CLI command such as `entities`, `explain`, `get`, `find`, `summarize`, `create`, `update`, `delete`, `revive`, `commands`, `inspect`, `auth status` |
| `target` | Optional target such as `Task`, `Task/123`, or `Task.sg_status_list` |
| `args` | Optional array of CLI flags |
| `input` | Structured JSON object written to a temporary UTF-8 file and passed via `-f` (avoids PowerShell/Bash escaping) |
| `dryRun` / `diff` | Appends `-n` / `--diff` for safe mutation previews |
| `format` | `auto` / `table` (Markdown tables, default), `graph` (adds Mermaid `flowchart LR` of entity links), or `json` (raw JSON) |

Parsed JSON is always preserved in `details.data` regardless of display format.

## Slash commands

### Built-in context commands (3)

| Command | Purpose |
| --- | --- |
| `/sg-ro [on\|off\|status]` | Switch between `SG:RO` (read-only, default) and `SG:RW` (write-approval) |
| `/sg-project <id\|clear>` | Set or clear the default project ID injected into scoped commands |
| `/sg-status` | Show active CLI executable, mode, and default project ID |

### Declarative CLI commands (13, configurable in `extensions/config.ts`)

| Group | Commands | Behavior |
| --- | --- | --- |
| Discovery & auth | `/sg-auth`, `/sg-commands`, `/sg-inspect <command>` | Check auth status and inspect offline command contracts |
| Schema & read | `/sg-entities`, `/sg-explain <Entity>[.<field>]`, `/sg-get <Entity/ID>`, `/sg-graph <Entity/ID>`, `/sg-find <Entity>`, `/sg-summarize <Entity>` | Auto-inject default `-p <projectId>` on scoped commands and `--limit 10` on `/sg-find`; `/sg-graph` forces Mermaid relation output |
| Safe writes | `/sg-create`, `/sg-update`, `/sg-delete`, `/sg-revive` | Blocked in `SG:RO`; in `SG:RW`, run live preview/diff first and prompt for `ctx.ui.confirm(...)` before executing with `-y` |

## Safety policy and boundaries

```mermaid
flowchart TD
  Call["tool / slash / bash invocation"]
  Opaque{"Opaque wrapper<br/>(eval, iex, node -e, ...)?"}
  Read{"Read-only command<br/>or preview flag?"}
  RO{"SG:RO active?"}
  UI{"Interactive UI<br/>available?"}
  Preview["Run dry-run / diff preview"]
  Confirm{"User confirms?"}
  Block["Block (fail-closed)"]
  Allow["Execute"]

  Call --> Opaque
  Opaque -->|Yes| Block
  Opaque -->|No| Read
  Read -->|Yes| Allow
  Read -->|No| RO
  RO -->|Yes| Block
  RO -->|No| UI
  UI -->|No| Block
  UI -->|Yes| Preview --> Confirm
  Confirm -->|Yes| Allow
  Confirm -->|No| Block
```

- **Fail-closed default**: starts in `SG:RO`. Any invalid `defaultReadOnly` or `SHOTGRID_GUARD_READ_ONLY` value falls back to `true`.
- **`bash` interception**: direct `bash` tool calls invoking `shotgrid` go through the same policy kernel and block opaque wrappers (`eval`, `iex`, `xargs`, `powershell -c`, `node -e`, etc.).
- **Non-interactive safety**: writes require `ctx.hasUI`; headless sessions cannot auto-approve mutations.
- **CLI env protection**: cannot disable read-only mode from a command flag when `SG:RO` is active.

## Configuration

Precedence (lowest to highest): built-in defaults → workspace `.pi-shotgrid.json` → `shotgridExtension(pi, overrides)` → environment variables.

### Environment variables

| Variable | Effect |
| --- | --- |
| `SHOTGRID_CLI_BIN` | Override CLI executable (default `shotgrid`) |
| `SHOTGRID_GUARD_READ_ONLY` | `1`/`true` enables `SG:RO`; `0`/`false` starts in `SG:RW`; invalid values fail closed to `true` |
| `SHOTGRID_DEFAULT_PROJECT` | Positive integer default project ID |

### `.pi-shotgrid.json` example

```json
{
  "cli": {
    "executable": "shotgrid",
    "defaultFindLimit": 10,
    "defaultFormat": "auto",
    "autoApplyProject": true
  },
  "policy": {
    "defaultReadOnly": true,
    "defaultProjectId": 91
  }
}
```

| Field | Default | Notes |
| --- | --- | --- |
| `cli.executable` | `"shotgrid"` | Binary name or path |
| `cli.prefixArgs` | `[]` | Extra args prepended before subcommands (e.g. `["packages/cli/dist/main.js"]` when `executable` is `"node"`) |
| `cli.discoveryTimeoutMs` | `5000` | Timeout for offline `commands` / `inspect` calls |
| `cli.commandTimeoutMs` | `30000` | Timeout for read/preview calls |
| `cli.inspectConcurrency` | `4` | Max concurrent `inspect <cmd> --json` calls |
| `cli.defaultFindLimit` | `10` | Injected on `find` when omitted (tighter than CLI's own default of `25`) |
| `cli.maxOutputChars` | `1200` | Fallback text clipping limit (tool output allows at least `4000`) |
| `cli.defaultFormat` | `"auto"` | `"auto"`, `"table"`, `"graph"`, or `"json"` |
| `cli.autoApplyProject` | `true` | Automatically appends `-p <projectId>` on scoped commands |
| `policy.defaultReadOnly` | `true` | Only explicit boolean `false` disables read-only mode |
| `policy.defaultProjectId` | unset | Initial project ID for the session |
| `policy.extraProtectedVerbs` | `[]` | Additional verbs treated as mutating |

## Bundled skill and prompt templates

- `skills/shotgrid-cli/SKILL.md` — identical copy of the repository root `skills/shotgrid-cli/SKILL.md` (enforced by `pnpm docs:check`)
- `prompts/sg-triage.md` (`/sg-triage`) — summarize and triage active project tasks
- `prompts/sg-review-change.md` (`/sg-review-change`) — inspect field schema and preview a safe diff before asking approval

## Development and verification

From the repository root:

```sh
pnpm --filter pi-shotgrid build
pnpm --filter pi-shotgrid typecheck
pnpm --filter pi-shotgrid test      # automatically builds shotgrid-cli first
pnpm formal:pi                      # TLA+ and Lean 4 policy kernel checks
```

[Monorepo overview](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.md) · [CLI README](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/packages/cli/README.md) · [Verification models](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/verification/README.md)
