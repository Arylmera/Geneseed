- **Bob: the project rules stub no longer claims to hide the global preamble.** With a global
  and a project Bob install, `.bob/rules/geneseed.md` was meant to shadow
  `~/.bob/rules/geneseed.md` by filename. Bob's rule loader (bob-code 2.2.3 `dist/extension.js`,
  read, not run) loads the global and the workspace rules as two lists with no filename dedup,
  so both preambles loaded and the model got no word on which applied. The stub now tells the
  model to ignore the global rules file and follow the repo-root `AGENTS.md`. Both copies still
  load (about 35 KB twice): no project file can stop the global one, so that cost is a limit of
  the host. The Bob adapter page and the host matrix now say so.
