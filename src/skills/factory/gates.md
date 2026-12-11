# {{SKILL}}: factory — the gated outcomes

Read when `next` returns `{awaiting}` for one of these outcomes. The rules of `{awaiting}` in the
{{SKILL}} body still hold: show the user the stage, its outcome and its note, end the run, and pass
their words with `decide --note-file`, never on the command line.

- `intake` **`needs-info`**: show the user its numbered questions. Their answers go back as
  `amend`, with the note file holding their answers; `ok` goes on with the assumptions intake
  wrote.
- `intake` **`reject`**: intake refuses the item: already done, a duplicate, or against a rule
  the project states. Show the user the reason and its evidence. `ok` accepts the refusal and
  stops the run; `amend` re-runs intake with the user's reason to build it, in the note file;
  `no` stops the run too. Never post on the issue, and in a queue go on to the next pick.
- `checks` **`error`**: every check passed, but the branch changed a locked path (the done
  list, CI config, a factory, loop or brick), or its diff is past the size cap. Show each locked
  path. `ok` lets the change through; the run report names it.
  A part that starts `size:` means the branch changed more lines than the factory's
  `maxDiffLines`: show the total, the cap, the largest files and the proposed split. `ok` lets
  the branch through as one PR; to split it, the user answers `no` and opens the stacked PRs.
  `amend` meets the same error unless the diff shrank, so split or `ok` are the real answers.
  When the finding starts `environment:` (a failed fetch, no default branch, a timeout, a
  missing tool), show the cause instead: the loop cannot fix it. Once the user has fixed it,
  `amend` runs `checks` again; `no` stops; `ok` goes on without the done list.
- `merge-gate` **`none`**: the repo runs no CI on the PR, or, when the finding starts
  `environment:`, no verdict could be read (CI pending at the bound, `gh`/`glab` missing or
  failing). `ok` goes on to `retro`, `amend` waits again, `no` stops.
- `checks` **`none`**: the base has no done list (or an empty one), and the note is the one
  `checks` proposes, or says no manifest gave one. On the user's yes, land it on the base by a
  PR of its own, never from this worktree and never by a push to `<default>`:
  `git worktree add ../<repo>-done-list-<slug> -b geneseed/done-list-<slug> origin/<default>`,
  write `.geneseed/done-checks.txt` there holding exactly the lines of the finding's fenced
  block, stage that file alone, commit, push that worktree's own branch
  (`git push -u origin HEAD:geneseed/done-list-<slug>`), and open a PR to `<default>`
  (`gh pr create --base <default>`, or `glab mr create --target-branch <default>`; each asks).
  Give the user the PR's URL: they merge it. Remove that worktree once the PR is merged.
  When the branch or the worktree already exists (a re-run with the same slug), create
  nothing and overwrite nothing: report it to the user with that worktree's path and the
  branch's state (`git log -1 geneseed/done-list-<slug>`), and let them reuse, merge or
  remove it. When the remote already has `geneseed/done-list-<slug>` but this clone has no
  such branch (`git ls-remote --exit-code --heads origin geneseed/done-list-<slug>` exits 0
  before the push), the push is refused: push nothing and overwrite nothing, and report it to
  the user with that worktree's path and the remote branch's name, so they decide whether to
  reuse, merge or delete it. When `gh` or `glab` is missing or fails at the PR step, the branch is pushed
  already: report it to the user with that worktree's path and the branch name, so they open
  the PR themselves. `ok`
  waits until the file is on the base: answer `decide --verdict ok` only then, and `checks`
  runs again against it. If it is not to be landed, `no`.
