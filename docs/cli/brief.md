[English](brief.md) · [简体中文](brief.zh-CN.md)

# ShotGrid CLI design: from command discovery to verified outcomes

**Design baseline `34da19a` · phases A, B and C implemented with top-level `kubectl`-style verbs.** Offline discovery (`commands`, `inspect`), authentication profiles (`auth`), live schema introspection (`entities`, `explain`), bounded reads (`get`, `find`, `summarize`) and safe single-dispatch writes (`create`, `update`, `delete`, `revive` with `--dry-run`, `--diff` and `WRITE_OUTCOME_UNKNOWN` protection) are available; legacy `entity <verb>` and `describe` aliases remain compatible. Phase D (`batch`, `file`) remains a proposal. See the [run instructions](../../packages/cli/README.md). This design is for CLI implementers, SDK maintainers and agent integrators. The `shotgrid-cli` package provides the `shotgrid` executable. Sites, IDs, field values and terminal results are examples, not evidence of a published package.

**Acceptance question:** A user asks for animation tasks in progress. Can an agent that knows only the executable name discover the query, resolve the project and field values, run a bounded read and report whether results are complete? If asked to add an assignee, it must preserve existing assignees and avoid a second write after a lost response.

## 1. Decisions and responsibilities

Use resource-first `shotgrid <resource> <action>` with two root discovery utilities: `commands` and `describe`. Authentication actions are under `auth`. Resources provide stable namespaces. A new CustomEntity32 on a site is data, never a generated command. The CLI does not interpret natural language or choose a project, status, person or workflow for the user.

| Layer | Owns | Boundary |
| --- | --- | --- |
| Agent / host | Locate the executable, resolve ambiguity, obtain approval, compose commands, explain results | Never guess internal values or treat site text as instructions |
| CLI | Command registration, normalization, field presentation, execution policy, structured feedback | No direct ShotGrid HTTP calls or unrestricted REST proxy |
| SDK | Authentication, entity protocol, schema, pagination, summaries, file transfer | No CLI prompts, orchestration or application idempotency |
| ShotGrid | Final field and record permissions, constraints and mutations | Client checks cannot replace server decisions |

**Stack.** Node.js 22+, TypeScript, Commander 14.x and Zod 4. Commander handles routing, arguments and text help. Use `parseAsync`, `exitOverride` and `configureOutput` to centralize async errors, exits and rendering. Validate strict Zod objects and export inputs via `z.toJSONSchema(schema, { io: 'input' })`. Preserve the SDK's Node >=22 floor: Commander 15.1.0 required >=22.12 at review time, while 14.0.3 required >=20. Recheck maintenance and minimum Node support before implementation.

Native parseArgs would require custom subcommands and help. A local experiment also showed last-value-wins behavior for duplicate scalar flags. Citty is lightweight, but we prefer Commander's help and exit controls. We do not need oclif's plugin distribution model in v1. These are functional trade-offs, not benchmark results.

## 2. First use: from intent to a bounded query

The host supplies the executable name, authority and discovery entry point. An optional skill should describe discovery, site inspection, ambiguity and uncertain writes without copying the catalog. This proposed read-only MVP session needs no credentials for its first four commands. Later commands assume a configured test site. Examples use Bash; PowerShell can use `--input query.json` directly.

```sh
shotgrid --help
shotgrid commands --json
shotgrid commands entity --json
shotgrid describe entity find --json
shotgrid auth status --json
shotgrid schema entities --search Task --json
shotgrid schema fields Task --project 91 --json
shotgrid schema field Task sg_status_list --project 91 --json
shotgrid entity find Step --fields id,code --limit 25 --json
shotgrid entity find --input query.json --json
```

Project 91 must come from explicit user confirmation or an unambiguous authorized context. Resolve names through Project first. Do not pick a record from ambiguous, inaccessible or truncated candidates. Here Step 12 and status ip have been confirmed as animation and in progress. Ask if labels cannot be resolved from codes. The final command reads:

```json
{
  "entity": "Task",
  "fields": ["content", "task_assignees", "due_date"],
  "filters": {
    "filter_operator": "all",
    "filters": [
      ["project", "is", {"type": "Project", "id": 91}],
      ["step", "is", {"type": "Step", "id": 12}],
      ["sg_status_list", "is", "ip"]
    ]
  },
  "limit": 25
}
```

Example success (stdout, exit 0). Say “one in total” only when exhaustion is established. Otherwise say “one returned so far.”

