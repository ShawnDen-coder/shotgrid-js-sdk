[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

A `kubectl`-style CLI for **Autodesk Flow Production Tracking (ShotGrid)**, designed for both human terminal workflows and AI agents. Discover commands offline, inspect live site schemas, run bounded queries and summaries, preview field-level diffs, and execute safe single-dispatch writes.

- **Canonical `Type/ID` syntax** everywhere (`Task/123`, `HumanUser/456`)
- **Schema-driven coercion** (`--set code=010` stays text when `code` is text; `--set sg_cut_in=1001` becomes an integer)
- **Strict human/agent separation**: tables/cards by default; single UTF-8 JSON envelope with `--json`
- **No silent write replays**: uncertain network failures exit with code `7` and a read-only recovery command

## Install

Requires **Node.js 22+**. Install directly from **npmjs.org** (no login required):

```sh
npm install -g shotgrid-cli
shotgrid --version
shotgrid --help
```

> **GitHub Packages mirror:** Also published as `@shawnden-coder/shotgrid-cli`. GitHub Packages' npm registry requires authentication (a classic PAT with `read:packages`) even for public packages:
>
> ```sh
> npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
> npm install -g @shawnden-coder/shotgrid-cli
> ```

## Five rules to learn in one minute

| Rule | Pattern | Example |
| --- | --- | --- |
| Verb first | `shotgrid <verb> <target> [flags]` | `shotgrid get Task/123` |
| Unified references | `Type/ID` for targets, links, and `-o name` | `Task/123`, `HumanUser/456` |
| Schema-driven `=` | Plain `=` converts values using site schema | `--set code=010 --set sg_cut_in=1001` |
| Four mutation flags | `--set`, `--add`, `--remove`, `--clear` | `--add task_assignees=HumanUser/456` |
| Dual output surface | Human text by default; `-f` and `--json` for agents | `shotgrid inspect update --json` |

## Common workflows

```sh
# 1. Discover CLI contracts offline (no ShotGrid credentials needed)
shotgrid commands --json
shotgrid inspect update --json

# 2. Inspect live entity types and field constraints
shotgrid entities -p 91 --custom
shotgrid explain Task -p 91
shotgrid explain Task.task_assignees -p 91

# 3. Read one record, filter a list, or aggregate on the server
shotgrid get Task/123
shotgrid find Task -p 91 -w step=Step/12 -w "sg_status_list in rdy,ip" --fields content,due_date
shotgrid summarize Task -p 91 --by sg_status_list --agg id:count --agg duration:sum

# 4. Preview changes online before writing, then apply explicitly
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -y

# 5. Create, retire (soft-delete), and revive records
shotgrid create Shot --set project=Project/91 --set code=010 --set sg_cut_in=1001 -q -y
shotgrid delete Task/199 -y
shotgrid revive Task/199 -y
```

## Command reference

| Group | Command | Effect | Key options |
| --- | --- | --- | --- |
| Offline discovery | `commands [resource]` | read | `--search`, `--effect`, `--limit` (1–100), `--offset` |
| Offline discovery | `inspect <path...>` | read | Exports JSON Schema, capabilities, errors, and examples |
| Auth | `auth login` | local write | Interactive Windows sign-in (DPAPI-protected profile) |
| Auth | `auth list` / `auth use <name>` | read / local write | Offline profile listing and selection |
| Auth | `auth status` | read (local write on renew) | Renews expired access token; cached token reports `verified: false` |
| Auth | `auth logout` | local write | Removes current local profile; does not revoke server tokens |
| Schema | `entities` | read | `-p`, `--search`, `--custom`, `--limit` (1–200, default 50), `--offset` |
| Schema | `explain <Entity>[.<field>]` | read | `-p`, `--search`, `--type`, `--editable`, `--required`, `--limit`, `--offset` |
| Read & aggregate | `get <Entity/ID>` | read | `--fields`, `--retired`, `-f/--input`, `--validate` |
| Read & aggregate | `find <Entity>` | read | `-p`, `-w/--where`, `--fields`, `--sort`, `--retired`, `--limit` (1–500, default 25), `--page`, `-f/--input`, `--validate` |
| Read & aggregate | `summarize <Entity>` | read | `-p`, `-w/--where`, `--agg <field:type>`, `--by <field[:type[:asc\|desc]]>`, `-f/--input`, `--validate` |
| Write | `create <Entity>` | write | `--set`, `--clear`, `--return-fields`, `-f/--input`, `--validate`, `-n/--dry-run`, `-y/--yes` |
| Write | `update <Entity/ID>` | write | `--set`, `--add`, `--remove`, `--clear`, `-f/--input`, `--validate`, `-n/--dry-run`, `--diff`, `-y/--yes` |
| Write | `delete <Entity/ID>` | destructive | Retires record (idempotent if already retired); `-f/--input`, `--validate`, `-n`, `-y` |
| Write | `revive <Entity/ID>` | write | Restores retired record; `-f/--input`, `--validate`, `-n`, `--diff`, `-y` |

**Compatibility aliases** (still accepted, prefer the canonical forms above):

- `shotgrid entity <verb> ...` → `shotgrid <verb> ...`
- `shotgrid describe ...` → `shotgrid inspect ...`
- `shotgrid help [subcommand...]` → `shotgrid [subcommand...] --help`

**Inline filter syntax (`-w / --where`)**: combine multiple `-w` flags with `AND`. Supported symbol operators are `=`, `!=`, `~`, `!~`, `^=`, `$=`, `>`, `<`. Supported keyword operators include `is`, `is_not`, `in`, `not_in`, `between`, `not_between`, `in_last`, `not_in_last`, `in_next`, `not_in_next`, `in_calendar_day/week/month/year`, `type_is/type_is_not`, and `name_*`.

## Structured JSON input (`-f / --input`)

For nested `all`/`any` filter groups or agent payloads, pass a UTF-8 JSON file via `-f query.json` or stdin via `-f -`:

```json
{
  "entity": "Task",
  "fields": ["content", "task_assignees"],
  "filters": {
    "filter_operator": "all",
    "filters": [
      ["project", "is", {"type": "Project", "id": 91}],
      ["sg_status_list", "in", ["ip", "wtg"]]
    ]
  },
  "limit": 25
}
```

```sh
shotgrid find -f query.json --validate --json
```

**Input rules and limits:**

- Never mix `-f / --input` with inline business positionals or flags (`--fields`, `--limit`, `--set`, etc.). Global controls (`--json`, `--read-only`, `--timeout-ms`, `-n`, `--diff`, `-y`) are still allowed.
- Strict UTF-8 JSON only: max **1 MiB**, max nesting depth **32**, max **10,000 values** (including containers).
- Duplicate keys (including Unicode-escaped equivalents), comments, unknown properties, and conflicting operations on the same field are rejected before any network call.
- On `update`, multi-entity fields in JSON require an explicit `multiEntityUpdateModes` entry (`"set"`, `"add"`, or `"remove"`).

## Safety modes and write guarantees

| Flag combination | Network access | Allowed effects | Result |
| --- | --- | --- | --- |
| `--validate` | None | All | Validates local request shape only; lists unchecked site checks |
| `-n / --dry-run` | None | Write / destructive | Prints intended field operations without contacting ShotGrid |
| `-n --diff` | Read only | `update` / `revive` | Fetches current visible values and shows observed vs proposed changes |
| Execute (no `-y`) | Auth + target | Read; writes prompt only on interactive TTY | Non-interactive writes exit `4` (`CONFIRMATION_REQUIRED`) |
| Execute with `-y` | Auth + target | All (unless read-only) | Executes once; blocked when `--read-only` or `SHOTGRID_READ_ONLY` is active |

- `--validate` and `--dry-run` are mutually exclusive.
- `--diff` requires `--dry-run` and is supported on `update` and `revive`.
- Remote writes are **never** replayed automatically. If a connection drops after dispatch, the CLI exits with code `7` (`WRITE_OUTCOME_UNKNOWN`) and includes a read-only verification command in `error.recovery.command`.

## Output formats and exit codes

Global flags: `-o / --output <table|card|tsv|name|json>`, `--json`, `--no-headers`, `-q / --quiet`, `--verbose`, `--color <auto|always|never>` (honors `NO_COLOR` and `TERM=dumb`), `--no-input`, `--read-only`, `--timeout-ms <ms>`.

With `--json` (or `-o json`):
- Success writes **one** JSON document `{ ok: true, data, meta }` to **stdout** and exits `0`.
- Failure leaves stdout empty, writes **one** JSON document `{ ok: false, error, meta }` to **stderr**, and exits nonzero.

| Exit | Representative error codes | Meaning / next step |
| --- | --- | --- |
| `0` | — | Succeeded (including empty `find` results). Check `meta.hasMore` before claiming a total count |
| `1` | `INTERNAL_ERROR` | Unexpected failure; stop and report sanitized diagnostics |
| `2` | `INVALID_INPUT`, `UNKNOWN_COMMAND`, `INVALID_FIELD_VALUE`, `INTERACTION_REQUIRED` | Fix input, inspect command schema (`inspect <cmd> --json`), or run in an interactive terminal |
| `3` | `AUTH_REQUIRED`, `CONFIG_INVALID`, `AUTH_STORAGE_UNAVAILABLE` | Check `auth status --json`, environment variables, or re-run `auth login` |
| `4` | `READ_ONLY`, `CONFIRMATION_REQUIRED`, `FORBIDDEN` | Policy or permission gate; stop and obtain approval rather than retrying with `-y` |
| `5` | `NOT_FOUND` | Record does not exist, is retired (try `--retired`), or is not visible |
| `6` | `REQUEST_FAILED`, `DEADLINE_EXCEEDED` | Network error or timeout on a read (or a write confirmed `not_attempted`) |
| `7` | `WRITE_OUTCOME_UNKNOWN` | **Do not replay the write.** Run the read-only `error.recovery.command` to verify server state |
| `130` | `OPERATION_CANCELLED` | Interrupted (`SIGINT`); still verify server state if `meta.outcome === "unknown"` |

## Authentication and environment variables

### Local profiles (Windows)

```sh
shotgrid auth login
shotgrid auth list
shotgrid auth use studio
shotgrid auth status
shotgrid auth logout
```

`auth login` prompts for a profile name, HTTPS site root, and auth method (username/password with optional 2FA, script name/key, or session token) without echoing secrets. Tokens are protected with Windows user-scoped DPAPI; raw passwords, 2FA codes, and script keys are never stored. Local sessions expire **seven days** after sign-in and renewal does not extend that limit. Use environment credentials on macOS and Linux.

`auth status` renews an expired access token when needed, but does **not** remotely verify an already-valid cached token (`verified: false` in JSON).

### Environment variables (CI / macOS / Linux)

Set `SHOTGRID_BASE_URL` and **exactly one** credential group:

- `SHOTGRID_SCRIPT_NAME` + `SHOTGRID_SCRIPT_KEY`
- `SHOTGRID_USERNAME` + `SHOTGRID_PASSWORD` (optional `SHOTGRID_AUTH_TOKEN`)
- `SHOTGRID_SESSION_TOKEN`

Additional controls:

| Variable | Purpose |
| --- | --- |
| `SHOTGRID_READ_ONLY` | Truthy value (`1`, `true`, `yes`, `on`) blocks all remote writes |
| `SHOTGRID_TIMEOUT_MS` | Default input/operation deadline in milliseconds (default `30000`) |

Environment credentials take precedence over local profiles and never mix with them. The CLI does not auto-load `.env` files.

## Run from source

From the repository root (Node.js 22+ and pinned pnpm):

```sh
pnpm install --frozen-lockfile
pnpm --filter shotgrid-cli build
pnpm --silent cli commands --json
pnpm --silent cli find Task --validate --json
pnpm test:cli
```

Using a coding agent? [Install the `shotgrid-cli` skill](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.md) separately from the CLI binary.

[Monorepo overview](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.md) · [CLI design brief](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.md)
