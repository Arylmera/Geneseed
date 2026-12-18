- **An Antigravity gate that cannot start now refuses the call instead of letting it through.**
  Antigravity's hooks page says a user or workspace hook that is missing, exits non-zero, times out
  or prints invalid JSON is ignored, `PreToolUse` included, so a moved Node or a deleted hook shim
  left every tool call unjudged. The emitted `PreToolUse` command now ends in a shell tail that
  prints a `deny` when the gate does not start (`echo` under `cmd` on Windows, `printf` under `sh`),
  every handler in `hooks.json` states its `timeout` (15 s on the gate, 5 s on `context`, 60 s on
  `learn`), and `geneseed doctor` names a shim, Node or entry path in an installed `hooks.json`
  that no longer exists. Run `geneseed rebuild-all` to re-emit an existing Antigravity install.