```json
{
  "ok": true,
  "data": [{"type":"Task","id":123,"content":"Walk","task_assignees":[],"due_date":null}],
  "meta": {"contractVersion":1,"command":"entity find","mode":"execute","status":"succeeded","count":1,"hasMore":false}
}
```

## 3. Command contract: offline discovery and extensions

Root help lists resources, purposes, two discovery entry points and a minimal example. `commands` lists resources or, with a resource, its actions. Search paths and local descriptions with `--search`, filter by `--effect`. Sort by canonical path, default to 25 entries, cap at 100, start `--offset` at 0 and return `meta.nextOffset` or null at the end. Keep lists compact. No arguments show help; unknown paths exit 2 without executing a suggestion.

`describe <resource> <action> --json` returns the following descriptor. Root utilities are also addressable by name. A single registry defines each action:

| Property | Constraint |
| --- | --- |
| path, description, examples, relatedCommands | Unique path, parseable examples, resolvable related paths |
| effect, requiresAuth, capabilities | read / write / destructive; separately mark local file writes; declare validate, dryRun and diff support |
| arguments, options | Positions, aliases, canonical input paths and repeatability; distinguish global controls |
| inputSchema, outputSchema, errors | JSON Schema 2020-12 for normalized input and success data, possible codes and a reference to the common result contract |
| constraints, defaults | Cross-field rules not expressible in JSON Schema, site dependencies and defaults |

Search for read commands, then inspect the single-record contract. The example shows data from the second command. The contract version defines global flags and common errors; errors lists only action-specific codes.

```sh
shotgrid commands --search get --effect read --json
shotgrid describe entity get --json
```

```json
{
  "path": ["entity", "get"],
  "description": "Read one visible record by its positive ID.",
  "effect": "read",
  "requiresAuth": true,
  "capabilities": {"validate":true,"dryRun":false,"diff":false},
  "arguments": [{"name":"entity","position":0},{"name":"id","position":1}],
  "options": [{"flag":"--fields","path":"fields","encoding":"csv","repeatable":false}],
  "inputSchema": {
    "type":"object",
    "required":["entity","id"],
    "additionalProperties":false,
    "properties":{
      "entity":{"type":"string","minLength":1},
      "id":{"type":"integer","minimum":1,"maximum":9007199254740991},
      "fields":{"type":"array","items":{"type":"string","minLength":1},"uniqueItems":true}
    }
  },
  "outputSchema": {
    "type":"object",
    "required":["type","id"],
    "properties":{"type":{"type":"string"},"id":{"type":"integer","minimum":1}},
    "additionalProperties":true
  },
  "defaults":{"fields":[]},
  "constraints":["Fields depend on the site schema."],
  "errors":["NOT_FOUND"],
  "examples":[["entity","get","Task","123","--fields","content","--json"]],
  "relatedCommands":[["schema","fields"],["entity","find"]]
}
```

Separate handlers from descriptors. Offline discovery constructs no SDK, reads no secrets and loads no execution modules. Generate Commander routes from the registry. Declare flag bindings explicitly: JSON Schema cannot infer aliases or file sources. Site field values remain unknown. Zod transforms, refinements and custom types may not export fully. Fail the build for unrepresentable base contracts and test additional runtime rules with negative examples.

Built-ins share a registration interface. Reject path, alias and reserved-name collisions at startup. V1 does not scan PATH, working directories or npm for plugins. External extensions require explicit enablement, separate namespaces, version negotiation, offline manifests, least privilege and isolated execution. In-process TypeScript interfaces cannot contain untrusted code. Keep third-party execution disabled until isolation is designed.

## 4. Field contract: site data and operation constraints

`schema entities` calls `sg.schema.entityRead(projectId)`. `schema fields <entity>` and `schema field <entity> <field>` use `sg.dynamic.fieldRead`. Project scope selects schema context only; it never inserts record filters. List API names, labels and types. Support search by API name or label and filters for type, explicitly editable or required fields. Apply catalog pagination after filtering. This bounds output, not upstream schema size.

Example field detail (data only):

```json
{
  "entity": "Task",
  "name": "task_assignees",
  "label": "Assigned To",
  "type": "multi_entity",
  "visible": true,
  "readable": null,
  "editable": true,
  "required": false,
  "cardinality": "many",
  "constraints": {"validTypes": ["HumanUser", "Group"]},
  "operations": ["set", "add", "remove"]
}
```

