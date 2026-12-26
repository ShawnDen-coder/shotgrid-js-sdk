----------------------------- MODULE Cli -----------------------------
EXTENDS Naturals
\* Shipped code mappings:
\* - packages/cli/src/input.ts: readInput bounded stream deadline
\* - packages/cli/src/policy.ts: planPolicy & authorizeExecution
\* - packages/cli/src/client.ts: classifyWriteOutcome & single-dispatch write
\* - packages/cli/src/main.ts: single settled output envelope & outcome metadata
\* Cancellation competes with commit, never rolling back an already sent write.
VARIABLES effect, mode, ro, yes, tty, cancelled, pc, writes, reads, outputs, outcome
flags == <<effect, mode, ro, yes, tty>>
vars == <<flags, cancelled, pc, writes, reads, outputs, outcome>>

Init ==
  /\ effect \in {"read","write","destructive"}
  /\ mode \in {"validate","dry","diff","execute"}
  /\ ro \in BOOLEAN /\ yes \in BOOLEAN /\ tty \in BOOLEAN /\ cancelled \in BOOLEAN
  /\ pc = "input" /\ writes = 0 /\ reads = 0 /\ outputs = 0 /\ outcome = "none"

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
  /\ UNCHANGED <<flags,cancelled,reads,writes,outputs,outcome>>
Confirm ==
  /\ pc = "prompt"
  /\ yes' = TRUE /\ pc' = "send"
  /\ UNCHANGED <<effect,mode,ro,tty,cancelled,reads,writes,outputs,outcome>>
Dispatch ==
  /\ pc \in {"fetch","send"} /\ ~cancelled
  /\ writes' = IF pc = "send" THEN writes + 1 ELSE writes
  /\ reads' = IF pc = "fetch" THEN reads + 1 ELSE reads
  /\ pc' = "pending"
  /\ UNCHANGED <<flags,cancelled,outputs,outcome>>
CancelBeforeDispatch ==
  /\ pc \in {"send","fetch"} /\ ~cancelled
  /\ cancelled' = TRUE
  /\ UNCHANGED <<flags,pc,reads,writes,outputs,outcome>>
Stop ==
  /\ outputs = 0
  /\ cancelled' = TRUE /\ pc' = "stopped" /\ outputs' = 1
  /\ outcome' = IF effect = "read" THEN "none"
                ELSE IF writes = 0 THEN "not_attempted" ELSE "unknown"
  /\ UNCHANGED <<flags,reads,writes>>
Emit ==
  /\ pc \in {"denied","local","pending"}
  /\ outputs' = outputs + 1
  /\ UNCHANGED <<flags,cancelled,reads,writes>>
  /\ IF effect = "read"
     THEN /\ pc' \in (IF pc = "denied" THEN {"failure"} ELSE {"success","failure"})
          /\ outcome' = "none"
     ELSE IF writes = 0
     THEN /\ pc' \in (IF pc = "denied" THEN {"failure"}
                      ELSE IF pc = "local" THEN {"success"} ELSE {"success","failure"})
          /\ outcome' = "not_attempted"
     ELSE \/ /\ pc' = "success" /\ outcome' = "confirmed"
          \/ /\ pc' = "failure" /\ outcome' \in {"rejected","unknown"}
Late ==
  /\ outputs = 1
  /\ pc' = pc /\ UNCHANGED <<flags,cancelled,reads,writes,outputs,outcome>>
Next == Step \/ Confirm \/ Dispatch \/ CancelBeforeDispatch \/ Stop \/ Emit \/ Late

Authorized == writes > 0 => mode = "execute" /\ effect # "read" /\ ~ro /\ yes
Offline == mode \in {"validate","dry"} => reads + writes = 0
PromptSafe == pc = "prompt" => tty /\ ~yes /\ ~ro /\ mode = "execute" /\ effect # "read"
OneResult == outputs <= 1 /\ reads + writes <= 1
OutcomeSound ==
  /\ (outcome = "confirmed" => writes = 1 /\ pc = "success")
  /\ (outcome \in {"rejected","unknown"} => writes = 1 /\ pc \in {"failure","stopped"})
  /\ (outputs = 1 /\ writes = 1 => outcome \in {"confirmed","rejected","unknown"})
  /\ (outputs = 1 /\ effect # "read" /\ writes = 0 => outcome = "not_attempted")
NoLateDispatch == [][cancelled => UNCHANGED <<writes,reads>>]_vars
Settled == [][outputs = 1 => UNCHANGED vars]_vars
=====================================================================
