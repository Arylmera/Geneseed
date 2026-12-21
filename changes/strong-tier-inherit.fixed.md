- **Strong agents keep your session model on Claude Code when `CLAUDE_CODE_SUBAGENT_MODEL` is set.**
  With `--tiers auto`, `architect`, `performance`, `reviewer` and `security` had no `model` line, and
  Claude Code gives such an agent that variable's model first. They now get `model: inherit`, and so
  does a tier your `tiers` map empties. Rebuild the install to apply it.