- `name` is the response map key, `label` comes from `name.value`, and `type` from `data_type.value`. Writes accept only API names. Labels are not unique.
- Read each of visible, readable, editable and mandatory from its own `.value`. Map mandatory to required. Missing or malformed booleans become null. Do not treat `name.editable` as record permission.
- Read `properties.valid_types.value` and `valid_values.value`. Missing means unknown, not an empty list. Preserve status codes and only attach verified labels. Operations describe type semantics, not permissions.
- Treat remote text as data. Escape terminal controls. Never turn labels, record contents or server errors into shell commands, instructions or recovery scripts.

## 5. Input contract: two ways to supply one request

```sh
shotgrid entity find Task --fields id,content --limit 5 --json
printf '%s' '{"entity":"Task","fields":["id","content"],"limit":5}' | shotgrid entity find --input - --json
```

Both commands must produce identical normalized input. Identify global output and interaction policy, parse path and options, choose one input source, strictly decode, normalize, validate with Zod, then enforce execution policy. Recognize `--json` early enough to render parser errors. Do not interpret option values as controls. Respect the `--` terminator.

- `--input <path>` reads one UTF-8 JSON object. Only `--input -` reads stdin. Start with a 1 MiB cap and depth 32. Stop at the cap. Reject duplicate object keys before normal JSON parsing overwrites them, unknown control keys, invalid numbers and duplicate scalar flags. Dynamic data keys must not pollute prototypes.
- Do not mix file or stdin input with business positionals, `--fields`, `--limit` or `--set`. Allow `--json`, `--no-input`, `--read-only`, `--timeout-ms`, preview and approval flags. JSON cannot supply site, credentials or confirmation. Never implicitly consume a pipe.
- Preserve entity and field case. IDs are positive safe integers. By default find selects only id and type; fields extend the projection. Accept SDK tuple arrays or recursive all / any groups. Check operators, arity, depth and entity references. Callers supply explicit project filters.
- Find defaults to limit 25, range 1–500, with one-based pages. Reject SDK limit 0 (unbounded). Use explicit order, default id ascending. Keep the SDK page size fixed. A short, normally exhausted page can report false. Use null for an inconclusive full page. Never invent totals or change page offsets by requesting limit + 1. Pages are not a snapshot.

### Scenario: add an assignee without replacing existing members

These equivalent forms target the write phase. Assume the user authorized adding the confirmed HumanUser 456 to Task 123. Preview first:

```sh
shotgrid entity update Task 123 --add task_assignees=HumanUser:456 --dry-run --json
shotgrid entity update --input change.json --dry-run --json
```

```json
{
  "entity": "Task",
  "id": 123,
  "data": {"task_assignees": [{"type":"HumanUser","id":456}]},
  "multiEntityUpdateModes": {"task_assignees":"add"}
}
```

| Operation | Semantics |
| --- | --- |
| Omit | Do not send the field. Preserve 0, false and empty strings |
| --set | Assign a value. Use JSON for complex values. Treat shorthand values as text, never inferred numbers, dates or booleans |
| --clear | Explicit null. Clear a multi-entity field with a JSON empty array and set |
| --add / --remove | Multi-entity links only. Parse Type:ID and use native SDK modes without read-modify-write |
| Multi-entity set | Replace the entire collection. Require an explicit mode; never silently convert addition into replacement |

Reject duplicate or conflicting operations on a field, modes without data, non-array mode values and empty updates. Combine different fields into one update. Use JSON arrays for multiple links. Check site-dependent constraints against the target schema during explicit inspection or before writing. Stop when missing metadata prevents determining replacement risk. A local preview cannot claim site validation.

## 6. Execution contract: separate planning, authority and side effects

| Mode | Remote operations permitted | Returns |
| --- | --- | --- |
| --validate | None | Shape, types, conflicts and unchecked constraints |
| --dry-run | None | Target, operations and intended values, no secrets |
| --dry-run --diff | Authentication and necessary reads | Visible current values, proposed differences and unknowns |
| execute | Subject to authorization and resource policy | Actual result or structured error |

Validate and dry-run are mutually exclusive. Diff requires dry-run and an action with a readable existing target. Execute from the original input, never a trusted preview. A diff is a read-time observation, not a lock or conditional write. Never render an unread previous value as null. Example assignee diff (data only):

```json
{
  "target": {"type":"Task","id":123},
  "changes": [{
    "field":"task_assignees",
    "operation":"add",
    "observed":[{"type":"HumanUser","id":101}],
    "value":[{"type":"HumanUser","id":456}]
  }]
}
```

