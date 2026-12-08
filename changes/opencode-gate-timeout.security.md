- **The OpenCode guard no longer lets a write through when a check hangs or crashes.** OpenCode
  bounds no plugin hook, so a check waiting on a host call that never answered held the tool call
  for ever, and an error outside the checks let the call run on OpenCode 2. Each check now has
  `GENESEED_GATE_TIMEOUT_S` (10 s by default). A write or a shell call that no check could judge is
  refused, and the refusal names the check and the setting to raise. A read still runs. On OpenCode 2
  with its permission prompt, OpenCode's own edit tools and shell are asked about instead.
