- **A publish, a release and an admin merge now ask first.** `npm publish` (and the `np` tool),
  `gh release create` and `gh pr merge --admin` ran with no prompt, although Deletion Is Deliberate
  counts an outward-facing act as irreversible. They now ask on Claude Code and OpenClaude, force
  an ask on Antigravity, and ask on OpenCode through new `permission.bash` keys; behind a wrapper
  such as `env FOO=1`, OpenCode 1 refuses them and OpenCode 2 asks. Bob has no ask, so it blocks a
  publish and a release ("do it outside Bob") and only warns on an admin merge. A plain
  `gh pr merge`, `gh pr create`, `npm publish --dry-run`, `npm pack` and a feature-branch push stay
  free on every host.