1. The registry declares maximum effects; planning narrows them by mode. The strictest host, environment or flag policy wins. Read-only permits previews and diffs, not remote writes. Uploads write remotely. Downloads have separate path, overwrite and file permission checks. Read-only does not prohibit acquiring authentication tokens.
2. Planners get no write client. Read handlers get a restricted read interface. One executor rechecks target, policy, cancellation and approval before invoking the SDK. Never expose the raw client or secrets to commands. Descriptors, TypeScript and environment variables cannot isolate hostile processes. Use restricted site credentials for real enforcement.
3. Start conservatively: all noninteractive writes require explicit `--yes`. Destructive interactive actions also require confirmation. The host must obtain user approval and never add `--yes` automatically after an error. Never prompt with non-TTY stdin, consumed stdin, `--json` or `--no-input`. Fail immediately on missing approval. Prompt only if stdin and stderr are both terminals.
4. Configure SDK `authReplay: 'read-only'` and override writes with `'never'`. No application write retries. Permit one target mutation per operation. Count authentication, delete's retired-state lookup, upload tickets and signed transfers separately. A single SDK call need not be one HTTP request. Do not re-upload after an uncertain completion.
5. `--timeout-ms` is an overall deadline, adjustable from 30 seconds. Propagate cancellation through reads, authentication waits and execution. Cancellation before dispatch prevents dispatch. Cancellation after dispatch does not imply rollback. Finalize once; ignore late results without another output or request.

## 7. Result contract: status, evidence and recovery

Text is for people. Scripts explicitly request `--json`. Success writes one UTF-8 JSON document to stdout and exits 0. Failure leaves stdout empty, writes one JSON error to stderr and exits nonzero. Hosts capture both streams and the exit code separately. Disable color, animation, debug logs, update notices and progress in JSON mode. Text progress requires a terminal on stderr and honors NO_COLOR. Reserve JSON Lines for a separate versioned streaming contract. A kill, broken pipe or crash may leave no result. Never infer success or safe retry from silence.

Use `{ok:true,data,meta}` on success and `{ok:false,error,meta}` on failure. Require contractVersion, command (null if unresolved), mode and status in meta. durationMs is optional. List count means returned rows only. Errors carry stable code, readable message and optional path, hint and recovery. Clients never parse prose. Validate before rendering. Never serialize raw exceptions, causes, full requests or signed URLs.

- **phase** is text progress: parsing → validating → authenticating → reading → executing. Skip inapplicable phases. Do not invent percentages without byte counts.
- **status** is terminal: succeeded, failed, cancelled or unknown. Only succeeded has ok=true. A successful preview means a plan was produced. Reserve partial for future independent operations, never an atomic batch.
- **outcome** applies only to write intent. not_attempted requires proof of no target submission, confirmed a valid receipt, rejected a definitive rejection; otherwise use unknown. SDK not_sent concerns one business request and cannot rule out effects of earlier upload stages. Status codes, timeouts, TypeError or cancellation alone cannot establish that nothing was written.

### Scenario: what to tell the user after a write times out

After the user verifies site, target and diff and approves, the host may run the first command. Suppose the server received the request but the client got no receipt. Run only the second command to inspect the result. Do not resubmit the first.

```sh
shotgrid entity update --input change.json --yes --json
shotgrid entity get Task 123 --fields task_assignees --json
```

First command's stderr (exit 7):

```json
{
  "ok": false,
  "error": {
    "code":"WRITE_OUTCOME_UNKNOWN",
    "message":"No valid update receipt was received.",
    "retryable":false,
    "recovery":{"action":"verify_result","command":["entity","get","Task","123","--fields","task_assignees","--json"]}
  },
  "meta":{"contractVersion":1,"command":"entity update","mode":"execute","status":"unknown","outcome":"unknown"}
}
```

If both 101 and 456 are present, report that both are currently assigned and that the original request was unconfirmed. Do not attribute the change to this request. If the link is missing, reading fails or a create has no unique ID, stop for human review. A valid receipt permits confirmed and requestedFields. Do not claim changedFields without reliable before and after observations.

### Exit codes and recovery

