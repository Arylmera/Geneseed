- **A factory can cap the size of its pull request.** Set `maxDiffLines` (a positive integer) in a
  factory, and `checks` adds up the lines the branch adds and deletes against the base, leaving
  out binary files, the engine's files and the run's spec. Above the cap it holds the run with a
  `size:` finding: the total, the cap, the five largest files and a proposed split into stacked
  PRs. `ok` goes on, `no` stops. No shipped factory sets a cap, and generated files count.
