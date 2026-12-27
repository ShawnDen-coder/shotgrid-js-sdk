[English](README.md) · [简体中文](README.zh-CN.md)

# Verification and formal models

This directory holds cross-package verification artifacts for all three packages: `shotgrid-js-sdk`, `shotgrid-cli`, and `pi-shotgrid`. Nothing here requires ShotGrid credentials or a remote site, and nothing under `verification/` is published to npm.

| Package | TypeScript tests | Formal checks (TLA+ & Lean 4) |
| --- | --- | --- |
| `shotgrid-js-sdk` | `pnpm test:sdk` | `pnpm formal:sdk` |
| `shotgrid-cli` | `pnpm test:cli` | `pnpm formal:cli` |
| `pi-shotgrid` | `pnpm --filter pi-shotgrid test` | `pnpm formal:pi` |
| All three | `pnpm test` · `pnpm typecheck` | `pnpm formal` |

Note: the SDK timeout test binds a temporary port on the local loopback interface.

## Directory layout

```text
verification/
  check.mjs             Runs TLA+, Lean 4, and mutation checks per target
  fixtures/
    boundaries/         Negative fixture for scripts/check-boundaries.mjs
    shotgrid/           Sanitized ShotGrid records, fields, and cases shared by tests
  tla/
    Sdk.{tla,cfg,mutations.json}
    Cli.{tla,cfg,mutations.json}
    PiShotgrid.{tla,cfg,mutations.json}
  lean/
    Model/Sdk.lean (+ mutations)
    Model/Cli.lean (+ mutations)
    Model/PiShotgrid.lean (+ mutations)
```

Keep raw production exports, site URLs, and credentials out of `fixtures/shotgrid/`.

## Local tool setup

Regular TypeScript tests need no formal tools. `pnpm formal` uses locally installed tools and does not download anything automatically:

1. Install **Java** (tested with Java 21) and the **Lean 4** version specified in `lean/lean-toolchain`. Put `java` and `lean` on `PATH`, or set `JAVA_BIN` and `LEAN_BIN` to absolute executable paths. On Windows, the script also checks `~/.cache/shotgrid-verify/{jre,lean-4.37.1-windows}/bin`.
2. Download `tla2tools.jar` from [TLA+ v1.7.4](https://github.com/tlaplus/tlaplus/releases/tag/v1.7.4). Set `TLC_JAR` to its path, or place it at `~/.cache/shotgrid-verify/tla2tools.jar`. `check.mjs` verifies the pinned SHA-256 checksum.
3. Run the commands in the table above. Inside `lean/`, you can also run `lake build` to compile all proofs together.

## What each model covers

| Model | Proved properties and code mapping | Out of scope |
| --- | --- | --- |
| `tla/Sdk.tla` | Two callers sharing one client, three auth replay policies, read/write combinations. Checks single-flight auth, waiter correlation, stale 401 protection, replay bounds, and terminal state stability. Maps to [SDK regression tests](../packages/sdk/tests/verification.test.ts). | Assumes unique token generations, atomic handoff, and single settlement per adapter call. Does not prove deadlines, server-side commit, or cross-process state. |
| `lean/Model/Sdk.lean` | Proves page-size bounds, physical-to-logical offset reconstruction, binary filter-group round-trip, and explicit multi-entity update modes preserving arrays. | Uses natural numbers rather than JS floats; leaf filter values are abstract. |
| `tla/Cli.tla` | Explores all 192 initial states (3 effects × 4 modes × 4 booleans). Checks prompts, authorization, offline modes, `OutcomeSound`, terminal stability, single output, and no dispatch after cancellation. Maps to `packages/cli/src/{policy,client,main}.ts`. | Single command only; merges timeout and cancel into one stop event. Cannot retract an already-dispatched request. |
| `lean/Model/Cli.lean` | Validates page and limit bounds; proves write/prompt conditions, preview rules, single operation per field (`single_op`), `confirmed_requires_receipt`, and `unconfirmed_dispatch_is_unknown`. | Assumes schema coercion already ran; `diff` applies only to readable update/revive targets. |
| `tla/PiShotgrid.tla` | Models `bash`, `tool`, and `slash` entry points across read-only mode, UI availability, preview, opaque wrappers, and `envOverride`. Verifies blocking, preview-before-approval, and no unapproved writes. Maps to `packages/pi-shotgrid/extensions/{policy,tool,commands,preview}.ts`. | Does not model the external shell parser, host LLM behavior, or ShotGrid server permissions. |
| `lean/Model/PiShotgrid.lean` | Proves `no_write_in_readonly`, `write_requires_ui_and_consent`, and `opaque_and_override_blocked` for the `decideCall` policy kernel. Maps to `packages/pi-shotgrid/extensions/{policy,config,tool,commands}.ts`. | Covers the abstracted decision table, not arbitrary shell string tokenization. |

These models are manual abstractions; equivalence between TypeScript and the formal models is checked by contract and regression tests, not automated extraction.

## Updating models and debugging failures

Each model header records its source files and assumptions. When changing code or contracts, update the model, properties, and TypeScript tests together.

Each `*.mutations.json` lists `[property, original, faultyReplacement]` tuples. `check.mjs` runs the untouched model in a temporary directory, then applies each mutation and verifies TLC/Lean rejects it on the named property. `DETECTED` means the intentional bug was caught—it is not a production defect.

To reproduce a failure directly:

- **TLA+**: run `java -cp <abs-jar> tlc2.TLC <Model>` inside `verification/tla/` (where `<Model>` is `Sdk`, `Cli`, or `PiShotgrid`).
- **Lean 4**: run `lean Model/<Model>.lean` inside `verification/lean/`.

Trace any counterexample against the real source code and add a regression test before fixing. Never weaken an invariant just to make a check pass.
