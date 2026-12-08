- **`geneseed --help` groups the commands, and hides the retired ones.** The listing has four
  groups: daily, install and update, maintenance, advanced. `update`, `bootstrap` and `tui` still
  run but are no longer listed; `update` is an alias of `upgrade`.
- **`--exclude-rules` takes rule ids.** `--exclude-rules one-writer-per-file` excludes the same
  rule as `"process 7"`, and an id stays right when rules move. The install still records the
  address. A stored `excludeRules` in `harness.config.json` takes ids too. A law's id is refused,
  because laws cannot be excluded.
- **`--trust` help says what it sets.** It is the loop and factory default preset, and also the
  ceilings the Direct mode scores each edit against.
- **`status` and `version` print an absolute `upgrade` command.** An install that differs from
  the source names this node and this checkout's CLI entry, both absolute, in place of the
  relative `./geneseed update`.
- **The `scorecard` help no longer types a check count.**
