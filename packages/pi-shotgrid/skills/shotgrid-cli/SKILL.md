---
name: shotgrid-cli
description: Inspect ShotGrid schemas, query and summarize entity records, preview field-level diffs, and safely execute authorized CRUD operations with the shotgrid CLI.
---

# ShotGrid CLI

## 1. Select an entry point

- Use an installed `shotgrid` executable (`shotgrid --version --json` or `shotgrid commands --json`).
- From a trusted checkout of this repository with Node.js 22+ and pnpm, run `pnpm install --frozen-lockfile && pnpm --filter shotgrid-cli build` when setup is authorized, then invoke `node packages/cli/dist/main.js`.
- Always pass `--json` when calling as an agent. Never pass credentials on the command line or ask the user to paste raw secrets into chat.

## 2. Discover contracts and site schema before querying or writing

```sh
shotgrid commands --json
shotgrid inspect find --json
shotgrid inspect update --json
shotgrid auth status --json
shotgrid entities -p 91 --json
shotgrid explain Task -p 91 --json
shotgrid explain Task.task_assignees -p 91 --json
```

- Always use ShotGrid **API names** (`Task`, `sg_status_list`, `task_assignees`), never display labels.
- Check `explain <Entity>.<field> --json` for `type`, `constraints.validTypes`, `constraints.validValues`, and `operations` (`set`, `add`, `remove`, `clear`) before constructing mutations.
- If a user names a project, person, or step by display name, query it first with `find`; if multiple records match or results may be truncated (`meta.hasMore === null`), ask the user to disambiguate rather than picking one arbitrarily.

## 3. Read and aggregate bounded data

```sh
shotgrid get Task/123 --fields content,sg_status_list,task_assignees --json
shotgrid find Task -p 91 -w step=Step/12 -w "sg_status_list in rdy,ip" --fields content,due_date --limit 25 --json
shotgrid summarize Task -p 91 --by sg_status_list --agg id:count --json
```

- For complex nested `all` / `any` filter groups, pass a UTF-8 JSON file via `-f query.json` or stdin via `-f -` (never combine `-f` with inline entity flags).
- Check `meta.hasMore`: only claim an exhaustive count when `hasMore === false` (or via `summarize`). When `hasMore === null`, report that at least `meta.count` records matched on the current page.

## 4. Preview diffs and execute single-dispatch writes safely

1. **Preview first**: For `update` or `revive`, run `-n --diff --json` to inspect `observed` vs `proposed` values without modifying ShotGrid. For `create` or `delete`, run `-n --json`.
2. **Obtain explicit user approval** for the target site, `Type/ID`, and field changes before passing `-y` (`--yes`). Never add `-y` automatically just to bypass a `CONFIRMATION_REQUIRED` (exit `4`) error.
3. **Preserve multi-entity collections**: Use `--add` / `--remove` (or `multiEntityUpdateModes: { "<field>": "add" | "remove" }` in `-f` JSON) when adding or removing assignees/links. Only use `set` when intentionally replacing the entire list.

```sh
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff --json
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -y --json
```

## 5. Handle exit codes and uncertain write outcomes

- `0`: Succeeded — read `data` from `stdout`.
- `2`: Input/command/schema error (`INVALID_INPUT`, `UNKNOWN_COMMAND`, `INVALID_FIELD_VALUE`) — inspect `error.path`, `error.hint`, and `error.recovery.command` on `stderr`.
- `3`: Authentication/configuration error — run `shotgrid auth status --json` or ask the user to run `shotgrid auth login` in their terminal.
- `4`: Policy gate (`READ_ONLY`, `CONFIRMATION_REQUIRED`, `FORBIDDEN`) — stop and report to the user.
- `5`: `NOT_FOUND` — target record does not exist or is invisible (or retired; check `--retired` if appropriate).
- `6`: Network/deadline failure on a read (or a write confirmed `not_attempted`).
- `7` (`WRITE_OUTCOME_UNKNOWN`) or `130` with `meta.outcome === "unknown"`: **NEVER replay the write command automatically.** Run the read-only `error.recovery.command` (e.g. `shotgrid get Task/123 --fields ... --json`) to verify current server state and report honestly to the user.
