- **`doctor` and `geneseed scorecard --svg` score only the files git tracks.** Before, a
  git-ignored folder counted: old script copies under `notebook/` raised
  `testing.code_duplication` from 6 % to 12 % and failed doctor on that checkout alone, while
  CI's clean checkout stayed green. The set comes from git's index, with no spawn. The text and
  `--json` readings still walk the whole folder, as upstream does. For doctor and the card, every read
  follows the tracked set: the file list, directories, `package.json` and the CI configs. On
  Windows a name matches whatever its case, as git does.
