- **OpenClaude gets a 20 000-character session budget, and `GENESEED_CONTEXT_BUDGET` can lower
  it.** OpenClaude keeps a SessionStart and SubagentStart hook output whole (0.39.0 source), but the
  hook cut its payload at Claude Code's 9 000, so the shared `user-rules.md`, the profile and the
  memory map were cut. The budget is now one table per host: 9 000 for Claude Code, Bob and
  Antigravity, 20 000 for OpenClaude. `GENESEED_CONTEXT_BUDGET` (characters) lowers a host's budget
  and never raises it.
