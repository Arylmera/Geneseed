# {{SKILL}}: rule — review flow

**Review flow** (on request, or when a `trial until:` date has passed): for each rule
due, ask whether it actually fired since adoption — graduate it (drop the trial
marker), demote it back to a {{MEMORY}} fact, or delete it. Same consent gate as
adoption. Two more cases are due at any time:
- **Contradicted.** The user's later words contradict a rule: the rule is the suspect.
  Quote both — its `source:` and the new words — and ask which stands. When the new words
  stand, rewrite the rule as Branch B step 6 says, old text to `user-rules-history.md`.
- **Broken while only read.** A rule nothing checks but reading it, broken twice
  anyway, is Branch B step 1's (Triage) mechanical case: propose the hook or check rather than
  rewording it.
