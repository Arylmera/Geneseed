- **Bob: the global rules file points at its stores by absolute path.** `~/.bob/rules/geneseed.md`
  named the stores as `../memory/`, `../skills/` and so on. Bob gives the model a rule file's
  name and content but not its folder (bob-code 2.2.3 `dist/extension.js`, read, not run), so the
  model resolved `../` from the workspace and found nothing. A global emit now writes the
  absolute path of each store, with forward slashes, as a code span. A project install keeps its
  relative `.bob/…` pointers, which Bob resolves from the workspace root as intended.
