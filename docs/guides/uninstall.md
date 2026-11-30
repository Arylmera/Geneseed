---
group: guides
order: 28
title: "Uninstall"
kind: "concept"
section: "Keep it running"
description: "Remove an install, and what stays behind."
---
`geneseed uninstall` removes one install at a time. It deletes only what Geneseed wrote and keeps anything you would not be able to rebuild.

## Remove an install

```
geneseed uninstall                          # the project install in this folder, else the one global install
geneseed uninstall --target /path/to/repo   # a project install
geneseed uninstall --target ~/.claude       # a global install: pass its config directory
```

Without `--target`, the command picks the project install in the current folder if there is one, and the one global install on the machine otherwise, whatever its host. With several global installs it refuses (exit code 2) and prints the `--target` command for each. It prints what it will remove and asks before going on. Pass `--yes` to skip the question. In a shell without an interactive terminal, `--yes` is required: without it, the command refuses and exits 1.

To see where each install lives, run `geneseed status`. The web console's **Installs** page can also uninstall.

## What it removes

Each install keeps a manifest, a list of the files Geneseed wrote. **Uninstall deletes exactly those files and nothing else**, then removes any folders they leave empty. A file of yours that sits in the same folder stays.

- **OpenCode global:** `AGENT.md`, Geneseed's managed block in `AGENTS.md`, `agents/`, `skills/`, `plugins/`, the marker files, and the `instructions` entry in `opencode.json`.
- **OpenCode per repo:** `AGENT.md`, `.opencode/`, `laws/`, `agents/`, `skills/`, and the `instructions` entry in `opencode.json`.
- **Claude Code, Bob, OpenClaude:** `agents/`, `skills/`, the marker files, Geneseed's managed block in the instructions file (`CLAUDE.md` or `AGENTS.md`), and Geneseed's own hooks and exclusions in `settings.json`. Your own settings keys and hooks stay.
- **Antigravity:** `agents/`, `skills/`, the `rules/geneseed-<n>.md` files, the marker files, Geneseed's managed block in `AGENTS.md` (under `.agents/` per repo), and the `"geneseed"` entry in `hooks.json`. Your own hooks stay.

**A file Geneseed wrote that you have since edited is kept.** The manifest records each file's fingerprint, so uninstall can tell your edit apart from Geneseed's copy. It leaves the edited file in place, names it (`kept 1 file(s) you edited: ...`), and finishes the uninstall anyway: the file is yours now, and no later rebuild touches it. To delete edited files too, pass `--force`. Changing only the line endings, as a git checkout on another system does, is not an edit.

It also removes the install's row from the registry of installs. Start a new session in your tool afterwards so it stops loading the old files.

## What it keeps

- **`memory/` and `notebook/`.** These are never deleted. `--archive-memory` moves both aside, into sibling `archived-memory/<timestamp>/` and `archived-notebook/<timestamp>/` folders, instead of leaving them in place. Even then they are moved, not deleted.
- **The shared tier, `~/.config/geneseed/`.** Uninstall never touches it, whatever `--archive-memory` says, and it prints where the tier lives. Your rules, profile, memory and wiki manifest stay there. Delete the folder yourself if you want them gone.
- **`geneseed-wiki.jsonc`** (or `wiki.jsonc`, its name before the rename), **`context.json`** and the **`improvements/`** folder. None of these are in the manifest.
- **Other installs.** Removing the global install does not touch any project install. Uninstall lists the project installs that remain, each with the command that removes it. If a repo carries installs for several hosts, uninstall removes one and tells you to run it again for the next.

## The hook shim

Claude Code, Bob, OpenClaude and Antigravity hooks all run through one shared file, the hook shim at `~/.geneseed/bin/geneseed-hook` (or under `$GENESEED_HOME`). Uninstalling an install removes that install's hooks but leaves the shim, because other installs may still use it. Once no install is left, you can delete the `~/.geneseed` folder yourself.

## Remove the `geneseed` command

The commands themselves are removed separately:

```
npm uninstall -g geneseed     # installed from npm
```

From a clone, `geneseed unlink` removes the launcher that `geneseed link` put on your `PATH` (see [Run geneseed from anywhere](run-anywhere.md)). Then delete the clone folder.

If the web console starts at login, remove that login item too. Do this before you delete the clone. If Settings wrote it, use **Remove** on the **Start at login** row. If you wrote it yourself, delete the file. Uninstall never removes it (see [Start the web console at login](autostart.md)).
