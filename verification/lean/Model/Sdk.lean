/-
Source read at b0e815c. Now relative to packages/sdk/: src/entities/query.ts:9-25 prepareQuery and service.ts:60-83
iterate; filters.ts:10-51 condition/toRestFilters; mutations.ts:3-17 mutationData.
Approximations: natural numbers after validation, mathematical division (not IEEE-754).
Binary projection of nested all/any groups, leaves already validated. Values opaque;
one array-valued update field with an explicit mode. No server-side semantics.
-/
namespace Sdk

def pageSize (limit : Nat) := if limit = 0 then 500 else min limit 500

def position (offset size : Nat) := (offset / size + 1, offset % size)

theorem page_bounds (limit : Nat) : 0 < pageSize limit ∧ pageSize limit ≤ 500 := by
  unfold pageSize
  split <;> omega

theorem position_exact (offset limit : Nat) :
    let size := pageSize limit
    let (page, skip) := position offset size
    (page - 1) * size + skip = offset ∧ skip < size := by
  have h := (page_bounds limit).1
  simp only [position, Nat.add_sub_cancel]
  exact ⟨by rw [Nat.mul_comm, Nat.div_add_mod], Nat.mod_lt _ h⟩

inductive Filter where
  | leaf (id : Nat)
  | group (all : Bool) (left right : Filter)

inductive Rest where
  | leaf (id : Nat)
  | and (left right : Rest)
  | or (left right : Rest)

def encode : Filter → Rest
  | .leaf n => .leaf n
  | .group all l r => if all then .and (encode l) (encode r) else .or (encode l) (encode r)

def decode : Rest → Filter
  | .leaf n => .leaf n
  | .and l r => .group true (decode l) (decode r)
  | .or l r => .group false (decode l) (decode r)

theorem preserve_groups (f : Filter) : decode (encode f) = f := by
  induction f with
  | leaf => rfl
  | group all _ _ hl hr => cases all <;> simp [encode, decode, hl, hr]

inductive Mode where | set | add | remove

def wrap (mode : Mode) (data : Option (List Nat)) :=
  data.map fun ids => (mode, ids)

theorem preserve_update (mode : Mode) (data : Option (List Nat)) :
    wrap mode data = (match data with
      | none => none
      | some ids => some (mode, ids)) := by
  cases data <;> rfl

end Sdk
