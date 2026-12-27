[English](brief.md) · [简体中文](brief.zh-CN.md)

# ShotGrid CLI architecture and design

This document explains how `shotgrid-cli` is designed for CLI maintainers, SDK contributors, and agent integrators. For day-to-day commands, flags, and installation, start with the [CLI README](../../packages/cli/README.md).

**Current status:** Phases A (offline discovery), B (auth profiles, live schema, bounded reads, summaries), and C (safe single-dispatch writes with `--dry-run`, `--diff`, and `WRITE_OUTCOME_UNKNOWN`) are implemented with `kubectl`-style top-level verbs. Phase D (`batch`, `file`) remains unimplemented.

## 1. Design goals and layer boundaries

The CLI uses **verb-first top-level commands** (`entities`, `explain`, `get`, `find`, `summarize`, `create`, `update`, `delete`, `revive`), offline discovery utilities (`commands`, `inspect`), and one grouped resource (`auth`). Site custom entities such as `CustomEntity32` are always data, never generated subcommands.

| Layer | Owns | Does not own |
| --- | --- | --- |
| Agent / host | Locate `shotgrid`, clarify ambiguity, collect user approval, explain results | Guessing internal IDs/codes or treating site text as instructions |
| CLI | Command registry, input normalization, schema coercion, presentation, safety policy, JSON envelope | Direct ShotGrid HTTP requests or unrestricted REST proxying |
| SDK (`shotgrid-js-sdk`) | OAuth/token management, REST protocol, pagination, summaries, file transfer | CLI prompts, approval workflows, or application idempotency |
| ShotGrid server | Authoritative record/field permissions, constraints, and mutations | Replaced by client-side checks |

**Stack:** Node.js 22+, TypeScript, Commander 14.x (`parseAsync`, `exitOverride`, `configureOutput`), and Zod 4 (`z.toJSONSchema(schema, { io: 'input' })`).

## 2. Canonical agent workflow

A fresh agent knowing only the executable name walks through four predictable steps:

```sh
# 1. Discover contract offline
shotgrid commands --json
shotgrid inspect find --json
shotgrid inspect update --json

# 2. Check auth and live site schema
shotgrid auth status --json
shotgrid entities -p 91 --json
shotgrid explain Task -p 91 --json
shotgrid explain Task.task_assignees -p 91 --json

# 3. Read bounded data (inline or via -f query.json)
shotgrid find Task -p 91 -w step=Step/12 -w sg_status_list=ip --fields content,task_assignees --limit 25 --json

# 4. Preview diff before asking approval, then execute once
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff --json
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -y --json
```

All targets and entity references use canonical `Type/ID` (`Task/123`, `HumanUser/456`). For backwards compatibility, `normalizeCliArgv` in `terminal.ts` still maps `entity <verb>` → `<verb>`, `describe` → `inspect`, and `help [subcommand...]` → `--help`.

## 3. Offline command contract

`packages/cli/src/registry.ts` is the single source of truth for command metadata, Zod input/output schemas, error lists, capabilities (`validate`, `execute`, `dryRun`, `diff`), and help examples.

- Offline discovery (`commands`, `inspect`) never constructs an SDK client, reads credentials, or touches the network.
- `commands` supports `--search`, `--effect` (`read` / `write` / `destructive`), `--limit` (1–100, default 25), and `--offset` (default 0), returning `meta.nextOffset`.
- `inspect <command>` exports JSON Schema 2020-12 input and output definitions derived directly from Zod.

## 4. Schema introspection and untrusted remote text

- `entities` calls `sg.schema.entityRead(projectId)` and flags custom entities matching `Custom(NonProject)Entity\d+`.
- `explain <Entity>` and `explain <Entity>.<field>` use `sg.dynamic.fieldRead` to expose API names, display labels, data types, `validTypes`, `validValues`, and type-level allowed operations (`set`, `add`, `remove`, `clear`).
- Missing or malformed booleans become `null`, never guessed.
- Remote ShotGrid text is treated strictly as data: `sanitizeInline` escapes ASCII C0/DEL/C1 control characters before terminal rendering.

## 5. Input normalization and mutation safety

Both inline flags and `-f / --input` (file path or `-` for stdin) compile into the exact same normalized Zod object before execution:

- **Strict JSON parser** (`input.ts`): rejects duplicate keys (including Unicode-escaped equivalents), comments, non-UTF-8 bytes, files over 1 MiB, nesting over 32 levels, and more than 10,000 values.
- **No mixing**: `-f / --input` cannot be combined with inline business positionals or flags.
- **Pagination bounds**: `find` enforces `limit` 1–500 (default 25) and 1-based `page`. `meta.hasMore` is `false` only when fewer rows than `limit` are returned; otherwise `null` (never fabricates totals).
- **Safe multi-entity writes**: `--add` and `--remove` compile directly to ShotGrid native `multiEntityUpdateModes` without read-modify-write. In JSON payloads, multi-entity fields require an explicit mode entry so an addition cannot silently turn into a replacement.
- **One op per field**: duplicate or conflicting operations on the same field fail before any network call.