| Exit | Representative codes | Next action |
| --- | --- | --- |
| 0 | Success, including empty find | Inspect data and hasMore |
| 1 | INTERNAL_ERROR | Stop and report sanitized diagnostics |
| 2 | INVALID_INPUT, UNKNOWN_COMMAND, INVALID_FIELD_VALUE | inspect_command, inspect_schema or correct_input |
| 3 | AUTH_REQUIRED, CONFIG_INVALID | Check configuration or reauthenticate without requesting secrets in output |
| 4 | READ_ONLY, CONFIRMATION_REQUIRED, FORBIDDEN | Stop or request approval, never escalate automatically |
| 5 | NOT_FOUND | Get target missing or invisible; check identity and permissions |
| 6 | REQUEST_FAILED, DEADLINE_EXCEEDED | Suggest bounded retry only for known transient reads |
| 7 | WRITE_OUTCOME_UNKNOWN | verify_result, no automatic retry |
| 130 | OPERATION_CANCELLED | User interruption; still verify an unknown outcome |

Precedence: controlled SIGINT exits 130 with outcome preserved. Otherwise uncertain writes take exit 7 before network or authentication codes. Classify definite rejections by cause. Missing retryable means false for identical retries. recovery.command is a validated argument array from local templates suggesting read-only actions only. Never concatenate it into executable shell text. Example: `shotgrid entity find Task --limit 0 --json` must fail offline. Correct the limit to 25 before trying again.

```json
{
  "ok":false,
  "error":{"code":"INVALID_INPUT","path":"limit","message":"Expected an integer from 1 to 500.","retryable":false,"recovery":{"action":"inspect_command","command":["describe","entity","find","--json"]}},
  "meta":{"contractVersion":1,"command":"entity find","mode":"execute","status":"failed"}
}
```

## 8. Identity, configuration and local files

- The host can supply `SHOTGRID_BASE_URL` and one script, password or session-token credential group. Do not mix explicit environment configuration with a profile. Reject missing, mixed or empty values. Accept trusted HTTPS site roots only and bind credentials to their site.
- Interactive `auth login` on Windows saves the site and identity as a profile and protects tokens with current-user DPAPI. It does not save the original password, two-factor code or key. The local session expires seven days after sign-in. `auth status` distinguishes a local cached token from a successful exchange; it does not verify record permissions. `auth list` and `auth use` are offline; `auth logout` removes the local session. Do not load `.env` files implicitly or accept secret flags.
- Ordinary options resolve from explicit flags, host environment, then defaults. Restrictions can only tighten. Flags cannot disable `SHOTGRID_READ_ONLY=1`. When agents control process environments, the host must isolate secrets and provide least-privileged accounts.
- Future downloads require explicit destinations within host-approved directories. Reject symlink escapes, refuse overwrite by default, write temporary files and finalize atomically. Clean up on failure. Return paths and verified byte counts in JSON, never bytes, signed URLs or tickets. Limit uploads to the SDK's single-part protocol.

## 9. Packaging and versioning

The private root manages a pnpm workspace. `packages/sdk` and `packages/cli` build independently. Phase A has no SDK dependency. In phase B, use `workspace:^` for the public SDK entry and verify that a compatible version with dynamic entities is published before shipping the CLI.

Phase A uses four files in `packages/cli/src/`: `main.ts` handles process I/O, `registry.ts` defines commands, `input.ts` parses input and `find.ts` validates queries. The layout below shows planned responsibilities, not the current file tree.

```text
packages/cli/src/
  main          process I/O, signals, exit code
  registry      descriptors, help, JSON Schema
  commands      resource definitions and lazy handlers
  input         argv / file / stdin -> normalized input
  policy        plan, approval, capabilities
  execution     SDK adapter, deadlines, outcome mapping
  output        JSON envelopes, text and redaction
```

The CLI may import only public SDK entry points, never files under `packages/sdk/src/`. The SDK must not depend on the CLI. Only `main` writes to process streams. Handlers return typed results. CI builds and installs each package independently.

Publish `shotgrid-cli` to GitHub Packages as `@shawnden-coder/shotgrid-cli`. The executable is `shotgrid`. Use independent semantic versions and a contractVersion major for machines. Optional properties may be additive. Removing or renaming fields, changing default effects, stream routing, exit codes or existing semantics requires breaking-change review. Before release, install the actual tarball in an empty directory and verify minimum Node, Windows launchers, help, failure exits and SDK resolution. This proposal does not authorize publication.

## 10. Verification strategy and release gates

