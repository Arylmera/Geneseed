- **A `-global` emit refuses `--out` instead of writing your real config directory.** `geneseed
  build --emit <host>-global --out <dir>` looked like a preview into `<dir>`, but it rewrote the
  host's real config directory (`~/.claude`, `~/.openclaude`, …). It now exits 2, writes nothing,
  and names `--config-dir <dir>`, the flag that moves a `-global` emit. `--target` is refused the
  same way. If you passed `--out` to a `-global` emit to name an old bundle whose `memory/` and
  `notebook/` it should copy in, use the new `--legacy-bundle <dir>`. Without it the emit reads
  `Harness` in the current folder, as before. `upgrade` passes the new flag for you.
