- **The context gate on Bob, Antigravity and OpenCode.** A whole read of a text file over 20 KB
  is now refused on every host, and the reason names that host's own range keys: `range` on Bob,
  `StartLine` and `EndLine` on Antigravity, `offset` and `limit` on OpenCode. The refusal reaches
  the agent, never you: exit 2 on Bob, a `deny` on Antigravity, the guard plugin on OpenCode V1 and
  V2. The shell note stays on Claude Code and OpenClaude. `--no-context-gate` switches it off on
  every host. Run `geneseed rebuild-all` before you switch it off, because an older hook shim
  refuses the flag.
