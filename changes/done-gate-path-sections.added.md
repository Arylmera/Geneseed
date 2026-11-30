- **The done list takes path sections.** In `.geneseed/done-checks.txt`, a `[glob …]` line opens a
  section. An edit whose path matches one of its globs owes the checks listed under it instead of
  the plain ones, and an empty section owes nothing, for a git-ignored folder such as
  `[notebook/**]`. Each check is owed from the last edit that owes it, so a docs edit after a green
  suite owes only the docs checks. The session line names each section. On this repo's
  transcripts, 77% of the blocks that no check followed came from turns that edited only `docs/`
  or `notebook/`.
