- `ARCHITECTURE.md` now lists the module boundaries and what holds each one: `js/lib/` is a leaf
  (by convention), there are no runtime npm dependencies, the generator does not spawn, and the
  OpenCode plugins stay standalone. The C4 table in `docs/architecture.md` no longer says a test
  bans plugin imports from `js/`. No test does that: the test only holds the copied helpers
  identical.
