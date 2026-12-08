- **Bob: the global hooks no longer stand down when the project's hooks are switched off.** Beside
  a Bob project install, the global `context`, `learn` and `activity` hooks stand down. Bob also
  has a per-workspace switch, `"disableWorkspaceHooks": true` in `.bob/settings.json`, that runs
  the global hooks only (bob-code 2.2.3 `dist/extension.js`, read, not run). With it set, the
  session got no Geneseed context at all. The global hooks now keep running there. In a folder
  that is not trusted, Bob runs no hooks and loads no rules, global ones included, so Geneseed
  cannot change that case. Bob Shell's trust handling is not verified.
