- **The rule skill is shorter: the curators hold the bulk flows.** The `rule-curator` agent now
  handles a rule the user's later words contradict and a rule broken twice while only read, which
  the rule skill's review side file used to; that file is gone, and the skill keeps the trial review
  and the consent on every change.
- **Memory consolidation moved to the `memory-curator` agent.** The rule skill no longer carries
  the memory consolidation flow or its trigger; "clean up memory" and "consolidate" now route to
  the `memory-curator`, which verifies each fact against the repo, classifies it and applies the
  plan with your consent, as the flow did.
