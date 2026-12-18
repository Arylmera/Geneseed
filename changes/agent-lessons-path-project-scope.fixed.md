- **Agents in a project install now read the lessons the learn hook writes.** A project emit for
  Claude Code, OpenClaude, Bob or Antigravity told each agent to read `memory/agents/<name>.md`,
  while the learn hook wrote to `.claude/memory/agents/` (or `.openclaude/`, `.bob/`, `.agents/`),
  so per-agent lessons were never read. The agents and the rule skill now name the layer's store.
  An OpenCode project whose bundle sits in a subfolder (`--out <root>/Harness`) gets the same fix.
  Global installs were already right.
