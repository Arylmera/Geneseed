- **`git update-ref -d` and `git branch -f` now ask like `git branch -D`.** The deletion gate let
  both through for any branch that was not protected, so `git update-ref -d refs/heads/x` or
  `git branch -f x main` could drop commits that no remote and no other branch held. Both now ask
  when the branch holds such a commit.
- **A destructive git command after a `checkout` in the same line now asks.** The deletion gate
  read the repository before the whole command ran, so `git checkout feat && git reset --hard
  main` was judged on the branch it left, and passed. After a `checkout`, `switch` or
  `git worktree` segment, a later segment that the gate judges by reading the repository now asks,
  because the gate cannot verify it. A plain push, `git stash list` and a `cd` are unchanged.
