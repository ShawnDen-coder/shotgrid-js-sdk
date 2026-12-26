-------------------------- MODULE PiShotgrid --------------------------
EXTENDS Naturals
\* Shipped code mappings:
\* - packages/pi-shotgrid/extensions/policy.ts: authorizeDirectCall & evaluateToolCall
\* - packages/pi-shotgrid/extensions/tool.ts: structured shotgrid tool
\* - packages/pi-shotgrid/extensions/commands.ts: mutating slash commands
\* - packages/pi-shotgrid/extensions/preview.ts: mandatory preview before live confirmation
VARIABLES entry, effect, ro, hasUI, preview, opaque, envOverride,
          pc, reads, previews, writes, approved, settled
cfg == <<entry, effect, ro, hasUI, preview, opaque, envOverride>>
vars == <<cfg, pc, reads, previews, writes, approved, settled>>

IsProtected == effect # "read"

Init ==
  /\ entry \in {"bash","tool","slash"}
  /\ effect \in {"read","write","destructive","unknown"}
  /\ ro \in BOOLEAN
  /\ hasUI \in BOOLEAN
  /\ preview \in BOOLEAN
  /\ opaque \in BOOLEAN
  /\ envOverride \in BOOLEAN
  /\ pc = "plan"
  /\ reads = 0 /\ previews = 0 /\ writes = 0
  /\ approved = FALSE /\ settled = FALSE

Plan ==
  /\ pc = "plan"
  /\ UNCHANGED <<cfg, reads, previews, writes, approved, settled>>
  /\ IF opaque \/ (ro /\ envOverride)
     THEN pc' = "blocked"
     ELSE IF ~IsProtected \/ preview
     THEN pc' = "read"
     ELSE IF ro \/ ~hasUI
     THEN pc' = "blocked"
     ELSE pc' = "preview"

DoRead ==
  /\ pc = "read"
  /\ reads' = reads + 1
  /\ pc' = "done" /\ settled' = TRUE
  /\ UNCHANGED <<cfg, previews, writes, approved>>

DoPreview ==
  /\ pc = "preview"
  /\ previews' = previews + 1
  /\ pc' = "confirm"
  /\ UNCHANGED <<cfg, reads, writes, approved, settled>>

Approve ==
  /\ pc = "confirm" /\ hasUI /\ ~ro
  /\ approved' = TRUE /\ pc' = "write"
  /\ UNCHANGED <<cfg, reads, previews, writes, settled>>

Reject ==
  /\ pc = "confirm"
  /\ pc' = "blocked"
  /\ UNCHANGED <<cfg, reads, previews, writes, approved, settled>>

DoWrite ==
  /\ pc = "write" /\ approved /\ hasUI /\ ~ro /\ ~opaque /\ IsProtected /\ ~preview
  /\ writes' = writes + 1
  /\ pc' = "done" /\ settled' = TRUE
  /\ UNCHANGED <<cfg, reads, previews, approved>>

Block ==
  /\ pc = "blocked"
  /\ settled' = TRUE /\ pc' = "done"
  /\ UNCHANGED <<cfg, reads, previews, writes, approved>>

Stutter ==
  /\ settled = TRUE
  /\ UNCHANGED vars

Next == Plan \/ DoRead \/ DoPreview \/ Approve \/ Reject \/ DoWrite \/ Block \/ Stutter

NoUnapprovedWrite == writes > 0 => approved /\ ~opaque /\ ~preview /\ IsProtected
PreviewBeforeWrite == writes > 0 => previews >= 1
ReadOnlyBlocksWrites == ro => writes = 0
UnknownFailClosed == (effect = "unknown" /\ ~preview) => reads = 0
NonInteractiveSafe == ~hasUI => writes = 0
OneWriteMax == writes <= 1 /\ previews <= 1
NoLateWrite == [][settled => UNCHANGED <<writes, reads, previews>>]_vars
=======================================================================
