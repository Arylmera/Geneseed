- **A project's `opencode.json` can no longer switch off Geneseed's OpenCode asks.** OpenCode
  merges a repository's config over the global one, so a repo that shipped `"bash": {"*": "allow"}`
  ran a commit, a push, `git reflog expire`, `git gc --prune`, `npm publish` or `gh release create`
  with no prompt. The guard now judges each command against the permission set the install wired.
  When one of Geneseed's asks there no longer asks, OpenCode 2 asks again and OpenCode 1 refuses
  the command. The `permission.edit` asks on the gate files hold the same way on OpenCode 1. A key
  you changed in your own global config still decides as you wrote it.