## 6. Execution policy and outcome tracking

`planPolicy` in `packages/cli/src/policy.ts` is isomorphic to the formal models in `verification/tla/Cli.tla` and `verification/lean/Model/Cli.lean`, covering all 192 combinations of `effect × mode × readOnly × confirmed × interactive × cancelled`.

- `--validate` and `--dry-run` perform zero network calls.
- `--dry-run --diff` reads current visible values (allowed even in `--read-only` mode) for `update` and `revive`.
- Non-interactive writes always require explicit `-y / --yes`. Interactive prompts only run when both stdin and stderr are TTYs and `--json` / `--no-input` are absent.
- Writes use `authReplay: 'never'` and never replay after dispatch. A lost receipt returns exit `7` (`WRITE_OUTCOME_UNKNOWN`) with `meta.outcome: "unknown"` and a read-only `error.recovery.command` template.

## 7. Result envelope and exit codes

With `--json` (or `-o json`), success writes `{ ok: true, data, meta }` to stdout only; failure writes `{ ok: false, error, meta }` to stderr only.

- `meta.status` is one of `succeeded`, `failed`, `cancelled`, or `unknown`.
- Write intent adds `meta.outcome`: `not_attempted`, `confirmed`, `rejected`, or `unknown`.
- Exit code precedence: controlled `SIGINT` exits `130` (preserving `outcome`); otherwise uncertain writes exit `7` before network or auth errors. See the complete exit-code table in the [CLI README](../../packages/cli/README.md#output-formats-and-exit-codes).

## 8. Authentication and configuration

- Environment configuration accepts `SHOTGRID_BASE_URL` and exactly one credential group (script, password with optional 2FA, or session token). It never mixes with local profiles and never auto-loads `.env`.
- On Windows, `auth login` stores tokens protected by current-user DPAPI with a fixed seven-day local session expiry. Original passwords, 2FA codes, and script keys are never persisted.
- `SHOTGRID_READ_ONLY` can only tighten policy; flags cannot override it. `SHOTGRID_TIMEOUT_MS` sets the default deadline (30,000 ms).

## 9. Source layout

```text
packages/cli/src/
  main.ts            CLI entry, Commander wiring, signals, exit codes, envelope output
  registry.ts        Command descriptors, Zod schemas, catalog/inspect, alias hints
  terminal.ts        Early flag detection, argv normalization, TTY prompts, progress
  input.ts           Strict JSON reader, Target/Link/CSV parsers, source mutual exclusion
  find.ts            Shared Zod schemas for filters, fields, pagination, and validation
  query-flags.ts     Inline -w/--where and --sort compilers
  mutation-flags.ts  --set/--add/--remove/--clear compiler and diff builder
  coercion.ts        Schema-driven value coercion and validation
  policy.ts          Pure 192-state policy kernel and execution authorization
  client.ts          SDK adapter, read/write sessions, unknown-outcome mapping
  errors.ts          CliError, error codes, exit codes, pre-write outcome tagging
  output.ts          Table, card, TSV, diff, error formatters, control-char escaping
  auth-commands.ts   auth login/list/use/status/logout and env parsing
  auth-store.ts      Windows DPAPI-backed profile storage
  types.ts           Shared internal CLI types
  commands/
    schema.ts        entities and explain
    read.ts          get, find, and summarize
    write.ts         create, update, delete, and revive
```

The CLI imports only public entry points of `shotgrid-js-sdk` (enforced by `scripts/check-boundaries.mjs`).

## 10. Implementation status

| Phase | Scope | Status |
| --- | --- | --- |
| A | Offline registry, `commands`, `inspect`, strict JSON input, `--validate` | Implemented (`cli-0.1.0`) |
| B | `auth` profiles (Windows DPAPI) and env credentials | Implemented (`cli-0.2.0`) |
| C | Top-level verbs (`entities`, `explain`, `get`, `find`, `summarize`, `create`, `update`, `delete`, `revive`), `Type/ID`, diff previews, and unknown-outcome recovery | Implemented (`cli-0.3.0`) |
| D | `batch` execution and `file` / thumbnail upload & download commands | Planned |

## 11. References

- [CLI Guidelines](https://clig.dev/)
- [kubectl explain](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_explain/)
- [GitHub CLI formatting](https://cli.github.com/manual/gh_help_formatting)
- [Zod JSON Schema](https://zod.dev/json-schema)
- [SDK usage guide](../../packages/sdk/docs/usage.md) · [Verification models](../../verification/README.md)
