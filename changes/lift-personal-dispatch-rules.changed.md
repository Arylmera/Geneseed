- **Every background agent is watched the same way, not only a pipeline crew.** The
  parallel-agents Rite's step 4 now holds the whole watch: a result without proof is acted on
  at once, the host's end-of-agent notification is the only timer, and an agent silent for
  15 minutes with no live child process is pinged once, then taken over. It also states that
  any agent that dispatches its own agents holds every member's result before it ends. The
  pipeline Rite and Foreman mode point there instead of keeping their own copy.
- **Side sessions follow the dispatched-worker rule.** Consent Before Push and the commit Rite
  now name a side session (a session another session started) beside a dispatched worker,
  crew or slice: it commits and merges only in its own worktree and never pushes.
