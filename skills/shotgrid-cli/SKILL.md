---
name: shotgrid-cli
description: Discover commands and validate ShotGrid entity find requests offline with the shotgrid CLI. Use it to inspect the CLI's JSON contract, prepare query input, or diagnose validation errors. It does not query or modify a ShotGrid site or inspect live schema.
---

# ShotGrid CLI

## Select an entry point

- Use an installed `shotgrid` executable. Start with `shotgrid --help` or `shotgrid commands --json`.
- If working from a trusted source checkout with Node.js 22+ and the pinned pnpm version, run `pnpm install --frozen-lockfile` and `pnpm --filter shotgrid-cli build` from the repository root when setup is authorized. Replace `shotgrid` in each example with `node packages/cli/dist/main.js` from that root. Prefer the direct entry point for machine-readable output.
- If neither entry point is available, report the missing prerequisite. The published package is `@shawnden-coder/shotgrid-cli` on [GitHub Packages](https://github.com/ShawnDen-coder/shotgrid-js-sdk/tree/master/packages/cli#install-and-run). Ask the user to handle any required registry login locally. Do not ask for tokens, read site credentials, or run an unapproved installer.

## Discover the installed contract

```sh
shotgrid commands --json
shotgrid commands entity --json
shotgrid describe entity find --json
```

The first command lists resources. To find a command by name or description, use `commands --search find --json`. For paginated results, retain the filters and pass the returned `meta.nextOffset` as `--offset` until it is null. Read the descriptor's `data.inputSchema`, `data.outputSchema`, `data.constraints`, and `data.capabilities` before building the request. Do not infer live execution from `effect: "read"`.

## Validate a request

Use API names (for example, `Task` and `content`), not display labels:

```sh
shotgrid entity find Task --fields content,due_date --limit 5 --validate --json
```

For filters or nested groups, use UTF-8 JSON. Save this example as `query.json` in the intended working directory:

```json
{
  "entity": "Task",
  "fields": ["content"],
  "filters": [["project", "is", {"type": "Project", "id": 91}]],
  "limit": 5
}
```

```sh
shotgrid entity find --input query.json --validate --json
```

Use `--input -` for JSON on stdin and close stdin when done. Do not combine `--input` with the positional entity or inline query options. The CLI does not prompt. Input defaults to a 30-second timeout; `--timeout-ms` changes this local input deadline.

## Handle the result

- Exit 0: read the single JSON document from stdout. For validation, `data.input` is the normalized request and `data.unchecked` lists what was not verified. Keep site schema, permissions and record existence explicitly unverified. No records were read and no write was attempted.
- Nonzero: read the JSON error from stderr, not stdout. Exit 2 indicates a command or input error; use `error.path`, when present, and inspect the command contract before correcting the request. Exit 6 indicates an input deadline; verify the input producer closes stdin or use a file. Exit 1 indicates an internal error. Do not blindly retry.
- If the user needs live records, writes or schema inspection, explain that the current CLI only discovers commands and checks local request shape. Do not claim success based on a valid request or switch to a different live integration without authorization.
