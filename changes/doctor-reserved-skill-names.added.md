- **The doctor refuses a skill name a host keeps for itself.** Claude Code's skills page says that
  for a skill named `ship`, `ship-local` or `steward`, "Where `/ship` is available, the bundled
  `/ship` or `/steward`. Claude Code doesn't load yours". The doctor now holds one table of such
  names per host (Claude Code, OpenClaude, OpenCode, Bob, Antigravity), each with its source and
  read date, and fails when a shipped skill or alias takes one. Built-ins that a skill of the same
  name replaces, such as `/debug` and `/loop`, are not reserved.
