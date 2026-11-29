- **`doctor` and `geneseed scorecard --svg` score only the files git tracks.** Before, a
  git-ignored folder counted: old script copies under `notebook/` raised
  `testing.code_duplication` from 6 % to 12 % and failed doctor on that checkout alone, while
  CI's clean checkout stayed green. The set comes from git's index, with no spawn. The text and
  `--json` readings still walk the whole folder, as upstream does.
