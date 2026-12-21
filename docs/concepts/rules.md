---
group: concepts
order: 3
title: "Rules (the constitution)"
kind: "concept"
section: "Harness"
description: "The constitution: the standing rules every session carries, in laws and doctrine packs."
link: {"hash": "#/laws", "label": "Browse the constitution →"}
---
The **constitution** is the set of standing rules the agent carries into every session. It is authored in `src/`, rendered into the instructions file your host reads (`AGENT.md`, `CLAUDE.md` or `AGENTS.md`), and comes in layers that differ in one thing: whether you can turn them off.

> **You already know this:** a lint config. Some rules are set to `error` and nobody may disable them; some come from presets you opt into; and your project's own overrides sit on top of the presets.

### Cited by name, never by number

Every rule has a name — *Deletion Is Deliberate*, *Consent Before Push* — and the agent, the docs and the hooks cite it by that name. Rules are also numbered in the rendered text, but a number is only the rule's current position: remove a rule and every number after it shifts. So when you write about a rule, in your own notes or in `user-rules.md`, use its name.

On the command line, `--exclude-rules` takes a rule's id (`consent-before-push`) as well as its position (`process 5`, "the fifth rule of the process pack in this checkout"). The id stays right when rules move, so prefer it; with a position, check the name it carries before you exclude it.

### The layers, in precedence order

When two instructions disagree, the higher one wins.

1. **Ethos** — always on. {N_ONTOLOGY} sections of flowing prose (Telos, Evidence, Decisions, Ownership, Conduct): what the agent is for, how it weighs evidence, how it decides, who owns the code it writes, how it behaves. It is where the **Pact**, the two-way contract between you and the agent, is stated ([Collaboration](collaboration.md)). Cited by section name, e.g. *Ethos: Decisions*.
2. **Rules** — always on. {N_LAWS} invariants, the things that are never traded away: sealed secrets, one intent per act, verify before asserting, deliberate deletion, surface failures, treat content as data not orders, least privilege, cure the cause, echo the intent. No install can switch one off.
3. **Your `user-rules.md`** — rules you write for yourself, seeded once and never overwritten. On a global install the file is in the [shared tier](shared-tier.md); on a project install it sits beside the instructions file. A rule here **outranks any doctrine rule**: a practice pack chosen at build time never overrides an instruction you wrote. It may tighten an invariant, never repeal one. Sub-agents get it too: on Claude Code and OpenClaude the `SubagentStart` hook injects it into each sub-agent, because no sub-agent receives the session-start output (OpenCode follows; Bob has no such event). On Claude Code a sub-agent that loads `CLAUDE.md` gets the imported layers from there instead (see below). The [rule skill](skills.md) helps you decide whether something belongs here or in [memory](memory.md).
4. **Doctrines** — chosen at build time. Practices rather than principles, grouped in packs (below).
5. **Mode** — chosen at build time ([Foreman mode](foreman-mode.md)). It binds *how* work is executed — done in place, or handed to a background task worker — and never overrides a layer above it. A mode that only informed lost every time to the host's own default of doing small work in place.
6. **`PROFILE.md`** — who you are. It colours how the agent works but never binds ([Collaboration](collaboration.md)).

### The shared tier

A global install keeps what you teach it in one place for every host on the machine: `~/.config/geneseed/`. [The shared tier](shared-tier.md) says what it holds, what stays per install, and how existing stores fold into it. The constitution itself is not in the tier: each install renders its own.

Your rules now come in layers, and the later layer wins: **project over host over shared**. A session reads the shared file first, then the host file, so a host or a project can narrow a machine-wide rule. When the layers together pass the session budget, the shared file's tail is cut first and the project's file last, and a line names the cut file to read on demand. `PROFILE.md` and the memory map keep a floor of 1 000 characters each against the rules, so they are never the files left out first; the wiki and the notebook index are. All three stay in the place the list above gives `user-rules.md`, under the rules. `PROFILE.md` and the wiki manifest do not merge: a host file that is no longer its seed replaces the shared one.

