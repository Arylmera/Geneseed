---
group: guides
order: 9
title: "Install without the wizard"
kind: "concept"
section: "Install"
description: "The build command to run in a script, a CI job, or a shell with no terminal."
---
`setup --profile <name>` needs no terminal. It installs a named profile (Shipped, from `profiles/`, or Personal, from `~/.config/geneseed/profiles/`) globally into each AI coding tool the profile lists and finds, with no question, and exits 1 when a build or the doctor fails. A profile with `"login": false` skips the login item and the console, which is what a server or a CI job wants. See [Install profiles](../reference/profiles.md).

```
geneseed setup --profile starter
```

The wizard, plain `setup`, needs an interactive terminal. In a script, a CI job, or any shell without one, it stops with exit code 1 and prints the build command to run instead:

```
geneseed build --emit opencode-global --theme neutral
```

`geneseed build` takes the same flags as the generator `geneseed-build`. `--emit` picks the host and its scope: `files`, `opencode`, `opencode-global`, `claude`, `claude-global`, `bob`, `bob-global`, `openclaude`, `openclaude-global`, `antigravity` or `antigravity-global`. A `-global` emit writes into the tool's own config directory, or into the directory you name with `--config-dir <dir>`. It refuses `--out` (and its alias `--target`) and writes nothing, because it never writes there. `--legacy-bundle <dir>` names an old bundle folder: the first `-global` emit copies its `memory/` and `notebook/` into the empty stores of the config directory (default: `Harness` in the current folder). A project emit writes into the repo you name with `--out <repo> --root <repo>`. All the other flags (`--theme`, `--footprint`, `--posture`, `--mode`, `--trust`, `--doctrines`, `--exclude-rules`) are covered in [Choose your setup](choose-your-setup.md) and the two pages after it. `--exclude-skills` leaves skills you never use out of the install; see [Exclusions](../concepts/exclusions.md). `--kits <kit>` switches on an opt-in kit, and `--kits none` switches every kit off; see [Kits](../concepts/kits.md). `--context-window 1m` builds a Claude Code install for a 1M-token model (the default is `200k`); see [the listing budget](../concepts/skills.md#the-listing-budget-on-claude-code). `--tiers auto` (default `off`) routes sub-agents to cheaper models by tier on Claude Code; see [Model tiers](../concepts/agents.md#model-tiers). `--learn off|light|standard|session` (default `light`) records which model memory learning uses; the hosts start reading it in later changes.

To test a build before writing anything, use `geneseed validate` with the same flags. See [Verify](verify.md).

---

**Next:** [Choose your setup](choose-your-setup.md) · [Install](install.md)
