/-
Shipped implementation mappings:
- packages/pi-shotgrid/extensions/policy.ts: authorizeDirectCall & evaluateToolCall
- packages/pi-shotgrid/extensions/config.ts: resolveConfig fail-closed defaultReadOnly
- packages/pi-shotgrid/extensions/tool.ts: structured shotgrid tool write gating
- packages/pi-shotgrid/extensions/commands.ts: mutating slash command write gating
Approximations: `effect = .unknown` covers both uncatalogued verbs and `extraProtectedVerbs`.
`preview = true` corresponds to `(validate ∨ dryRun) ∧ ¬yes`.
`confirmed = true` represents explicit live approval in `ctx.ui.confirm`.
`wrapper = true` represents an opaque/dynamic shell wrapper (`hasOpaqueShotGridWrapper`).
-/
namespace PiShotgrid

inductive Effect where | read | write | destructive | unknown deriving DecidableEq
inductive Action where | block | executeRead | askConfirm | executeWrite deriving DecidableEq

def isProtected (effect : Effect) : Bool :=
  effect != .read

def decideCall
    (effect : Effect)
    (preview ro hasUI confirmed wrapper envOverride : Bool) : Action :=
  if wrapper then .block
  else if ro && envOverride then .block
  else if !isProtected effect || preview then .executeRead
  else if ro then .block
  else if !hasUI then .block
  else if confirmed then .executeWrite
  else .askConfirm

theorem no_write_in_readonly (e : Effect) (preview ro hasUI confirmed wrapper envOverride : Bool) :
    decideCall e preview ro hasUI confirmed wrapper envOverride = .executeWrite →
    ro = false := by
  cases e <;> cases preview <;> cases ro <;> cases hasUI <;> cases confirmed <;> cases wrapper <;> cases envOverride <;> decide

theorem write_requires_ui_and_consent (e : Effect) (preview ro hasUI confirmed wrapper envOverride : Bool) :
    decideCall e preview ro hasUI confirmed wrapper envOverride = .executeWrite →
    hasUI = true ∧ confirmed = true ∧ wrapper = false ∧ isProtected e = true ∧ preview = false := by
  cases e <;> cases preview <;> cases ro <;> cases hasUI <;> cases confirmed <;> cases wrapper <;> cases envOverride <;> decide

theorem opaque_and_override_blocked (e : Effect) (preview ro hasUI confirmed wrapper envOverride : Bool) :
    (wrapper = true ∨ (ro = true ∧ envOverride = true)) →
    decideCall e preview ro hasUI confirmed wrapper envOverride = .block := by
  cases e <;> cases preview <;> cases ro <;> cases hasUI <;> cases confirmed <;> cases wrapper <;> cases envOverride <;> decide

theorem unknown_fail_closed (preview ro hasUI confirmed wrapper envOverride : Bool) :
    preview = false →
    decideCall .unknown preview ro hasUI confirmed wrapper envOverride ≠ .executeRead := by
  cases preview <;> cases ro <;> cases hasUI <;> cases confirmed <;> cases wrapper <;> cases envOverride <;> decide

theorem preview_allowed_in_readonly (e : Effect) (ro hasUI confirmed : Bool) :
    decideCall e true ro hasUI confirmed false false = .executeRead := by
  cases e <;> cases ro <;> cases hasUI <;> cases confirmed <;> decide

theorem ask_confirm_exact (e : Effect) (preview ro hasUI confirmed wrapper envOverride : Bool) :
    decideCall e preview ro hasUI confirmed wrapper envOverride = .askConfirm ↔
    wrapper = false ∧ isProtected e = true ∧ preview = false ∧
      ro = false ∧ hasUI = true ∧ confirmed = false := by
  cases e <;> cases preview <;> cases ro <;> cases hasUI <;> cases confirmed <;> cases wrapper <;> cases envOverride <;> decide

inductive RawReadOnly where | missing | validTrue | validFalse | invalid deriving DecidableEq

def resolveReadOnly (raw : RawReadOnly) : Bool :=
  match raw with
  | .validFalse => false
  | _ => true

theorem config_read_only_fail_closed (raw : RawReadOnly) :
    resolveReadOnly raw = false ↔ raw = .validFalse := by
  cases raw <;> decide

end PiShotgrid
