----------------------------- MODULE Cli -----------------------------
EXTENDS Naturals
\* Source read at b0e815c. packages/cli/src/input.ts:54-83 readInput and
\* main.ts:88-146 single output. docs/cli/brief.zh-CN.md:194-221,323 DESIGN only
\* for execution, prompts, cancellation and remote writes. No SDK access here.
\* One command; interaction eligibility precomputed. Diff only for readable
\* updates. Cancellation competes with commit, not rollback of a prior send.
VARIABLES effect, mode, ro, yes, tty, cancelled, pc, writes, reads, outputs
flags == <<effect, mode, ro, yes, tty>>
vars == <<flags, cancelled, pc, writes, reads, outputs>>

Init ==
  /\ effect \in {"read","write","destructive"}
  /\ mode \in {"validate","dry","diff","execute"}
  /\ ro \in BOOLEAN /\ yes \in BOOLEAN /\ tty \in BOOLEAN /\ cancelled \in BOOLEAN
  /\ pc = "input" /\ writes = 0 /\ reads = 0 /\ outputs = 0

Plan ==
  IF cancelled THEN "denied"
  ELSE CASE mode = "validate" -> "local"
         [] mode = "dry" -> IF effect = "read" THEN "denied" ELSE "local"
         [] mode = "diff" -> IF effect = "write" THEN "fetch" ELSE "denied"
         [] effect = "read" /\ mode = "execute" -> "fetch"
         [] OTHER -> IF ro THEN "denied" ELSE IF yes THEN "send"
                     ELSE IF tty THEN "prompt" ELSE "denied"
Step ==
  /\ pc \in {"input","prompt"}
  /\ pc' = IF pc = "input" THEN Plan ELSE "denied"
  /\ UNCHANGED <<flags,cancelled,reads,writes,outputs>>
Confirm ==
  /\ pc = "prompt"
  /\ yes' = TRUE /\ pc' = "send"
  /\ UNCHANGED <<effect,mode,ro,tty,cancelled,reads,writes,outputs>>
Dispatch ==
  /\ pc \in {"fetch","send"} /\ ~cancelled
  /\ writes' = IF pc = "send" THEN writes + 1 ELSE writes
  /\ reads' = IF pc = "fetch" THEN reads + 1 ELSE reads
  /\ pc' = "pending"
  /\ UNCHANGED <<flags,cancelled,outputs>>
CancelBeforeDispatch ==
  /\ pc \in {"send","fetch"} /\ ~cancelled
  /\ cancelled' = TRUE
  /\ UNCHANGED <<flags,pc,reads,writes,outputs>>
Stop ==
  /\ outputs = 0
  /\ cancelled' = TRUE /\ pc' = "stopped" /\ outputs' = 1
  /\ UNCHANGED <<flags,reads,writes>>
Emit ==
  /\ pc \in {"denied","local","pending"}
  /\ pc' \in (IF pc = "denied" THEN {"failure"} ELSE {"success","failure"})
  /\ outputs' = outputs + 1
  /\ UNCHANGED <<flags,cancelled,reads,writes>>
Late ==
  /\ outputs = 1
  /\ pc' = pc /\ UNCHANGED <<flags,cancelled,reads,writes,outputs>>
Next == Step \/ Confirm \/ Dispatch \/ CancelBeforeDispatch \/ Stop \/ Emit \/ Late

Authorized == writes > 0 => mode = "execute" /\ effect # "read" /\ ~ro /\ yes
Offline == mode \in {"validate","dry"} => reads + writes = 0
PromptSafe == pc = "prompt" => tty /\ ~yes /\ ~ro /\ mode = "execute" /\ effect # "read"
OneResult == outputs <= 1 /\ reads + writes <= 1
NoLateDispatch == [][cancelled => UNCHANGED <<writes,reads>>]_vars
Settled == [][outputs = 1 => UNCHANGED vars]_vars
=====================================================================
