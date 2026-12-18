- **The done gate says why each owed check did not count.** Its one bounce ended unproven in 18 of
  21 cases, because it named only the checks. The block, the warning at the end of a turn,
  Antigravity's `continue` reason and OpenCode 1's reminder now give each check's reason: it ran
  before the last edit, its exit code was masked (`; echo`), it was piped, it ran with a flag that
  skips the tests, it ran and failed, it never ran, or it still runs in the background. The gate
  ledger line records the reasons as `why` classes. A stop with at least one owed check still
  running in the background now ends as `done-gate-pending`, where every owed check had to be
  pending before; the continuation that the run's notification starts judges them all.
