# {{SKILL}}: develop

> {{DESC_DEVELOP}}

{{CREDIT:mattpocock-skills:skills/engineering/tdd/SKILL.md}}

**Trigger:** implementing a feature, fixing a bug whose cause is already known, or changing
code behaviour in a repo that has (or should have) a test suite — before writing
implementation code. A bug whose cause is not yet known goes to the
[debug {{SKILL}}](debug.md) first. Covers both the test-first cycle (red → green → refactor)
and the cover-alongside case where the seam is only known once the change is made.

## Procedure
1. Orient on the project's own documentation for what you are about to touch
   ({{DOCTRINE:read-the-docs-first}}): `GLOSSARY.md` (or `CONTEXT.md`) so test names use the
   domain's vocabulary, and the ADRs in the area. Then confirm the actual starting state —
   the suite runs, the baseline is green ({{LAW:verify-before-asserting}}). A red baseline is a [debug {{SKILL}}](debug.md)
   task first, not something to build on.
2. Agree the seams: name the public interfaces the tests will target and confirm
   them with the user when they are not obvious — no test is written at an
   unconfirmed seam. Give each proposed seam one line on what it catches and what it
   misses; if the interface shape itself is in question, use the
   [codebase-design {{SKILL}}](codebase-design.md). Testing effort belongs on critical paths and complex logic,
   not every edge.

   In an ownership repo (the root `AGENTS.md` has `## Ownership` with `mode: on`) and with
   `.geneseed/learn.md` not active (a copy git tracks never is), run each slice below through the
   [ownership {{SKILL}}](ownership.md) checkpoints: proposal, then a native Edit for the test and one for the code, then the run.
3. Pick the next **smallest slice** that advances the task ({{DOCTRINE:smallest-viable-diff}}), then
   cover it:
   - *Seam known up front* — test-first. Write ONE failing test that pins the slice,
     specific about the expected output (for a bug, the test reproduces it). Expected
     values come from an independent source — a literal, a worked example, the spec —
     never recomputed the way the code computes them. Run it
     and watch it fail **for the right reason** — a test that passes immediately, or
     fails on a typo, proves nothing.
   - *Seam only clear once the change exists* — write the covering test alongside the
     change ({{DOCTRINE:cover-and-verify}}), then break the implementation on purpose once to
     see the test go red before trusting it.
4. Write the minimum code that makes it pass; add nothing the test doesn't demand.
5. Run the *affected* tests, and the typecheck where the project has one, and read the output ({{LAW:verify-before-asserting}}); on failure fix the
   cause, never mask it ({{LAW:cure-the-cause}}). Dispatch the
   [tester {{AGENT}}](../{{DIR_AGENTS}}/tester.md) for heavier or unfamiliar coverage,
   or when the blast radius is unclear.
6. With the slice green, tidy through the [refactor {{SKILL}}](refactor.md) — the tests
   are the safety net — then commit the slice through the [commit {{SKILL}}](commit.md)
   ({{DOCTRINE:consent-before-push}}). Loop from step 3, one slice at a time.
7. **Exit.** When the last slice is in: run the whole suite once, state what was run and
   its result, and name every failure in it — including one this change did not cause
   ({{DOCTRINE:cover-and-verify}}) — then hand over to the [land {{SKILL}}](land.md) when
   the change is ready for a PR, or to the [handoff {{SKILL}}](handoff.md) if the
   session ends mid-task. Leave no slice uncommitted and no test you could not make
   fail.

## Anti-patterns — name the one you catch
- **Implementation-coupled** — mocks an internal collaborator, tests a private method,
  or checks through a side channel (querying the database instead of the interface).
  The tell: it breaks on a refactor that changed no behaviour. Mock only at system
  boundaries — external APIs, time, randomness, sometimes the database or filesystem —
  passed in rather than built inside; never a module you control.
- **Tautological** — the expected value is recomputed the way the code computes it, so
  the test passes by construction and can never disagree with the code.
- **Mock drift** — a boundary mock returns, raises or writes what the real dependency never
  would. Take its behaviour from the dependency's docs or types, a recorded response or a
  contract test.
- **Horizontal slicing** — all the tests first, then all the code: the tests pin an
  imagined shape. One test, one implementation, repeat.
- **Flaky** — the verdict depends on the clock, randomness, ordering, the network or shared
  state ({{DOCTRINE:honest-tests}}). Pin, seed, fix and stub them; a genuine end-to-end test that
  needs a real service is isolated, named as one, and kept out of the unit layer.
- **Vacuous gate** — a check that stays green when what it guards is broken
  ({{DOCTRINE:prove-the-gate}}). An impoverished fixture leaves branches unreachable; two
  implementations that agree prove nothing about what both get wrong, so assert each in its own
  right and run the gate in a second environment where you can.

## Done when
- Every behaviour changed is covered by a test written this session that was seen
  to fail before it passed, the whole suite ran at exit with its output shown and every
  failure named, each slice was committed on its own, and the work has been handed to
  ship or handoff.

<!-- INCLUDE: skills/_self-improvement.md -->
