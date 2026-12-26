---
description: Inspect field schema and preview a safe ShotGrid diff before asking for write approval
---

Prepare a safe ShotGrid change for: $@

1. Use the `shotgrid` tool with `explain` on every target `Entity.field` to confirm valid types, enum values, and allowed operations (`set`, `add`, `remove`, `clear`).
2. Run a preview with `dryRun: true` (and `diff: true` for `update` / `revive`).
3. Present the observed vs proposed values clearly and ask for explicit approval before executing the mutation. Preserve multi-entity links with `--add` / `--remove` unless full replacement is requested.
