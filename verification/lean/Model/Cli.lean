/-
Source read at b0e815c. packages/cli/src/find.ts:50-66 findInput offset guard.
docs/cli/brief.zh-CN.md:170-221,323: planned policy and field conflicts, NOT shipped code.
Approximations: Nat after safe-integer validation. Diff assumes readable update;
confirmed includes explicit human consent. Interactive only permits prompting.
One field key, already typed operands. No site permissions or input decoder.
-/
namespace Cli

def accepts (page limit : Nat) : Bool :=
  decide (0 < page ∧ 0 < limit ∧ limit ≤ 500 ∧ (page - 1) * limit ≤ 9007199254740991)

theorem safe_offset (page limit : Nat) :
    accepts page limit = true ↔
      1 ≤ page ∧ 1 ≤ limit ∧ limit < 501 ∧ (page - 1) * limit < 9007199254740992 := by
  simp [accepts]
  omega

inductive Effect where | read | write | destructive deriving DecidableEq
inductive Mode where | validate | dryRun | diff | execute deriving DecidableEq
inductive Decision where | reject | localOnly | fetch | prompt | send deriving DecidableEq

def plan (effect : Effect) (mode : Mode) (ro confirmed interactive cancelled : Bool) : Decision :=
  if cancelled then .reject
  else match mode with
  | .validate => .localOnly
  | .dryRun => if effect == .read then .reject else .localOnly
  | .diff => if effect == .write then .fetch else .reject
  | .execute =>
    if effect == .read then .fetch
    else if ro then .reject
    else if confirmed then .send
    else if interactive then .prompt else .reject

theorem authorization (e : Effect) (m : Mode) (ro yes tty stop : Bool) :
    plan e m ro yes tty stop = .send ↔
    stop = false ∧ ro = false ∧ yes = true ∧ e ≠ .read ∧ m = .execute := by
  cases e <;> cases m <;> cases ro <;> cases yes <;> cases tty <;> cases stop <;> decide

theorem prompt_only (e : Effect) (m : Mode) (ro yes tty stop : Bool) :
    plan e m ro yes tty stop = .prompt ↔
    stop = false ∧ ro = false ∧ yes = false ∧ tty = true ∧ e ≠ .read ∧ m = .execute := by
  cases e <;> cases m <;> cases ro <;> cases yes <;> cases tty <;> cases stop <;> decide

theorem preview (e : Effect) (ro yes tty : Bool) :
    plan e .validate ro yes tty false = .localOnly ∧
    plan e .dryRun ro yes tty false = (if e = .read then .reject else .localOnly) ∧
    plan e .diff ro yes tty false = (if e = .write then .fetch else .reject) := by
  cases e <;> cases ro <;> cases yes <;> cases tty <;> decide

inductive Op where | set | add | remove | clear deriving DecidableEq

def field (ops : List Op) : Option Op :=
  match ops with
  | [op] => some op
  | _ => none

theorem single_op (ops : List Op) (op : Op) : field ops = some op ↔ ops = [op] := by
  cases ops with
  | nil => simp [field]
  | cons a tail => cases tail <;> simp [field]

end Cli
