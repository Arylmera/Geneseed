- **The risk re-score and the OpenCode workflow tool no longer run a repository's fsmonitor
  program.** A repository's own config can name a program in `core.fsmonitor`, and `git diff`,
  `git ls-files` and `git worktree add` run it. Direct mode's re-score on Stop (Claude Code and
  the OpenCode context plugin) and the workflow tool's worktree isolation called git without
  turning it off, so opening such a repository ran its program. Their git calls now pass
  `-c core.fsmonitor=false`, take no optional locks, never prompt, and drop an inherited
  `GIT_DIR`, as the loss gate's calls already did.
