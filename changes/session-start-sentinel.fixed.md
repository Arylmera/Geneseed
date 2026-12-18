- **A session with nothing to inject no longer makes the agent re-read its harness files.** The
  instruction file tells the agent to read its session files itself when no `=== SESSION FILES`
  block is in its context. A healthy install whose files are all seeds, or imported by
  `CLAUDE.md`, printed no block, often nothing at all, so the agent re-read up to six files. The
  session-start hook and the OpenCode context plugin now print one fixed line in place of the
  block, `=== SESSION FILES — none to inject: each is a seed, absent, or loaded another way ===`,
  and the instruction file says to skip the reads on that line. It also says that a dispatched
  agent skips them.
