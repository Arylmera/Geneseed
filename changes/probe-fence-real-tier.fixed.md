- **The skill-trigger probe can no longer write into your real memory store, and a repeat would be caught.**
  On 2026-12-09 an OpenCode run of `tests/skill_triggers.mjs` wrote five invented facts into
  `~/.config/geneseed/memory`. Every probe session now gets its memory store, tier and shim home in
  the sandbox, with usage off. Claude sessions run with all hooks off, `--ambient` included.
  OpenCode drops any `plugin` entry, and refuses `--ambient`, where its learn plugin cannot be
  turned off. The probe fails if the real tier gains a memory fact or a gate-log line during its
  run. `node tests/shim_intact.mjs --start` records the same baseline for the suite.