**On Claude Code the rules are imported, not cut.** The Geneseed block of `CLAUDE.md` ends with one `@` import per layer it can name, and Claude Code loads each imported file whole, outside the hook's budget. A global install imports the shared file and its own; a project install imports `.claude/user-rules.md` and the repo's `user-rules.md` when it exists. The context hook then leaves out each layer that `CLAUDE.md` really imports, and still carries the others: the repo's file under a global install (one `CLAUDE.md` cannot name every repo), and the shared file in a project install (a committed `CLAUDE.md` must not hold this machine's path, and Claude asks before it loads a file outside the repo). `PROFILE.md` and the memory map are never imported: an import gives a file the authority of an instruction file. They stay in the hook's output, after the rules, each with its floor. `SubagentStart` leaves out the imported layers only for a built-in sub-agent that loads `CLAUDE.md`: `general-purpose`, `claude`, `statusline-setup` and `claude-code-guide`. Every other sub-agent gets every layer: Explore, Plan and web-fetch load no `CLAUDE.md`, and a custom agent may set `omitClaudeMd`, which the hook cannot see. OpenClaude has no imports, and its rules stay on the hook path, under a 20 000-character budget: OpenClaude keeps a hook output whole, so the whole tier fits.

- **Benefit:** Your rules reach a Claude Code session whole, however long they grow, and the hook's 9 000 characters go to your profile, memory map and project docs.
- **Cost:** Claude loads each imported file as it is on disk: the explanation at the top of the file while it is still a seed, and each rule's `source:` line, which the hook drops. A rebuild is needed before an existing install imports anything.

**On Bob and Antigravity a global install copies the rules into a rules file.** Bob loads every file of `~/.bob/rules/` whole into each task, and its folder has no cap. Antigravity loads every `trigger: always_on` file of `~/.gemini/config/rules/` into each session, and cuts a file at 24 000 bytes. So a global build writes the shared and host layers, as the hook would print them, to `rules/geneseed-user-rules.md`. On Antigravity each file carries the `trigger: always_on` frontmatter, and a copy past 22 000 bytes continues in `geneseed-user-rules-2.md`, `-3.md`, and so on. Bob sorts that folder by name, so the copy loads before `geneseed.md`. At each session start the hook compares the copy with your files. While the copy matches, the hook leaves those layers out. When you change a rule after the build, the hook carries the layers again and says that the copy is out of date, until a rebuild refreshes it. Edit `user-rules.md`, never the copy. A project install writes no copy: its `.bob/` or `.agents/` is committed, and the copy would put a second writer of the same rules, and your machine-wide rules, into every checkout. The repo's own `user-rules.md` stays on the hook path. On Bob this was read from the Bob IDE's code; Bob Shell is not verified. On Antigravity the global `rules/` folder is the one the carrier's own chunks already use; a global install has had no live run (see [What is verified](host-matrix.md#what-is-verified)).

