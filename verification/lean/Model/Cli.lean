/-
Shipped implementation mappings:
- packages/cli/src/find.ts: findInput safe integer offset guard
- packages/cli/src/policy.ts: planPolicy (Effect × ExecutionMode × 2^4)
- packages/cli/src/mutation-flags.ts: compileMutationFlags single-op per field
- packages/cli/src/client.ts: classifyWriteOutcome no-false-confirmation & unknown-no-replay
Approximations: Nat after safe-integer validation. Diff requires readable update/revive target;
confirmed includes explicit human consent. Interactive only permits prompting.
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

inductive Outcome where | notAttempted | confirmed | rejected | unknown deriving DecidableEq

def classifyOutcome (dispatched hasReceipt explicitRefusal : Bool) : Outcome :=
  if !dispatched then .notAttempted
  else if hasReceipt then .confirmed
  else if explicitRefusal then .rejected
  else .unknown

theorem confirmed_requires_receipt (dispatched hasReceipt explicitRefusal : Bool) :
    classifyOutcome dispatched hasReceipt explicitRefusal = .confirmed ↔
    dispatched = true ∧ hasReceipt = true := by
  cases dispatched <;> cases hasReceipt <;> cases explicitRefusal <;> decide

theorem unconfirmed_dispatch_is_unknown (dispatched : Bool) :
    classifyOutcome dispatched false false =
    (if dispatched then .unknown else .notAttempted) := by
  cases dispatched <;> decide

end Cli