| Property | Entry point and counterexamples |
| --- | --- |
| Discovery matches execution | Enumerate every path across help, describe and parser. Reject duplicates, missing effects and dangling relations |
| Lossless input | Property-test argv, files and stdin over shared domains. Include 0, false, null, Unicode, duplicate keys, nesting and mode conflicts |
| Offline and read-only | Discover without credentials or network. Observe SDK fakes and local HTTP requests. Zero target writes for read-only, preview or denied approval |
| Process contract | Spawn the real bin and capture streams and exit separately. Bound unknown flags, empty queries, malformed JSON, no TTY, closed stdin and SIGINT |
| Mutation safety | Inject 401, late success, disconnects, invalid receipts and repeated cancellation. At most one submission, no retry advice for uncertainty, one controlled terminal result |
| Data correctness | Site fixtures for missing fields, ambiguous people, unlabeled statuses, full and short pages. Preserve previous assignees on addition |
| Confidentiality | Seed canary secrets in requests, errors, stacks and progress. Neither stream may leak them. Injected remote text cannot change the next command |

**Formal scope.** First enumerate the 192 base combinations of effect × mode × readOnly × confirmed × interactive × cancelled (3 × 4 × 2⁴). Include rejection of invalid combinations. Separately vary missing credentials, occupied stdin and destructive batch members. Consider fast-check for properties; it is not an adopted dependency.

If cancellation, authentication, timeout and receipt callbacks compete in the write phase, model two callers sharing authentication in TLA+ / TLC. Allow one logical operation each and one read recovery. Interleave cancel, send, timeout, 401, receipt and output. Check targetWrites ≤ 1 per operation, zero for read-only or preview, valid receipt before confirmed, irreversible completion and independent cancellation. Check eventual completion only under fair scheduling and an eventual deadline or network response. Turn minimal counterexamples into repeatable process tests. Consider Lean only if policy outgrows enumeration. A model does not prove Commander, SDK, network or live service correctness. No formal tool was run here.

## 11. Implementation order and review decisions

| Phase | Scope | Independent acceptance |
| --- | --- | --- |
| A Offline slice | Package entry, registry, commands, describe, help, one entity find input fixture and --validate | Discover from help in an empty environment, export schema, accept valid input and reject limit=0 with exit 2. No network, waiting or fabricated business success |
| B Read-only MVP | auth profile commands, schema entities / fields / field, entity find / get / summarize | A fresh agent completes section 2 without README, corrects a bad field and reports truncation. Get uses findOne by id. Bound grouping and response size for summarize |
| C Safe writes | entity update first, then create / delete / revive, approval, diff and unknown outcomes | Pass sections 5 and 7 and the mutation gates in section 10. Live writes require an approved isolated project |
| D Extensions | batch execute, file / thumbnail upload / download and profiles | Authorize every batch item, use the strictest effect and preserve SDK atomic semantics. Verify file limits and failure cleanup separately |

In A advertise validation only, never a fixture as a working remote command. Enable reads in B. Test acceptance and denial before expanding authority. Distinguish offline fixtures, local HTTP and remote integration evidence in all reports.

**Open decisions:** Before A check names, Commander version, duplicate-key parsing and SDK consumption. Before B identify an authorized test site, status label source, byte budgets and grouping limits. Before C settle field authority checks, write approval scope and formal tooling. External plugins, streaming, password login, raw REST and automatic business retries are outside the MVP.

## 12. Evidence and limits

- [CLI Guidelines](https://clig.dev/): adopt pipelines, separate diagnostics, noninteractive operation and dangerous-action confirmation. JSON errors on stderr are an explicit project choice.
- [kubectl explain](https://kubernetes.io/docs/reference/kubectl/generated/kubectl_explain/): use server field discovery without apply, desired state or reconciliation.
- [GitHub CLI](https://cli.github.com/manual/gh_help_formatting): adopt optional JSON and projection, with separate --fields and no embedded jq.
- [Google Workspace CLI](https://github.com/googleworkspace/cli): adopt method introspection and preview. Site data models vary; command paths stay static.
- [OpenCLI](https://github.com/jackwener/opencli): adopt compact paginated catalogs and machine-readable help. Local list help inspected; no browser adapter dependency.
- [Commander](https://github.com/tj/commander.js) and [Zod JSON Schema](https://zod.dev/json-schema): choices based on documented interfaces. A local Zod check exported integer bounds and defaults. Full command parsing remains untested.
- Repository evidence: [SDK usage](../../packages/sdk/docs/usage.md), [architecture](../../packages/sdk/docs/architecture.md), [dynamic operations](../../packages/sdk/src/types/dynamic.ts), [metadata](../../packages/sdk/src/types/metadata.ts), [request recovery](../../packages/sdk/src/http/transport.ts). Verify the existing SDK and proposed CLI separately.
