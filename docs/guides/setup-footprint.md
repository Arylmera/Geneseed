---
group: guides
order: 12
title: "Footprint, loop trust and changing later"
kind: "concept"
section: "Set up"
description: "How much loads every turn, how far a loop goes before it asks, and how to change a choice."
---
Part of [Choose your setup](choose-your-setup.md): the last build-time choices, and how to change any of them once the install exists.

## Footprint: how much loads every turn

Footprint controls how much of the rules text sits inside `AGENT.md`, which is loaded on every turn. It changes the token cost, not which rules apply:

- **lean** *(default)*: each rule appears in a hand-written short form, with a pointer to the full text. The full text ships beside `AGENT.md`, and the agent reads it when a rule's nuance matters.
- **full**: every rule's complete text and rationale is inline. This costs the most tokens. It can help a smaller model, which applies a rule's nuance more reliably when the reasoning is always in front of it.

```
geneseed build --emit opencode-global --footprint full
```

Both footprints install the same agents, skills, hooks and plugins. More in [Footprint](../concepts/footprint.md).

## Loop trust: how far a loop goes before it asks

The `loop` skill, in the [factories kit](../concepts/kits.md), scores every change it validates and stops to ask once the score passes a threshold. `--trust` sets the preset the skill starts a loop with, and the one a factory hands to its loops; the user can still name another one per loop.

`--trust` also sets the per-edit friction of the Direct mode. Before an edit, the agent scores it on the same scale and checks the score against this preset's two ceilings: up to the first it goes ahead silently, up to the second it goes ahead and lists the change under "to review", above it it waits for a plan you approve. The preset is also the one the risk card names, which the gate re-scores at the end of the turn.

- **prudent**: asks early, on anything past a rename.
- **balanced** *(default)*: logic changes and new files pass with a note; API changes and deletions stop.
- **aggressive**: only an architecture-level change stops the loop.

In the always-on instructions it costs one line: the Direct mode's sentence that names the preset and its two ceilings. Off the default, the build adds a `Trust preset:` line, so a rebuild keeps the preset with the kit off too.

```
geneseed build --emit opencode-global --trust prudent
```

## Changing a choice later

You have three ways to change a choice:

- **Re-run the wizard** with `geneseed setup`. It pre-selects what the install already has, so holding Enter cannot widen a set you narrowed on purpose. The wizard does not ask about single rules, but it keeps any rule exclusions already in place.
- **Use the web console** (`geneseed web`). the **Installs** page changes theme, footprint and the rest per install. **Constitution** toggles packs and rules.
- **Run the build yourself.** Watch out: a flag you leave out takes the *generator's* default, not your install's current value. So a build over an existing install that would change a setting you did not pass refuses, names each change, and prints the command that keeps them. `geneseed status --json` prints, for every install, the exact `geneseed build` command that rebuilds it as it is. Start from that command and change the one flag you want. `--reset` returns the settings you left out to their defaults, for that one build.

---

**Next:** [Verify it works](verify.md)
