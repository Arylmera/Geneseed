- **Antigravity asks once, not twice, beside a project install.** With a global and a project
  install, agy runs both `hooks.json` files, so one tool call raised two prompts. The global
  `tool-gate` now leaves the call to the project's, but only when the project's `hooks.json` is
  untracked or git-ignored, its command runs this machine's hook runner with the project's own
  `--root`, and it switches none of the secrets, deletion, root-scan and External Gate checks off.
  In every other case the global keeps judging.
