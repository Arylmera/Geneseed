- **Claude Code sub-agents that load `CLAUDE.md` no longer get the user rules twice.** The
  `SubagentStart` hook printed every `user-rules.md` layer to each sub-agent, also the layers
  `CLAUDE.md` already imports, and the copy was cut at the budget. It now leaves out the imported
  layers for the built-in `general-purpose`, `claude`, `statusline-setup` and `claude-code-guide`
  agents, keyed on the payload's `agent_type`. Explore, Plan, web-fetch, custom agents and a
  payload with no type still get every layer. On a global install with an 11 KB tier, a
  general-purpose start fell from 8 636 B of cut rules to nothing.
