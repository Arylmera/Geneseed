- **The outbound gate now reads pnpm, yarn and `gh api` releases.** `pnpm publish`, `yarn publish`,
  `yarn npm publish` and a `gh api` POST to a repository's `releases` passed every host's gate. They
  now ask on Claude Code, OpenClaude and Antigravity, and block on Bob. On OpenCode the plain pnpm
  and yarn forms get `permission.bash` ask keys, as `npm publish` has; a `gh api` release, which no
  key can read, asks on OpenCode 2 and is refused on OpenCode 1. A `--dry-run` of `pnpm publish` or
  `yarn npm publish` and a `gh api` GET still pass. `bash -c` and an npm script stay unread.
