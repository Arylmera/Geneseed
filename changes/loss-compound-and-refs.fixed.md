- **`git update-ref -d` and `git branch -f` now ask like `git branch -D`.** The deletion gate let
  both through for any branch that was not protected, so `git update-ref -d refs/heads/x` or
  `git branch -f x main` could drop commits that no remote and no other branch held. Both now ask
  when the branch holds such a commit.