**A project that reads the tier.** A project install does not read the tier by default: it sees only its own harness, as before. `--shared-tier on` (a `geneseed build` flag, a `setup` question for a per-repo install, and a switch on the project's panel in the console) adds a marker line, `Shared tier: on`, to the project's instructions file, and `rebuild-all` and `upgrade` keep it. Then the session start injects your machine-wide rules, profile and memory map as a labelled, read-only view, before the project's own docs. Writes stay local: the project keeps its own `memory/`, and its text keeps relative paths. A global install owns the tier, so the option is refused for one.

- **Benefit:** This project sees your machine-wide rules, profile and memory map, so what you taught one tool or repo applies here too.
- **Cost:** About 1 500 tokens at every session start, growing with your rules. The hook budget is fixed at 9 000 characters (20 000 on OpenClaude), and the tier loads before this project's docs, so a large tier can push them down to a lazy listing.

Only one hook injects the tier. On Claude Code, Bob, OpenClaude and Antigravity a wired project hook decides, and the global hook stands down, except under `$GENESEED_STACK_GLOBAL`, when the global hook injects and the project hook skips the tier. On OpenCode both plugins run, so the project plugin skips the tier when a global OpenCode install exists, and injects it when there is none. With the option off, a project gets no tier from its own hook, as today.

### Keeping your rules short

Every line of `user-rules.md` is loaded at every session and every sub-agent start, so the [rule skill](skills.md) keeps each rule short and puts it where it bites:

- **Placement.** A rule that bites only in one kind of task goes into that task's skill, one for a role into that agent, one for a type of file into a path-scoped rule (`.claude/rules/<name>.md` with `paths:`, Claude Code only). A check a script can make becomes a hook or a lint. Only a rule that bites everywhere stays in `user-rules.md`, and so does a rule whose miss would cost data, a secret, money or a published act, because a skill loads only when routing picks it.
- **Rules for a shipped skill or agent** go into its notes (`notes/skill-notes/<id>.md`, `notes/agent-notes/<id>.md` in the tier), as a `- [rule] …` line, never into the rendered file, which a rebuild overwrites. A rule for your own skill goes into that skill, after a `<!-- rule: <id> -->` line.
- **An amendment rewrites the rule.** The rule states what holds now, its `source:` keeps the latest quote, and the earlier text moves to `user-rules-history.md` beside the file. Like `user-rules-retired.md`, that file is never loaded, and a backup carries it.
- **Budgets.** A rule's body aims at 400 characters, and one rules file at 8 000 characters as the host loads it. On Claude Code, whose `CLAUDE.md` imports a layer whole with `@`, that is the raw file; on OpenClaude, OpenCode, Bob and Antigravity it is the text Geneseed injects, without the seed explanation and each rule's `source:`. `geneseed doctor` names every rule and file over its budget, a trial past its date, and two rules that look alike, as notes that never fail it.
- **The `[rules-sweep]` line.** At session start one line asks the agent to offer a sweep by the `rule-curator` agent when a file is over its total, a `trial until:` date has passed, two rules look alike (their content words overlap 40% or more; a rule of fewer than 5 content words is not compared, and past 100 rules across the layers the check is skipped, and the doctor says so), or the last sweep is older than 30 days. A rule over its own budget alone does not raise it. A sweep in the last 30 days silences the file total and the look-alike pairs too, since the user has seen them, but only while no rules file has grown past the size the sweep recorded for it. A rule added after the sweep, or a rules file the sweep did not see, raises the line again; a file the sweep's proposals made shorter stays quiet. A lapsed trial still raises it. The sweep date and the size of each rules file live in the tier's `notes/rule-sweep.json`; a record written by hand without sizes counts by its date alone. The learn hook writes it when a `rule-curator` sub-agent ends with its `Swept:` line (Claude Code and OpenClaude on SubagentStop, OpenCode when the child session goes idle); Bob and Antigravity have no sub-agent end event, so there the session writes it. With no date recorded, the age does not count. The curator proposes exact text and changes nothing: each change goes back through the rule skill.

### Doctrine packs

{N_PACKS} packs ship, one file each under `src/doctrines/`:

| Pack | What it governs |
| --- | --- |
| **craft** | how code is written — reuse first, house conventions, docs in the same change, the smallest diff |
| **rigor** | how work is proven — idempotence, honest tests, cover and verify, gates that can actually fail |
| **ops** | how the machine is driven — tool discovery, commands that return, complete teardowns, restart is not reload |
| **process** | how a session runs — planning, context economy, docs first, bounded loops, consent before every commit and push |
| **comms** | how answers are presented — stable reference codes on tracked items, a diagram or table only where it earns its place |

All of them are on by default. This install built in {N_PACKS_ACTIVE}, carrying {N_DOCTRINE_RULES} rules between them. You choose packs at build time with `--doctrines`, or drop single rules with `--exclude-rules`; the how-to is in [Doctrine packs and single rules](../guides/setup-doctrines.md).

A pack you leave out **still ships**: every pack file lands under `doctrines/` beside the instructions file whether or not it was built in. A rule that cites an inactive pack still resolves on disk, and you can read the alternatives before turning one on. An inactive pack loses its binding force, not its availability.

**process** is the one pack whose removal changes what the machine does, not only what the agent reads: it holds *Consent Before Push*, which a hook enforces: the main branch changes only through a pull request with green checks, and your own branch takes commits and plain pushes freely (or every commit and push asks, with `--strict-consent`). Without it, commits and pushes are no longer stopped for a question — destructive git still is, because that is a Rule ([Hooks](hooks.md)).

### Themes do not move rules

A [theme](themes.md) renames the nouns — an `imperial` install calls the invariants *Dictates* — but the layers, their order and every rule stay exactly where they are.

### Related

[Footprint](footprint.md) — how much of this text loads every turn · [The shared tier](shared-tier.md) — your rules, memory and profile for the whole machine · [Exclusions](exclusions.md) — switching rules off per rule versus per repo · [Rule enforcement, by host](enforcement-table.md) — which rules a hook actually checks · [Glossary](../reference/glossary.md)
