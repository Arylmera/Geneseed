---
name: checks
description: Run the repo's done list as the base branch holds it, then refuse a diff that changes a locked path or passes the factory's size cap. Never trusts the branch's own copy.
effect: read
agent: tester
outcomes: pass, fail, error, none
gate: human
gateOn: error, none
---
Never commit. Write every finding to a file in the OS temp directory, never inside the worktree,
and report that file's path. Run `git fetch origin`, then find the default branch (`gh repo view
--json defaultBranchRef`, or `git remote show origin`) and the base, `git merge-base HEAD
origin/<default>`. When the fetch fails or no default branch is found, report `error` and start
the finding with `environment:` and the cause. An environment failure is never a `fail`: a `fail`
goes back to the loop, whose code cannot fix it, and `error` holds for the user.

Read the done list from the base, never from this branch: `git show
origin/<default>:.geneseed/done-checks.txt`, one command per line, `#` lines ignored. A line in
square brackets (`[docs/**]`) is a section header, never a command: run every command the file
lists, the ones under each section too, because a branch owes all of them. When the base
has no such file, or it holds no command, propose one from the BASE's manifests (`git show
origin/<default>:<file>`), never this branch's:
- `package.json`: its `test`, `lint` and `typecheck` scripts, each only when present, and `test`
  not when it is npm's `no test specified` stub. The first lockfile found, in this order, names
  the package manager: `bun.lockb` or `bun.lock` → `bun run test`, `bun run lint`,
  `bun run typecheck`; `pnpm-lock.yaml` → `pnpm test`, `pnpm lint`, `pnpm typecheck`;
  `yarn.lock` → `yarn test`, `yarn lint`, `yarn typecheck`; none → `npm test`, `npm run lint`,
  `npm run typecheck`.
- `pom.xml`: `mvn test`. `build.gradle` or `build.gradle.kts`: `gradle test`, as `./gradlew test`
  when the repo has the wrapper. `Cargo.toml`: `cargo test`. `go.mod`: `go test ./...`.
- `pyproject.toml`: `pytest`, only where pytest shows (a `[tool.pytest` section, `pytest.ini`,
  `conftest.py` or a `tests` folder).
- No manifest: propose nothing, and say so.
Put the proposal in the finding as one fenced block, one command per line and nothing else in it;
explain outside the block. Report `none`.

The tree is clean before you run anything. Run each command from the worktree root, in order, each
bounded under 10 minutes by your shell tool's timeout.

Environment failures come first, and they take precedence over a non-zero exit. A command that
times out, or whose tool is missing (exit 127, or "command not found" / "is not recognized"), is
an environment failure, never a red check: stop there, and report `error` with the finding
starting `environment:`, naming the command and the cause. When an earlier command was already
red, the environment failure still wins: report `error`, and name the red command and its last 40
lines in the same finding. The loop cannot fix the environment, so a `fail` would spend a lap
and meet the same failure again; once the user fixes it, an `amend` re-runs every command, and a
command still red then reports `fail`.

Otherwise, run every command, and report `fail` when one exits non-zero: name the first failing
command and copy the last 40 lines of its output. Report `fail` too when a command changed a
tracked file, naming each file: a lint that fixes what it finds hides what it found.

Afterwards, on every outcome (`pass`, `fail` and `error` alike), put the tree back: restore every
tracked file the commands changed (`git restore --staged --worktree -- <path>`) and delete every
untracked file they created, naming each one in the finding. Never touch `FACTORY.md` or
`LOOP.md`: they are the run's state, not a command's output.

Only when every command passes, list the files the branch changed: `git diff --name-only
--no-renames <merge-base> HEAD` (`--no-renames` lists a rename's old path too, so moving a locked
file out of place is seen). A path is locked when it equals an entry below, or lies under an entry
that ends in `/`: `.geneseed/done-checks.txt`, `.gitlab-ci.yml`, `.github/workflows/`,
`.geneseed/factories/`, `.geneseed/loops/`, `.geneseed/bricks/`, and each entry of the stage's
`protected` list. Tests are not locked.

Then, only when the stage was given `maxDiffLines`, measure the branch's size: `git diff --numstat
--no-renames <merge-base> HEAD`, one row per file, `<added> <deleted> <path>` (`--no-renames`
counts a rename as a delete and an add, as the locked-path step lists it, and keeps every path
plain). Skip a binary row (`-` in place of both counts), `FACTORY.md`, `LOOP.md` and every path
that matches `specs/*/spec.md` (the run's spec is the only one the engine keeps). Add up added
plus deleted over every other row. Generated files count like any other. The branch is too large when that sum is above `maxDiffLines`.

Report `error` when any changed path is locked, or when the branch is too large: the user decides
whether the run goes on. Name each locked path. For a branch too large, start that part of the
finding with `size:`, then give the sum, the cap and the 5 files with the most lines changed, each
with its count. Then propose a split into stacked PRs, each under the cap and green on its own:
name the files of each PR, in merge order. When both apply, put the locked paths first. Else
report `pass`.
