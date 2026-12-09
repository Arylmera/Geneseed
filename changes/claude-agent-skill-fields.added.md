- **Claude Code agents get a turn cap, the developer gets the develop skill, and two skills run
  forked.** Every agent carries `maxTurns` (200 for a read-only agent, 800 for one that writes),
  a guard against a looping agent set about twice over the longest runs measured. The developer
  agent preloads the develop skill while it ships. `research` and `token-report` run in a forked
  context (`context: fork`), so their long output stays out of the main conversation. OpenClaude
  gets the same keys; OpenCode, Bob and Antigravity get none of them.
