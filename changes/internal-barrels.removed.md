- **Two internal re-export files and one old name are gone.** This matters only to code that
  imports Geneseed's `js/` modules directly; the package exports no `js/` path. Import each name
  from the module that defines it:
  - `js/hosts/settings.mjs` is removed. Its names live in `js/hosts/settings-core.mjs`,
    `settings-opencode.mjs`, `settings-groups.mjs`, `settings-claude.mjs` and
    `settings-antigravity.mjs`; `readJsonc` lives in `js/lib/json.mjs`.
  - `js/hosts/hooks.mjs` is removed. Its names live in `js/hosts/hooks-gate.mjs`,
    `hooks-shell.mjs`, `hooks-git.mjs`, `hooks-rule.mjs` and `hooks-tool.mjs`.
  - `claudeHookGroups` is removed. Use `hookGroups` from `js/hosts/settings-groups.mjs`.
