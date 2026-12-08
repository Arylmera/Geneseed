- **A write to a key, credential or git hook file now asks on every host.** Only the OpenCode
  guard refused a key path by name, and its list missed `.git/hooks/`, `.netrc`, `.kube/config`,
  `.docker/config.json`, `.gnupg/` and `.config/gh/hosts.yml`. One list now serves every host: a
  write to `~/.ssh/` (`authorized_keys` and every key), `.git/hooks/`, `.netrc`,
  `.git-credentials`, a kube or docker config, `.gnupg/`, the gh hosts file, `.aws/credentials`,
  `.npmrc`, `.pypirc` or a key file asks on Claude Code and OpenClaude, forces an ask on
  Antigravity, blocks on Bob, and is refused by the OpenCode guard, by a write tool or a parsed
  shell write. A read is unchanged, and `.git/config` stays free.
