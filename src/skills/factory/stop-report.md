# {{SKILL}}: factory — the stop report

On `$stop`: the engine hands out no stage after a stop, so have the `docs` {{AGENT}} write the
run report the `retro` brick would: the stop `reason` first, then the work item, the PR URL if
any, every stage with its outcome and each rework with its reason, read from `FACTORY.md` and
the loops' notes. Run `geneseed factory report` first and hand its JSON to that {{AGENT}}: the
report's table (stage, runs, reworks, work time, tokens) and its waiting time are those
numbers, copied, and a `null` is written `unknown`. A closed loop's notes left with its `LOOP.md`: read each from git as the
`retro` brick says (`git log --format=%H --diff-filter=D <merge-base>..HEAD -- LOOP.md`, then
`git show <commit>^:LOOP.md`); a stopped loop's `LOOP.md` is still at the root. It goes to `.geneseed/factory-runs/<slug>.md`, or to the OS temp directory
when `git check-ignore -q <that path>` exits non-zero. No tracked file changes, no commit; only
a lesson that holds beyond this run goes into memory, one entry. Leave the branch and
`FACTORY.md` as they are.
