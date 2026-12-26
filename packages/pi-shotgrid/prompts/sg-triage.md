---
description: Triage active ShotGrid tasks for a project using the structured shotgrid tool
---

Triage the ShotGrid tasks requested by the user: $@

1. Use the `shotgrid` tool with `summarize` (grouped by `sg_status_list`, `--agg id:count`) to get an accurate overview first.
2. Query the relevant actionable tasks with `find` using explicit `--fields` (`content,entity,step,sg_status_list,task_assignees,due_date`) and a bounded `--limit`.
3. Highlight overdue tasks, unassigned tasks, and blockers. Do not mutate any records unless explicitly asked.
