----------------------------- MODULE Sdk -----------------------------
EXTENDS Naturals, FiniteSets
\* Source read at b0e815c. Now relative to packages/sdk/: src/auth/token-manager.ts:34-97 getTokens/rejectToken,
\* src/http/options.ts:19-32 waitForAuth, src/http/transport.ts:28-81 request.
\* Two callers, independent read/write classification, one client replay policy.
\* Atomic token handoff, distinct generations, no scheduled expiry or provider
\* re-entry. Auth failure ends current waiters. Timeout means ambiguous dispatch.
\* Axios is assumed to settle each send once. No server-commit or progress claim.
Callers == {1,2}
VARIABLES pc, workers, generation, invalid, used, sends, read, policy
vars == <<pc, workers, generation, invalid, used, sends, read, policy>>
Init ==
  /\ pc = [i \in Callers |-> "ready"]
  /\ workers = {} /\ generation = 0 /\ invalid = {0}
  /\ used = [i \in Callers |-> 0] /\ sends = used
  /\ read \in [Callers -> BOOLEAN]
  /\ policy \in {"always", "read-only", "never"}

Acquire(i) ==
  /\ pc[i] = "ready" /\ generation \in invalid
  /\ pc' = [pc EXCEPT ![i] = "waiting"]
  /\ workers' = IF workers = {} THEN {i} ELSE workers
  /\ UNCHANGED <<generation, invalid, used, sends, read, policy>>

Finish(ok) ==
  /\ workers # {}
  /\ workers' = {}
  /\ generation' = IF ok THEN generation + 1 ELSE generation
  /\ pc' = [i \in Callers |-> IF pc[i] = "waiting"
            THEN (IF ok THEN "ready" ELSE "failed") ELSE pc[i]]
  /\ UNCHANGED <<invalid, used, sends, read, policy>>

Dispatch(i) ==
  /\ pc[i] = "ready" /\ generation \notin invalid
  /\ used' = [used EXCEPT ![i] = generation]
  /\ sends' = [sends EXCEPT ![i] = @ + 1]
  /\ pc' = [pc EXCEPT ![i] = "sent"]
  /\ UNCHANGED <<generation, workers, invalid, read, policy>>

Reject(i) ==
  /\ pc[i] = "sent"
  /\ invalid' = invalid \cup {used[i]}
  /\ LET retry == policy = "always" \/ (policy = "read-only" /\ read[i])
     IN pc' = [pc EXCEPT ![i] = IF retry /\ sends[i] = 1 THEN "ready" ELSE "failed"]
  /\ UNCHANGED <<generation, workers, used, sends, read, policy>>

End(i, result) ==
  /\ IF result = "cancelled" THEN pc[i] \in {"ready","waiting","sent"}
     ELSE pc[i] = "sent"
  /\ pc' = [pc EXCEPT ![i] = result]
  /\ UNCHANGED <<workers, generation, invalid, used, sends, read, policy>>

Terminal(i) == pc[i] \in {"failed","done","timeout","cancelled"}
Next ==
  \/ \E ok \in BOOLEAN : Finish(ok)
  \/ \E i \in Callers : Acquire(i) \/ Dispatch(i) \/ Reject(i)
       \/ \E r \in {"done","timeout","cancelled"} : End(i,r)
  \/ /\ workers = {} /\ \A i \in Callers : Terminal(i)
     /\ UNCHANGED vars

SingleFlight == Cardinality(workers) <= 1
ReplayBound == \A i \in Callers : sends[i] <=
  (IF policy = "never" \/ (policy = "read-only" /\ ~read[i]) THEN 1 ELSE 2)
Wakeup == \A i \in Callers : pc[i] = "waiting" => workers # {}
Stable == [][\A i \in Callers : Terminal(i) => UNCHANGED <<pc[i],sends[i]>>]_vars
Fresh == [][generation \notin invalid /\ generation \in invalid' =>
             \E i \in Callers : pc[i] = "sent" /\ used[i] = generation /\ pc'[i] # "sent"]_vars
=====================================================================
