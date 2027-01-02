# Changelog

All notable changes to Geneseed are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/); versions are the human-readable
labels in `harness.config.json`. The canonical identity of an *installed* harness
is the source fingerprint in `.geneseed-version` (see `geneseed version`), not this
label. For the capability ↔ spec map, see [SHIPPED.md](SHIPPED.md).

## [Unreleased]

## [7.2.0] — 2027-01-02

### Fixed

- **An older copy of Geneseed no longer overwrites a newer install.** A global npm copy left behind
  a clone could run `rebuild-all` and put every host back to its own release, losing the kits that
  release did not ship, with only a warning. Every build, rebuild, console job and Restore now
  refuses instead, and names both versions and the folder of the copy you ran. To downgrade on
  purpose, add `--allow-downgrade` to `geneseed build` or `geneseed rebuild-all`. Copies released
  before this version do not have the guard, so update each copy you keep.

## [7.1.0] — 2026-12-28

### Changed

- **`diagram-design` draws a codebase from evidence only.** Each arrow needs an import, a call or a
  write in the code, and the agent reports a claims ledger. No evidence, no arrow.
- **`diagram-design` adds the route strip pattern and repeats lane names on long swimlanes.** A
  requested brand match can also use an all-sans title.
- **`diagram-design` loads less text at the start.** The type guide, the checklist and the reporting
  steps move to reference files.
- **`codebase-design` qualifies generic nouns in the glossary.** A noun such as *Action* that would
  mean two things in one context takes its owner's name: *Message Action*.

## [7.0.0] — 2026-12-22

### Changed

- **`bruno` and `forge-mcp` are two opt-in kits.** Each skill moved into a kit of its own name, off
  by default. An install that already has one keeps it: its next rebuild turns that kit on and says
  so in one line. A new install names `--kits bruno,forge-mcp`, or only the one it needs. The
  `api-endpoint` loop writes Bruno requests: with the `bruno` kit off, the `loop` skill now says so
  and asks whether to turn it on, before the loop starts. A brick of your own gets the same check
  with `needsSkill: true`.
- **Loops and factories are an opt-in kit.** `loop`, `factory`, `brick-forge` and `factory-forge`
  moved into the new `factories` kit, off by default. An install that already has them keeps them:
  its next rebuild turns the kit on and says so in one line. A new install names
  `--kits factories` to get them. The `geneseed loop` and `geneseed factory` commands stay.
- **The reviewer, researcher and developer agents carry the lessons their own field notes repeated.**
  The reviewer knows how to check a plan that has no code yet, where a perturbation may run, and
  that `git checkout` is off limits in the tree under review. The researcher marks a claim read
  only in a search snippet as unverified until it opens the page. The developer sends wide reads
  to an explorer before they fill its context, and commits after each independent part.
- **`roast-me` takes a design or a set of rules, `wayfinder` waits for its command.** "Critique it
  and roast it" about rules or an architecture now reaches `roast-me`; code still goes to code
  review. `wayfinder` no longer starts on its own: type `/wayfinder`. Antigravity cannot hide a
  skill from the agent, so there `wayfinder` stays an ordinary skill.

### Removed

- **BREAKING: the `ponytail` skill, its OpenCode plugin and the `/ponytail` command are gone.** Their text
  followed another plugin closely and never credited it. Use the original instead:
  [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail) (MIT). A rebuild removes
  the skill, plugin and command files Geneseed wrote; the small `.geneseed-ponytail` state file
  beside the OpenCode config stays, and you can delete it. The `GENESEED_PONYTAIL` variable has no
  effect any more. `--exclude-skills ponytail` is accepted and ignored, with a notice.

### Fixed

- **`geneseed cost` measures the skills Claude Code really lists.** It now applies the description cap
  (`skillListingMaxDescChars`, 1 536 by default) and `skillOverrides`, so a skill you turned off
  counts 0. On one machine the skills Geneseed did not install went from 11 496 characters to
  about 2 350. A description written over several lines now counts whole. The console's cost figures change the same way.
- **An install without the loop skill keeps its trust preset.** `--trust` was read back only from
  that skill, so leaving it out made a rebuild and the end-of-turn risk gate fall back to
  `balanced`. A build with another preset now also writes a `Trust preset:` line, and both read it.

## [6.11.0] — 2026-12-22

### Added

- **User rules have budgets, and a `rule-curator` agent sweeps them.** `geneseed doctor` notes each
  rule body over 400 characters, each rules file over 8 000 characters as the host loads it (raw where Claude Code imports it), a
  lapsed trial and two rules that look alike, without failing. A one-line `[rules-sweep]` reminder at
  session start (all hosts, OpenCode included) offers a sweep when a file is over its total, a trial
  has lapsed, two rules overlap, or the last sweep is over 30 days old. The new `rule-curator` agent
  reads every rule wherever it lives and proposes merges, moves, compressions and retirements as
  exact text; the rule skill still applies each one with your consent. The learn hook dates a
  finished sweep when that agent ends, so the reminder resets without anyone writing a file; a rule
  added after the sweep brings it back.
- **The console's Rules page shows each rule's cost against its budget, and the rules kept elsewhere.**
  A rule past its body budget carries an "over budget" chip, each file's head says what a session
  loads of it against the 8 000-character total, and a new read-only section lists the `[rule]` lines
  of the skill and agent notes and the `<!-- rule: <id> -->` paragraphs of your skills, each with its
  cost.

### Changed

- **The Activity poll no longer re-reads unchanged session files.** The console keeps each
  parsed snapshot and detail file between its 2-second polls and reads one again only when its
  size or times change, so the archive is not parsed on every poll. Measured on a real machine
  with ~120 files: a poll went from ~40-55 ms to ~4 ms, with the same answer.
- **The console preloads its default fonts.** `index.html` now carries a `<link rel=preload>` for
  the default flavour's upright Hanken Grotesk 400-700 and Geist Mono 400/500, so the browser
  fetches them beside the stylesheet instead of after it has parsed. Italics and the other
  flavours' families stay lazy.
- **An install's profile is read once until one of its files changes.** `installProfile`, which
  `status`, the doctor and the console's `/api/setup`, `/api/profiles` and `/api/kits` call for
  every install, read the carrier about 19 times per call. It is now memoised on the stat (size,
  mtime, ctime, inode) of each file it reads: every `.geneseed*` entry of the install folder and
  of its host layer folder, the host's carrier files, the loop skill, `harness.config.json` and
  every file of the Geneseed source tree. An install, a rebuild, a disable or a hand edit of one
  of those files is read on the next call. A file written in the last 3 s is never stored, and
  an entry expires after 60 s, for the plugin check of an install built before the superpowers
  kit, which reads files outside that list. A call that asks for notices, and the console's
  Build and Rebuild, always read from disk.
- **Activity's running-turn counters share one clock.** Each running session card used to start
  its own one-second timer. One shared clock now ticks every counter on the page, and it stops
  while the tab is hidden, so a background console does no per-second work.
- **The console warms its slow first reads at start.** Once the first page load is over (or 3 s
  after start when no browser asks), the daemon reads `/api/agent-models`, `/api/setup`,
  `/api/profiles` and the fleet, one install at a time and only while no request is in flight.
  The first Overview or Models visit then no longer pays the cold render. Measured on a real
  machine: `/api/fleet` 2.2 s to ~55 ms, `/api/agent-models` ~135 ms to ~5 ms. `/api/setup` and
  `/api/profiles` lose their cold premium (~100-150 ms), and the warm-up fills each install's
  profile memo, so a later call reads no carrier while none of the install's files changed.
- **`geneseed cost` tells your skills from Geneseed's.** The skill list was one figure, so skills
  installed by other tools could push it past the ceiling and print `[OVER]`. The ceiling now judges
  only what Geneseed installed, and `other skills` has its own figure. The total still counts both,
  `--json` gains `otherSkills`, and the console shows the same split. **Behaviour change for
  scripts:** the text line now says `Geneseed skills` where it said `skills`, when the install's
  manifest lists its skills. In `--json`, `skills` keeps its meaning: the whole list.
- **The Council and Visuals kit rules live in their skills.** Each kit now keeps one always-on
  line that routes the work to its skill. The council skill names the saved `council` workflow.
  The deck and diagram-design skills carry the offline, source-only and edit-in-place rules, so a
  diagram now uses system fonts and makes no network request.
- **The rule skill keeps user rules short and places them where they bite.** A new step asks where a rule
  bites and moves a rule for one task, role or file type into that skill, agent or path-scoped rule; a
  rule for a shipped skill or agent goes into its notes as a `- [rule]` line. A rule body aims at about
  400 characters, with detail moved to the skill that uses it. An amendment rewrites the rule instead
  of appending an exception, and the earlier text goes to `user-rules-history.md`, which is never
  loaded and travels in a backup.
- **The rule skill is shorter: the curators hold the bulk flows.** The `rule-curator` agent now
  handles a rule the user's later words contradict and a rule broken twice while only read, which
  the rule skill's review side file used to; that file is gone, and the skill keeps the trial review
  and the consent on every change.
- **Memory consolidation moved to the `memory-curator` agent.** The rule skill no longer carries
  the memory consolidation flow or its trigger; "clean up memory" and "consolidate" now route to
  the `memory-curator`, which verifies each fact against the repo, classifies it and applies the
  plan with your consent, as the flow did.
- **§3 and §4 drop what the host already lists.** The lean instructions file no longer repeats the
  theme's intro to agents and skills, or explains that the host lists them. Each section keeps one
  pointer to the specs, the rule of delegation, and the skill-forge and self-improvement line.
- **§9 Context is three lines in the lean instructions file.** It keeps where the manifest lives,
  that `eager` entries are project law and `lazy` ones load on demand, and the `REVIEW.md` sentence
  a host's built-in review command depends on. The schema pointer and the restated hook mechanics
  are gone.
- **§6 Scriptorium and §7 Demesne are three lines in the lean instructions file.** They keep the
  fixed laws: the notebook is personal and git-ignored, and files you did not create are not yours
  to move or delete unless the task requires it.
- **The Workflow provider block is one paragraph.** With the `superpowers` kit off, the instructions
  file kept a three-point block of about 1 300 characters. It now states the same rank rule, the
  four routings and the missing-provider line in about 800, loaded every session.
- **The lean Session start paragraph is three lines.** It keeps what a session needs when the
  context hook did not run (a hook that failed or timed out, or the plain bundle): the trigger, the
  paths to read, that a dispatched agent skips them, and that a truncated file is read in full. The
  hook's own lines (the none-to-inject sentinel, the truncation marker) explain themselves.
- **Honest Tests and Prove the Gate are two lines each in the lean instructions file.** Both rules
  stay always-on for every install. Their detail (flaky inputs, end-to-end isolation, agreeing
  implementations, a second environment) now sits where tests are written and judged: the develop
  skill's anti-patterns and the tester and reviewer agents.
- **Bare `geneseed` says what `geneseed menu` is.** When it opens the web console, the hint now
  says `geneseed menu` prints a help screen in the terminal, not a panel.
- **The `diagram-design` skill is up to date with its upstream.** It adds an interactive template for
  architecture and data-flow diagrams (hover, filter and pin connections), three colour presets
  (`blueprint`, `mono-print`, `graphite`), a problem-investigation pattern, and a rule for unattended runs:
  the default skin, and the report says so. The `balanced` detail level now stops at 9 nodes, not 12.
- **The `react-view-transitions` skill renames its full guide to `REFERENCE.md`.** It was `AGENTS.md`.
  This follows upstream.
- **`react-reviewer` also covers `.ts` and `.js` files that import React.**
- **`develop` names the mock-drift anti-pattern.** A mock must behave as the real dependency does.
- **`wayfinder` and `brainstorm` close their gaps.** A research ticket blocks the grilling ticket
  that discusses it. A map is not done while **Not yet specified** has fog. An interview does not
  end while a fact is still to be looked up.
- **`brainstorm` asks less for a small change.** When the whole change fits in one message, it shows
  the exact lines and needs one yes. Deletions, public interfaces and sensitive changes keep the full
  interview. It states a plain reason as its reading instead of asking it.
- **A plan run in parallel slices never integrates on `main`.** It also runs the plan's
  whole-change check before the final review, and its report lists every finding left unfixed.
- **The Spring Boot kit covers more Boot 4.2 and Java traps.** The skills now say that Boot 4.2
  removes the OpenTelemetry-to-Zipkin auto-configuration, which Spring Cloud train goes with which
  Boot line, how to use constructor injection in a test class, how to copy a collection in a record,
  and that virtual threads are never pooled.
- **Wiki guidance is said once.** The session hook already lists each wiki's conventions, inbox and
  protected folders. The lean §8 is now two lines that keep those three rules for a session where
  the hook did not run, and the Wiki kit keeps only its own rule: a found connection is a proposal,
  never a rewrite of a note.

### Fixed

- **The Activity page reads a just-written session file again.** The console keeps each parsed
  activity file between polls, keyed on its size, times and inode. A same-length rewrite in place
  within one timestamp tick kept that key, so the page could show the previous content. A file
  modified in the last 3 seconds is now read again on every poll, as git treats a racy index entry.
- **`geneseed gates` names the context gate's notes.** The note the agent gets after an oversized
  shell result was listed as `unknown`. It is now `noted to the agent`, in `geneseed gates`,
  `geneseed status` and the console. Nothing was asked or refused, so it has its own class.
- **One "Apply and rebuild" click on the Kits page now rebuilds every staged install.** Before,
  the bar rebuilt one install per click, so a kit turned off on three installs took three clicks.
  Now one confirm lists each staged install and its kits, and the console rebuilds them one after
  another: each starts once the one before it has ended and the kits list has refreshed. The
  queue keeps going on any page, and the bar shows "Rebuilding 2 of 3" while it runs. A failed
  rebuild stops the queue; that install says it failed, and the installs after it stay staged.
  An install whose kits changed elsewhere since the confirm is skipped, and the bar names it.
- **`memory_search` and `workflow` are direct tool calls again on OpenCode 2.3.** OpenCode 2.3
  offers a plugin tool only as JavaScript inside Code Mode's `execute` unless the tool opts out, so
  a model had to write code to search memory or run a workflow, and a weak model often could not.
  Both tools now register with `codemode: false`. OpenCode 1 is unchanged.
- **Strong agents keep your session model on Claude Code when `CLAUDE_CODE_SUBAGENT_MODEL` is set.**
  With `--tiers auto`, `architect`, `performance`, `reviewer` and `security` had no `model` line, and
  Claude Code gives such an agent that variable's model first. They now get `model: inherit`, and so
  does a tier your `tiers` map empties. Rebuild the install to apply it.
- **The setup animation hides the cursor and always gives it back.** The cursor is hidden while
  the install animation plays, and shown again when it ends, when it fails, and on Ctrl+C. A
  Ctrl+C during the animation now ends setup, after the cursor is back.
- **One colour switch for the whole CLI.** `geneseed status` and the setup animation now read the
  same rules: a non-empty `NO_COLOR` turns colour and the animation off, and `TERM=dumb` turns
  colour off except on Windows. **Behaviour change for scripts:** with `FORCE_COLOR` set (to
  anything but `0` or `false`), piped `geneseed status` output now has the box and the colour
  escapes. Unset it, or set `NO_COLOR`, to keep the plain piped form.
- **Legacy Windows consoles get symbols, not emoji.** On Windows, the CLI prints its symbol glyphs
  unless the terminal shows it is modern: `WT_SESSION`, `TERM_PROGRAM` or `COLORTERM` set,
  `ConEmuANSI=ON`, or a `TERM` that contains `xterm` or `mintty`. So columns no longer drift in
  plain conhost, which draws some emoji one column wide.

## [6.10.0] — 2026-12-19

### Added

- **`token-report --baseline` shows the MCP set and the tool schemas of each session.** Each of
  the newest sessions now carries a letter for its MCP set, with the sets listed below the table:
  the servers the first request carried, and those still connecting. It also shows the estimated
  weight of the tool definitions the host loaded whole. A jump in the first request can then be
  told apart from a change in the harness: on this machine, a 10k drop was one built-in host tool
  that left, not Geneseed.
- **The console's Activity feed says why the done gate did not count the checks.** On a day the
  done gate stopped, the feed's gate row now names each reason with its count, for example `done
  gate 3: ran before the last edit 2, never ran 1`. The reasons are the `why` classes the gate
  ledger records since 6.9.0, so an older ledger line shows no reason.
- **The console's Overview shows the change report.** When a rule or memory file changed outside a
  session's approved writes in the last seven days, *Needs you* shows the row `geneseed status`
  shows as `changes`: the count, the day of the last report, a link to Rules or Memory, and every
  file in its tooltip.
- **The Installs panel shows the Models line on Antigravity.** The panel now reads from the server
  which hosts take a model and a context-window pick, in place of its own host lists, which left
  out Antigravity.
- **The context gate on Bob, Antigravity and OpenCode.** A whole read of a text file over 20 KB
  is now refused on every host, and the reason names that host's own range keys: `range` on Bob,
  `StartLine` and `EndLine` on Antigravity, `offset` and `limit` on OpenCode. The refusal reaches
  the agent, never you: exit 2 on Bob, a `deny` on Antigravity, the guard plugin on OpenCode V1 and
  V2. The shell note stays on Claude Code and OpenClaude. `--no-context-gate` switches it off on
  every host. Run `geneseed rebuild-all` before you switch it off, because an older hook shim
  refuses the flag.
- **A context gate on Claude Code and OpenClaude.** *Context Economy* now has a hook. A `Read`
  with no `offset`, `limit` or `pages`, of a text file over 20 KB, is refused, and the reason tells
  the agent to grep and read a range, or to read again with `limit` set. Images, PDFs and notebooks
  are never refused. At your next message, the agent is also told which `Bash` or `PowerShell`
  results of the turn before were over 20 KB. Neither half asks you anything, and the shell half
  starts no extra process: it rides the `activity` hook. Switch it off per install with
  `--no-context-gate`, or from the console's Constitution page on process 3's row. Run
  `geneseed rebuild-all` before you switch it off, because an older hook shim refuses the flag.
- **`token-report --baseline`: what the harness weighs, session after session.** The token-report
  script can now list the exact first-turn context of every session in a project, on Claude Code,
  Bob and OpenClaude. It groups the sessions by entry point and model, with the floor, the median
  and the maximum, and lists the newest sessions with their host version. A release that made the
  harness heavier shows as a jump on the day you updated. Forked sessions, sessions with no
  request and host error replies are skipped, and each skip is counted.

### Removed

- **`/ship` is gone, as announced for 6.10.0.** It opened `land`, the Rite's name since 6.9.0, on
  OpenClaude, OpenCode and Bob. Type `/land` instead. A rebuild deletes the `ship` folder or command
  it wrote. `ship` in `--exclude-skills` still excludes `land`.

## [6.9.0] — 2026-12-18

### Added

- **The doctor refuses a skill name a host keeps for itself.** Claude Code's skills page says that
  for a skill named `ship`, `ship-local` or `steward`, "Where `/ship` is available, the bundled
  `/ship` or `/steward`. Claude Code doesn't load yours". The doctor now holds one table of such
  names per host (Claude Code, OpenClaude, OpenCode, Bob, Antigravity), each with its source and
  read date, and fails when a shipped skill takes one. An alias under a reserved name is not
  written on that host and stays an alias everywhere else. Built-ins that a skill of the same
  name replaces, such as `/debug` and `/loop`, are not reserved.

### Changed

- **`/ship` is now `/land`.** The Rite that opens a pull request or merges a verified branch is
  renamed `land`, because Claude Code reserves `ship` for its own bundled skill. Its skills page
  says, for a skill named `ship`: "Where `/ship` is available, the bundled `/ship` or `/steward`.
  Claude Code doesn't load yours". On OpenClaude, OpenCode and Bob, `/ship` still opens `land`
  until 6.10.0; on Claude Code and Antigravity, type `/land`. A rebuild removes the old `ship`
  skill folder it wrote (on OpenClaude, the user-only alias folder takes its place), and moves your `ship` skill notes (`skill-notes/ship.md`, machine and
  project) into `land`'s, so the lessons are kept. A brick that names `skill: ship` runs `land`.

### Removed

- **The old skill names announced for removal in 6.9.0 are gone.** `/bruno-test-writer`,
  `/bruno-collection-generator`, `/domain-modeling`, `/ci-fix`, `/slides`, `/presentation`,
  `/deps-audit`, `/migrate`, `/repo-map`, `/opencode-theme`, `/git-archaeology`, `/git-rescue`,
  `/pipeline`, `/workflow`, `/consolidate-memory` and `/quiz` no longer open their merged skill:
  type `/bruno`, `/codebase-design`, `/debug`, `/deck`, `/dependencies`, `/document-project`,
  `/geneseed`, `/git-history`, `/parallel-agents`, `/rule` or `/teach` instead. A rebuild deletes the
  old-name folders (Claude Code, OpenClaude) and commands (OpenCode, Bob) it wrote. An old name in
  `--exclude-skills` still excludes the merged skill.

### Fixed

- **Antigravity installs learn-mode, so an active learning mode is followed there.** The carrier
  tells the agent to follow learn-mode while `.geneseed/learn.md` is active, but Antigravity left
  the skill out as user-only, so the instruction pointed at nothing. learn-mode is now installed
  there as an ordinary skill; adhd and teach stay out. A new test checks that every skill a
  carrier names is installed on each of the five hosts.
- **The done gate says why each owed check did not count.** Its one bounce ended unproven in 18 of
  21 cases, because it named only the checks. The block, the warning at the end of a turn,
  Antigravity's `continue` reason and OpenCode 1's reminder now give each check's reason: it ran
  before the last edit, its exit code was masked (`; echo`), it was piped, it ran with a flag that
  skips the tests, it ran and failed, it never ran, or it still runs in the background. The gate
  ledger line records the reasons as `why` classes. A stop with at least one owed check still
  running in the background now ends as `done-gate-pending`, where every owed check had to be
  pending before; the continuation that the run's notification starts judges them all.
- **A `-global` emit refuses `--out` instead of writing your real config directory.** `geneseed
  build --emit <host>-global --out <dir>` looked like a preview into `<dir>`, but it rewrote the
  host's real config directory (`~/.claude`, `~/.openclaude`, …). It now exits 2, writes nothing,
  and names `--config-dir <dir>`, the flag that moves a `-global` emit. `--target` is refused the
  same way. If you passed `--out` to a `-global` emit to name an old bundle whose `memory/` and
  `notebook/` it should copy in, use the new `--legacy-bundle <dir>`. Without it the emit reads
  `Harness` in the current folder, as before. `upgrade` passes the new flag for you.
- **The outbound gate now reads pnpm, yarn and `gh api` releases.** `pnpm publish`, `yarn publish`,
  `yarn npm publish` and a `gh api` POST to a repository's `releases` passed every host's gate. They
  now ask on Claude Code, OpenClaude and Antigravity, and block on Bob. On OpenCode the plain pnpm
  and yarn forms get `permission.bash` ask keys, as `npm publish` has; a `gh api` release, which no
  key can read, asks on OpenCode 2 and is refused on OpenCode 1. A `--dry-run` of `pnpm publish` or
  `yarn npm publish` and a `gh api` GET still pass. `bash -c` and an npm script stay unread.
- **A session with nothing to inject no longer makes the agent re-read its harness files.** The
  instruction file tells the agent to read its session files itself when no `=== SESSION FILES`
  block is in its context. A healthy install whose files are all seeds, or imported by
  `CLAUDE.md`, printed no block, often nothing at all, so the agent re-read up to six files. The
  session-start hook and the OpenCode context plugin now print one fixed line in place of the
  block, `=== SESSION FILES — none to inject: each is a seed, absent, or loaded another way ===`,
  and the instruction file says to skip the reads on that line. It also says that a dispatched
  agent skips them.
- **Claude Code sub-agents that load `CLAUDE.md` no longer get the user rules twice.** The
  `SubagentStart` hook printed every `user-rules.md` layer to each sub-agent, also the layers
  `CLAUDE.md` already imports, and the copy was cut at the budget. It now leaves out the imported
  layers for the built-in `general-purpose`, `claude`, `statusline-setup` and `claude-code-guide`
  agents, keyed on the payload's `agent_type`. Explore, Plan, web-fetch, custom agents and a
  payload with no type still get every layer. On a global install with an 11 KB tier, a
  general-purpose start fell from 8 636 B of cut rules to nothing.

## [6.8.1] — 2026-12-18

### Fixed

- **Agents in a project install now read the lessons the learn hook writes.** A project emit for
  Claude Code, OpenClaude, Bob or Antigravity told each agent to read `memory/agents/<name>.md`,
  while the learn hook wrote to `.claude/memory/agents/` (or `.openclaude/`, `.bob/`, `.agents/`),
  so per-agent lessons were never read. The agents and the rule skill now name the layer's store.
  An OpenCode project whose bundle sits in a subfolder (`--out <root>/Harness`) gets the same fix.
  Global installs were already right.
- **An Antigravity gate that cannot start now refuses the call instead of letting it through.**
  Antigravity's hooks page says a user or workspace hook that is missing, exits non-zero, times out
  or prints invalid JSON is ignored, `PreToolUse` included, so a moved Node or a deleted hook shim
  left every tool call unjudged. The emitted `PreToolUse` command now ends in a shell tail that
  prints a `deny` when the gate does not start (`echo` under `cmd` on Windows, `printf` under `sh`),
  every handler in `hooks.json` states its `timeout` (15 s on the gate, 5 s on `context`, 60 s on
  `learn`), and `geneseed doctor` names a shim, Node or entry path in an installed `hooks.json`
  that no longer exists. Run `geneseed rebuild-all` to re-emit an existing Antigravity install.
- **Antigravity gets your rules whole, and the profile and memory map keep a floor.** The session-start
  hook's 9 000-character budget cut the shared `user-rules.md` on a global Antigravity install and left
  the memory map and the wiki out. A global Antigravity build now copies the user-rules layers into
  `rules/geneseed-user-rules.md` (`trigger: always_on`, split past 22 000 bytes), as Bob's build does,
  and the hook leaves them out while the copy is current. On every host, `PROFILE.md` and the memory
  map keep up to 1 000 characters each against the rules, so the wiki and the notebook index are cut
  first. `geneseed status` warns on a global install whose session start still cuts these files.
- **`geneseed diff` no longer reports a Bob install's rules copy as behind source forever.** The
  expected render of `rules/geneseed-user-rules.md` used the seeded stub instead of your
  `~/.bob/user-rules.md`, so once you had edited that file no rebuild could clear the drift. The
  diff and the web console's drift figure now render the copy from the deployed file, as a rebuild
  does.
- **OpenClaude gets a 20 000-character session budget, and `GENESEED_CONTEXT_BUDGET` can lower
  it.** OpenClaude keeps a SessionStart and SubagentStart hook output whole (0.39.0 source), but the
  hook cut its payload at Claude Code's 9 000, so the shared `user-rules.md`, the profile and the
  memory map were cut. The budget is now one table per host: 9 000 for Claude Code, Bob and
  Antigravity, 20 000 for OpenClaude. `GENESEED_CONTEXT_BUDGET` (characters) lowers a host's budget
  and never raises it.
- **OpenClaude's package is `@twigpine/openclaude`.** The old `@gitlawb/openclaude` stopped at 0.32.0
  and npm marks it deprecated. The install guide, the OpenClaude adapter page and `geneseed setup`'s
  install link now point to the new package and site, and the guide says how to move. Since 0.35.0
  OpenClaude needs Node 24.22.1 or newer. The host canary now fails when npm marks a host package
  deprecated, and it names a Node too old for a host instead of reporting that SessionStart never ran.
- **The skill-trigger probe can no longer write into your real memory store, and a repeat would be caught.**
  On 2026-12-09 an OpenCode run of `tests/skill_triggers.mjs` wrote five invented facts into
  `~/.config/geneseed/memory`. Every probe session now gets its memory store, tier and shim home in
  the sandbox, with usage off. Claude sessions run with all hooks off, `--ambient` included.
  OpenCode drops any `plugin` entry, and refuses `--ambient`, where its learn plugin cannot be
  turned off. The probe fails if the real tier gains a memory fact or a gate-log line during its
  run. `node tests/shim_intact.mjs --start` records the same baseline for the suite.

## [6.8.0] — 2026-12-11

### Added

- **A factory can cap the size of its pull request.** Set `maxDiffLines` (a positive integer) in a
  factory, and `checks` adds up the lines the branch adds and deletes against the base, leaving
  out binary files, the engine's files and the run's spec. Above the cap it holds the run with a
  `size:` finding: the total, the cap, the five largest files and a proposed split into stacked
  PRs. `ok` goes on, `no` stops. No shipped factory sets a cap, and generated files count.
- **A loop keeps its lesson when it ends.** On `$close` and on `$stop`, the `loop` skill reads the
  decisions and the notes and keeps at most one lesson that holds beyond the loop as a memory
  entry. An "always" or "never" is only proposed, as a rule. A loop inside a factory leaves this
  to `retro`.
- **A loop keeps a decision log that note pruning never touches.** A choice settled in review
  used to leave with the review's notes once `apply` acted on them, so the next review could raise
  it again. Now a `decision:` line in a `review` or `plan` note, or in your `loop decide --note`, is
  copied into `LOOP.md`'s `decisions`, which no filter or reset trims, and `geneseed loop next`
  hands it to every brick beside `rules`. Other bricks' notes, `test`'s included, are never read
  for it, and a brick opts in with `decides: true`. The log keeps the first 20 decisions of up to
  300 characters each; a later one is dropped, with one note saying so.
- **A loop's repair ring stops when the same test failure comes back.** Before, an `apply`↔`test`
  ring spent its whole budget even when a repair brought back the identical failure. Now two
  consecutive `test` failures with the same note, once runner timings, timestamps, temp paths and hex
  addresses are set aside, exhaust the ring at once: the attempt is discarded for one fresh try,
  and the note says `repeated the same test failure`. A changed failure still counts as progress.

### Fixed

- **A factory's `protected` paths now reach `checks`.** `geneseed factory next` always handed a
  brick stage the factory's `protected` list, but the `factory` skill never passed it to the
  agent that runs `checks`, so a custom list was never enforced. The skill now passes it, with
  `maxDiffLines`: a run whose branch changes a path in a custom `protected` list now holds at
  `checks` for you.
- **A factory run holds when its approved spec changes.** In `analysis-to-build`, a later stage
  could edit `specs/<slug>/spec.md` after you approved it at its gate, committed or not, and the
  review then judged the work against the edited spec. The engine now stores a digest of the spec
  its gate showed you and compares the file at every later `factory record`. On a change, or a
  deleted spec, the run holds at that stage and names the spec: `ok` accepts it as it is now,
  `amend` runs the stage again, `no` stops.
- **Four field lessons sharpen three rites.** A parallel-agents brief now keeps every side effect
  in the worker's worktree: no install on the host, no start or stop of a shared host service, and
  tests on a scratch database. No brief asks a worker to push or open a pull request, and a worker
  whose brief conflicts with that asks the coordinator. Ship reads the PR state before it deletes a
  merged branch, never chains the delete after the merge, and names the head by its full SHA.
  Release reads the repo's own release history before it applies the generic steps.

## [6.7.0] — 2026-12-10

### Added

- **Claude Code agents get a turn cap, the developer gets the develop skill, and two skills run
  forked.** Every agent carries `maxTurns` (200 for a read-only agent, 800 for one that writes),
  a guard against a looping agent set about twice over the longest runs measured. The developer
  agent preloads the develop skill while it ships. `research` and `token-report` run in a forked
  context (`context: fork`), so their long output stays out of the main conversation. OpenClaude
  gets the same keys; OpenCode, Bob and Antigravity get none of them.
- **A kit can now hold a folder skill.** A vendored skill folder (`skills/<name>/SKILL.md`) may be a
  kit member, as a flat spec already could; its catalogue row links the folder. When a core skill
  moves into a kit, an install that still holds it either keeps the kit on at its next rebuild or
  gets one line naming the `--kits` flag that keeps it, so nothing disappears without a word.
- **The `visuals` kit: `deck` and `diagram-design`.** They no longer ship in every install
  (`diagram-design` alone is about 1 MB). Turn them on with `--kits visuals`. An install that
  already holds either keeps them: its next rebuild turns the kit on and says so in one line.
- **The `wiki` kit: `daydream`.** The vault-mining skill needs an Obsidian vault, so it no longer
  ships in every install. Turn it on with `--kits wiki`; the core `wiki` skill stays in every
  install. An install that already holds `daydream` keeps it: its next rebuild turns the kit on and
  says so in one line.

### Changed

- **Activity tracking costs less per tool call.** The hook writer rewrote two JSON files on every
  gated tool call; it now rewrites only the session's small snapshot and folds the calls into the
  detail file at `Stop`, `PreCompact` or the next turn event (about 6 ms a call down to about 3 ms
  on a Windows machine). The OpenCode activity plugin wrote the card on every streaming event; it
  now writes it at once only for a new card or a status change, batches the rest to one write per
  250 ms, and flushes what is still waiting when OpenCode exits. The Activity view shows the same
  data as before, mid-turn included.
- **Old skill names now have a removal date.** The fourteen names kept working after skills
  merged are removed in 6.8.0: `bruno-collection-generator` and `bruno-test-writer` (use `bruno`),
  `domain-modeling` (`codebase-design`), `ci-fix` (`debug`), `slides` and `presentation` (`deck`),
  `deps-audit` and `migrate` (`dependencies`), `repo-map` (`document-project`), `opencode-theme`
  (`geneseed`), `git-archaeology` and `git-rescue` (`git-history`), `consolidate-memory` (`rule`)
  and `quiz` (`teach`). Each old name's slash command says so in its description. Use the new
  name now. `geneseed doctor` refuses an alias with no removal version, and one the package
  version has reached.
- **The root instructions file states each fact once.** On a global emit the machine tier is
  named once, in Session start, as `<tier>`, and every later path uses the alias. Precedence is
  stated only by its table: the "Stated once" line, the Credo's pointer back to §1 and the
  "(rank above)" asides are gone. The persona paragraph now renders only in the plain `files`
  bundle, because every host Geneseed emits for has sub-agents. §2, §4, §5 and §7 drop the lean
  sentences that repeated the brief pointer, `skill-forge`, §1 and §6. No rule loses an
  obligation. A default lean Claude or OpenCode emit is about 1.1 KB smaller.
- **The lean root file's size ceiling drops from 40 312 to 38 589 characters.** B3 made the lean
  root file shorter, and the ceiling now locks that in: the largest lean root file is 37 832
  characters, and the ceiling is that plus 2 %. The full ceiling stays at 66 432.
- **`geneseed --help` groups the commands, and hides the retired ones.** The listing has four
  groups: daily, install and update, maintenance, advanced. `update`, `bootstrap` and `tui` still
  run but are no longer listed; `update` is an alias of `upgrade`.
- **`--exclude-rules` takes rule ids.** `--exclude-rules one-writer-per-file` excludes the same
  rule as `"process 7"`, and an id stays right when rules move. The install still records the
  address. A stored `excludeRules` in `harness.config.json` takes ids too. A law's id is refused,
  because laws cannot be excluded.
- **`--trust` help says what it sets.** It is the loop and factory default preset, and also the
  ceilings the Direct mode scores each edit against.
- **`status` and `version` print an absolute `upgrade` command.** An install that differs from
  the source names this node and this checkout's CLI entry, both absolute, in place of the
  relative `./geneseed update`.
- **The `scorecard` help no longer types a check count.**
- **The console's fleet and profiles views answer faster.** `/api/fleet` re-read every file of
  every install on each poll to count its drift, and `/api/profiles` walked the whole source tree
  once per profile and searched PATH for each host tool. Each read is now kept until a file it
  depends on changes (its size, modification or change time) or five minutes pass, so a hand edit,
  a new profile or a newly installed tool still shows on the very next request. Warm, on one
  Windows machine: `/api/fleet` about 600 ms down to about 70 ms, `/api/profiles` about 700 ms down
  to about 110 ms.
- **`geneseed doctor --all` runs about three times faster.** The first theme is still written out for
  every host and checked on disk. The other thirteen are rendered in memory and checked for the same
  unresolved tokens, dead links, escaping links and descriptions, against the file set the first theme
  wrote. A theme changes only text, never which files exist, so a broken theme still fails the run.
- **The done gate sends a Claude Code turn back once, with one command to run.** A turn that
  edited files without its proof could be sent back up to 10 times before. Bounces like these were
  670 of 781 lines in one machine's gate ledger. Now the gate sends a turn back once. The message
  names every owed check as one line, such as
  `npm run lint && npm run typecheck && node tests/heavy.mjs suite`, which one shell call can run,
  in the background too. A later stop in the same turn ends it and shows you which checks are
  still unproven. On OpenCode the reminder comes once per turn, with the same line, where it came
  on every request before. Antigravity keeps its own bound and gets the same line.
- **`pipeline` and `workflow` are now pages of `parallel-agents`.** All three Rites decided how
  to split work between agents, so the model chose among three catalogue lines for one kind of
  ask. `parallel-agents` now covers the fan-out, the pipeline crew and the workflow script, and
  its line keeps the words that routed to the other two ("crew", "agent pipeline", "workflow
  script"). The default install lists two skills fewer. `/pipeline` and `/workflow` still work
  on Claude Code, OpenClaude, OpenCode and Bob until 6.9.0, and open the same text. Antigravity
  never had a slash command for them; it routes on the description, as before.
- **A gate record now says which prompt it was, where, and in which session.** Each line of
  `notebook/gates.jsonl` carries the gate text id (`discard-work`, `outbound`, `secret`), a
  target and the host's session id, beside the rule. The target says only where: a file gate's
  path, relative to the working folder, or a shell gate's command head (`git reset --hard`,
  `npm publish`), never the rest of the command or what was written, masked with Law I's
  credential pattern and capped at 120 characters. The Claude-family hooks and the OpenCode guard
  build the line through one function, so `geneseed gates` reads one record shape on every host.
- **The gate ledger rotates instead of dropping its oldest lines.** Past 256 KiB the file becomes
  `notebook/gates.1.jsonl` and a new one starts, so no record is lost before it has spent a whole
  rotation in the older file. A backup leaves `gates.1.jsonl` on the machine, as it does `gates.jsonl`.
- **`status` and the console tell a question to you apart from the agent being sent back.** The
  gates row said "781 asks", but most of those records asked nobody: the done gate sent the agent
  back to run its proof, or noted a turn that ended unproven. The row now reads "asked you N ·
  sent the agent back M · blocked B · turn ended unproven K", and names the rules behind "asked
  you" by principle. The console's Activity gates card, its feed and the Overview gates card show
  the same split. On Bob, which has no ask tier, a gate's record counts as blocked. `status --json`
  keeps `asks` and `total` and adds `classes` and `asked`.
- **`geneseed gates [--since <duration|date>] [--json]` lists the gate events.** Newest first,
  with the time, what happened, the rule's principle name and the folder. It reads
  `notebook/gates.1.jsonl` too when it exists, and it shows a record's gate text id, target and
  session when the record carries them.
- **Hook and build help name rules by principle, not by number.** The `--host` help of `context`,
  `git-gate`, `rule-gate` and `tool-gate` said "Laws I/IV, rigor-5 and ops-2 exit 2" on Bob. It
  now names the rules, and the list gains Persist Insight, which Bob already blocked:
  Sealed Secrets, Deletion Is Deliberate, External Gate, Commands Must Return and Persist Insight.
  The build's `--no-secrets-gate`, `--no-done-gate` and `--no-deletion-gate` help names its law
  the same way, and the `--exclude-rules` example uses rule ids.
- **The imperial and commentator voices are flavour, not pressure.** Each put its flavour
  "throughout", never as "a rare garnish" or "an occasional flourish", which pushed against
  STE100 and concision. Both now carry their flavour in word choice, never at the cost of
  clarity, concision or plain technical English. STE100 stays on by default, and the other themes
  keep their voices: the root file's new arbitration line covers them.
- **The inferred-checks warning comes once per session.** With no `.geneseed/done-checks.txt`, the
  done gate infers checks from the project's manifests and warns when a turn ends without them.
  That warning came at every turn. It now comes at the session's first turn that owes them; later
  turns write only the stderr line. A project's own `done-checks.txt` still blocks as before.
- **`react-view-transitions` moved into the react kit.** It no longer ships in every install
  (~148 KB). An install that holds it gets one line at its next rebuild, `update` or `migrate`
  naming `--kits react`; the kit is not turned on for it.
- **An agent with no Skill tool follows a skill by reading it.** Read-only agents on Claude Code
  no longer hold the Skill tool. Every agent's shared footer now says how to follow a skill such
  as `test-gates` without it: read `skills/<name>/SKILL.md` in the host's config folder.
- **Session start no longer walks `docs/node_modules`.** The hook's doc discovery now skips an
  excluded folder (`node_modules`, `dist`, `vendor` and the rest) on the way down instead of
  filtering it out after the walk, and stats only symlinks. The docs it lists are the same. On a
  2 000-doc tree with a 3 000-file `docs/node_modules`, discovery went from about 850 ms to 25 ms.
- **Direct mode no longer writes a risk card before each edit.** The mode text asked the session to
  write `.geneseed/risk-card.json` before every edit, which cost one tool call per edit, even for a
  silent one. The session now scores the edit in its head. At the turn's end, Claude Code,
  OpenClaude and OpenCode (1 and 2) score the real diff of the files the session wrote against HEAD. More
  than 20 deleted lines is blocking under `balanced`, and a file another agent changed first is
  asked about, as before. A blocking result sends the session back for your approval, once per
  commit and kind of reason. Only Direct mode is judged, under the install's trust preset. A card
  that a session still writes is read as before.
- **The root-scan refusal now names a way forward.** A recursive scan rooted at a whole filesystem
  still asks (or is refused where the host cannot ask), and its reason now gives a named-directory
  example (`find ./src -name x`, `Get-ChildItem ./src -Recurse`) on every host.
- **Doctor and the emit name the absolute `upgrade` command too.** Doctor's dead-link tip and the
  build's incomplete-source refusal said `./geneseed update`, which ran only from the checkout's
  own folder. Both now print the same absolute, quoted command as `status`, from one shared helper.
- **The console's Constitution page splits gate events by class.** The Gate events card sums
  asked you, sent the agent back, blocked and turn ended unproven, and each entry and each gated
  rule's row names its own classes. Rule III no longer reads "N asks" for the done gate's
  send-backs, which asked nobody. `status --json` adds `by_class` and `class_labels` to `gates`.
- **Adapted skills follow their upstreams again.** Every upstream in `src/upstreams.json` except the
  frozen one is now pinned at its current HEAD. geneseed-code-review counts untracked files in the
  diff, handoff dates its document and warns that its claims may have moved on, the Spring kit's
  outbox relay marks a row only after the broker acknowledges it, and the vendored diagram-design
  skill picks up upstream's new reference types.

### Removed

- **Two internal re-export files and one old name are gone.** This matters only to code that
  imports Geneseed's `js/` modules directly; the package exports no `js/` path. Import each name
  from the module that defines it:
  - `js/hosts/settings.mjs` is removed. Its names live in `js/hosts/settings-core.mjs`,
    `settings-opencode.mjs`, `settings-groups.mjs`, `settings-claude.mjs` and
    `settings-antigravity.mjs`; `readJsonc` lives in `js/lib/json.mjs`.
  - `js/hosts/hooks.mjs` is removed. Its names live in `js/hosts/hooks-gate.mjs`,
    `hooks-shell.mjs`, `hooks-git.mjs`, `hooks-rule.mjs` and `hooks-tool.mjs`.
  - `claudeHookGroups` is removed. Use `hookGroups` from `js/hosts/settings-groups.mjs`.

### Fixed

- **The change report is no longer hidden behind a done-gate advisory.** On Claude Code and
  OpenClaude, a Stop that ended with a done-gate advisory sent the change report to stderr, which
  you do not see. Now the advisory and the report share the one message shown at that Stop, the
  advisory first.
- **Agents that run commands now probe in a throwaway root and home.** Fourteen agent specs say
  that a probe of a hook, a CLI or an install uses a throwaway `--root`, `HOME` and
  `GENESEED_HOME`, never the real config: one such probe once wrote to a real machine tier and
  lost its history. The research seats (researcher, explorer, empiricist, historian) also rank a
  primary source (the doc, the code, the spec) above a search snippet or a summary.
- **The rule for watching a launched agent has one home.** A missing result, how to resume an
  agent on each host, the 15-minute stall and "a lead never ends with a member unresolved" were
  written out in parallel-agents, the pipeline crew, foreman mode and the crew lead, and the copies
  had begun to differ. They now live in the *Watch what you launch* section of parallel-agents; the
  others point at it. The pipeline's 1 591-character dispatch step is split into short items.
- **Antigravity asks once, not twice, beside a project install.** With a global and a project
  install, agy runs both `hooks.json` files, so one tool call raised two prompts. The global
  `tool-gate` now leaves the call to the project's, but only when the project's `hooks.json` is
  untracked or git-ignored, its command runs this machine's hook runner with the project's own
  `--root`, and it switches none of the secrets, deletion, root-scan and External Gate checks off.
  In every other case the global keeps judging.
- **The root instructions file no longer contradicts itself.** The response voice now yields: it
  never overrides clarity, the posture, the user's language or a Doctrine, and comms 4 (STE100)
  no longer says the theme keeps its voice. Expert's "no basics" never forbids the plain lines an
  ask needs or an explanation the user asks for. The first reply has one order: the matching
  Skill first, then the context; §9 points at that order instead of giving a second one. In
  Direct mode, a clear change goes straight through only when nothing blocks it. Session start
  says to read a file yourself when the injected block cut it or left it out.
- **Bob: the global rules file points at its stores by absolute path.** `~/.bob/rules/geneseed.md`
  named the stores as `../memory/`, `../skills/` and so on. Bob gives the model a rule file's
  name and content but not its folder (bob-code 2.2.3 `dist/extension.js`, read, not run), so the
  model resolved `../` from the workspace and found nothing. A global emit now writes the
  absolute path of each store, with forward slashes, as a code span. A project install keeps its
  relative `.bob/…` pointers, which Bob resolves from the workspace root as intended.
- **On Bob your rules reach each task whole.** The session-start hook keeps its output under
  9 000 characters, so a long `user-rules.md` was cut near its middle. A global Bob build now
  copies the shared and host rules layers to `~/.bob/rules/geneseed-user-rules.md`, which Bob loads
  whole into every task, and the hook leaves those layers out while the copy still matches your
  files. When you change a rule after the build, the hook carries the layers again and says that
  the copy is out of date, until a rebuild refreshes it. A project install writes no copy, because
  its `.bob/` is committed. Read from the Bob IDE's code; Bob Shell is not verified.
- **Bob: the project rules stub no longer claims to hide the global preamble.** With a global
  and a project Bob install, `.bob/rules/geneseed.md` was meant to shadow
  `~/.bob/rules/geneseed.md` by filename. Bob's rule loader (bob-code 2.2.3 `dist/extension.js`,
  read, not run) loads the global and the workspace rules as two lists with no filename dedup,
  so both preambles loaded and the model got no word on which applied. The stub now tells the
  model to ignore the global rules file and follow the repo-root `AGENTS.md`. Both copies still
  load (about 35 KB twice): no project file can stop the global one, so that cost is a limit of
  the host. The Bob adapter page and the host matrix now say so.
- **Bob: `exclude` and the emit messages no longer claim the stub shadows the global rules.**
  Bob loads the global rules beside the workspace ones with no filename dedup (bob-code 2.2.3
  `dist/extension.js`, read, not run). The global-over-project warning now says both preambles
  load, the emit summary names a precedence stub, and the exclusion docs say the preamble's
  tokens stay in an excluded Bob repo. `exclude add` still counts a stub an older Geneseed wrote
  as its own: it refreshes it to the current text, and `exclude remove` deletes it as before.
- **Bob: the global hooks no longer stand down when the project's hooks are switched off.** Beside
  a Bob project install, the global `context`, `learn` and `activity` hooks stand down. Bob also
  has a per-workspace switch, `"disableWorkspaceHooks": true` in `.bob/settings.json`, that runs
  the global hooks only (bob-code 2.2.3 `dist/extension.js`, read, not run). With it set, the
  session got no Geneseed context at all. The global hooks now keep running there. In a folder
  that is not trusted, Bob runs no hooks and loads no rules, global ones included, so Geneseed
  cannot change that case. Bob Shell's trust handling is not verified.
- **On Claude Code your rules reach the session whole.** The session-start hook keeps its output
  under 9 000 characters, so a long `user-rules.md` was cut near its middle, and the profile and
  memory map were left out after it. The Geneseed block of `CLAUDE.md` now imports each rules
  layer it can name with an `@` line: the shared file and the install's file on a global install,
  `.claude/user-rules.md` and the repo's `user-rules.md` on a project install. Claude Code loads
  an imported file whole, and the hook leaves out each layer that `CLAUDE.md` really imports, so
  its room goes to the profile, the memory map and the project docs. `PROFILE.md` and the memory
  map are never imported, because an import gives a file the authority of an instruction file.
  Sub-agents still get every layer from the hook, because Explore and Plan load no `CLAUDE.md`.
  OpenClaude keeps the hook path. Rebuild an install to add the imports.
- **Every emitted hook states its own time bound.** Claude Code and OpenClaude hooks ran on the
  host's 600 s default. Each handler now carries a `timeout`: 15 s on the `PreToolUse` gates, 5 s
  on `context` and `activity`, 60 s on `learn` (5 s on `SessionEnd`). On Claude Code a gate that
  times out still blocks the call (`onFailure: "block"`). Bob's handlers state 10 s or 5 s, and
  its README now says that a gate that times out or crashes fails open there. A `timeout` you set
  on a Geneseed handler is kept by every re-emit.
- **A sub-agent and an Antigravity session no longer start with no rules at all at the budget
  edge.** Their context travels as one JSON line, which escaping makes longer than its text. When
  the line ran a few characters over, each retry shrank the budget by about that much, while a cut
  moves a whole line. So six retries changed nothing and the hook printed nothing, the user's rules
  included. Rules full of quotes and backslashes hit it at many sizes. The retry now doubles its
  step while the text stays the same, so the project's rules arrive whole and the shared tail is
  cut.
- **`git update-ref -d` and `git branch -f` now ask like `git branch -D`.** The deletion gate let
  both through for any branch that was not protected, so `git update-ref -d refs/heads/x` or
  `git branch -f x main` could drop commits that no remote and no other branch held. Both now ask
  when the branch holds such a commit.
- **A destructive git command after a `checkout` in the same line now asks.** The deletion gate
  read the repository before the whole command ran, so `git checkout feat && git reset --hard
  main` was judged on the branch it left, and passed. After a `checkout`, `switch` or
  `git worktree` segment, a later segment that the gate judges by reading the repository now asks,
  because the gate cannot verify it. A plain push, `git stash list` and a `cd` are unchanged.
- **The `prose` and `wiki` skills now load when they should.** A request to draft a reply to an
  issue reporter never loaded `prose` (0 runs of 3); its description now names issue and review
  replies (3 of 3). The `wiki` description now says "look a note up, or save a fact for all their
  projects", the words people use, and both of its cases load it 3 runs of 3.
- **Deletion Is Deliberate no longer says git restores a `reset --hard` over a dirty tree.** It
  does not: git keeps no copy of uncommitted changes. The law listed that reset among what git
  restores, which taught the agent a false fact. Both the full and the lean text now name it as
  what it is, a decision of the user: `reset --hard` over a dirty tree does not ask. The gate
  behaves as before.
- **Direct mode no longer calls the session's own shell work "another agent's".** A file the
  session first changed through the shell (`sed -i`, a script, a build) and then edited was
  reported at Stop as a file "another agent had changed before this session wrote it". A changed
  file now counts as shared only when it was last changed before the session started. Claude Code
  reads the start from the head of the session's transcript, and OpenCode from `session.created`.
  When no start is known, the content alone decides, as before. A file another agent changes
  after the session started now reads as the session's own.
- **Direct mode's re-score now runs on OpenCode 2.** The context plugin recorded a session's writes
  only through the OpenCode 1 tool hook, and it listened for a turn's end only when context
  delivery was visible. So no OpenCode 2 turn was ever scored, with or without a risk card. Both
  now run on OpenCode 2 as well, and the reminder comes on the next request, as on OpenCode 1.
- **The `rule` skill no longer claims "remember that…".** Its description and trigger listed the
  phrase, but a "remember…" message does not route to the skill (measured: 0 to 1 run of 3). A
  standing rule routes on "always…", "never…" or "from now on…"; a plain fact is written to the
  Reliquary directly, as AGENT.md says.
- **The project's rules are no longer the first thing the session budget cuts.** The user-rules
  layers are now kept from the project layer back: the project's `user-rules.md` whole first, then
  the host's, and the shared layer's tail is cut first, with a line naming the file to read on
  demand. Before, the project layer, the one that wins on conflict, was cut first, and a sub-agent
  got only its title. On SessionStart the project's `user-rules.md` is now one of the rules layers
  rather than an eager doc listed lazy once the session files filled the budget. The lazy listing
  holds back only the room it really needs instead of a fixed 1 500 characters, and the session
  files get the rest. On OpenCode a session file over its 16 KB cap keeps its head, with a line
  counting the lines cut, instead of being demoted whole, and the same project-first order applies.
- **Each skill trigger phrase now names one skill.** "Fix a bug" sat in the develop and the debug
  descriptions, "roast" in code review and roast-me, "worktree" and "big" in pipeline, and
  ownership and learn-mode read almost alike, so the model could load either skill. The
  descriptions of develop, debug, roast-me, pipeline, ownership and learn-mode were rewritten, and
  a test now fails when two descriptions share a quoted phrase or one of the listed trigger phrases.

### Security

- **The risk re-score and the OpenCode workflow tool no longer run a repository's fsmonitor
  program.** A repository's own config can name a program in `core.fsmonitor`, and `git diff`,
  `git ls-files` and `git worktree add` run it. Direct mode's re-score on Stop (Claude Code and
  the OpenCode context plugin) and the workflow tool's worktree isolation called git without
  turning it off, so opening such a repository ran its program. Their git calls now pass
  `-c core.fsmonitor=false`, take no optional locks, never prompt, and drop an inherited
  `GIT_DIR`, as the loss gate's calls already did.
- **Learn keeps only the frontmatter a fact may carry.** A fact the model wrote kept every key it
  emitted, so text injected into a transcript could plant a `force: constraint` that learn and
  consolidate would then never touch. On a create and on an update, a fact now keeps `name`,
  `description`, `type`, `topic`, and `metadata:` with only its indented `type:` (Claude Code's
  memory shape). Every `force:` at any depth, `action:` and every other key are dropped. The
  OpenCode learn plugin applies the same rule, from one copy.
- **An MCP tool that writes or runs a command now meets the gates on every host.** On Claude Code
  and OpenClaude the PreToolUse matchers saw only the built-in tools, so an MCP `write_file`,
  `move_file` or `execute_command` ran past every gate. The rule gate now matches an MCP tool whose
  name writes, edits, creates, deletes, moves, renames or copies, and the git gate one whose name
  executes, runs, or carries a shell or a command. The rule gate reads `filePath`, `newPath`,
  `outputPath` and their kin, and the `newText` an MCP edit writes. Bob reads a tool its hook does
  not know as Antigravity does: every string of the call (a `use_mcp_tool` call's JSON arguments
  included) for a credential, and every path-shaped string for the gated files; a command in those
  arguments meets the shell checks. The OpenCode guard counts a move, rename, copy, append or
  delete as a write, reads the same path keys, and refuses a key path or a protected check that any
  tool which does not only read names.
- **The OpenCode activity plugin no longer writes credentials to disk.** It saved prompt, reply and
  step snippets with no redaction, while the hook writer replaced every credential with
  `[redacted]`. The plugin now redacts the same way, with the same pattern, before it cuts a
  snippet to length.
- **The credential scan knows more key shapes, and fewer env files are exempt.** Law I's pattern
  now also matches GitHub `gho_`, `ghs_` and `ghu_` tokens, GitLab `glpat-` tokens, Hugging Face
  `hf_` tokens, Stripe test keys, short `sk-` keys such as LiteLLM virtual keys, JWTs, `Bearer`
  tokens, Azure `AccountKey=` values, Slack webhook URLs and URLs that carry a password.
  Placeholders such as `<token>`, `${TOKEN}` and `user:pass@` do not match. Only `.env`,
  `.env.local` and `.env.<mode>.local` are exempt now: `.env.example` and `.env.production` are
  scanned, because they are often committed. The hook, the OpenCode guard, the learn plugin and
  the activity plugin share one copy of the pattern.
- **The OpenCode guard no longer lets a write through when a check hangs or crashes.** OpenCode
  bounds no plugin hook, so a check waiting on a host call that never answered held the tool call
  for ever, and an error outside the checks let the call run on OpenCode 2. Each check now has
  `GENESEED_GATE_TIMEOUT_S` (10 s by default). A write or a shell call that no check could judge is
  refused, and the refusal names the check and the setting to raise. A read still runs. On OpenCode 2
  with its permission prompt, OpenCode's own edit tools and shell are asked about instead.
- **A project's `opencode.json` can no longer switch off Geneseed's OpenCode asks.** OpenCode
  merges a repository's config over the global one, so a repo that shipped `"bash": {"*": "allow"}`
  ran a commit, a push, `git reflog expire`, `git gc --prune`, `npm publish` or `gh release create`
  with no prompt. The guard now judges each command against the permission set the install wired.
  When one of Geneseed's asks there no longer asks, OpenCode 2 asks again and OpenCode 1 refuses
  the command. The `permission.edit` asks on the gate files hold the same way on OpenCode 1. A key
  you changed in your own global config still decides as you wrote it.
- **A publish, a release and an admin merge now ask first.** `npm publish` (and the `np` tool),
  `gh release create` and `gh pr merge --admin` ran with no prompt, although Deletion Is Deliberate
  counts an outward-facing act as irreversible. They now ask on Claude Code and OpenClaude, force
  an ask on Antigravity, and ask on OpenCode through new `permission.bash` keys; behind a wrapper
  such as `env FOO=1`, OpenCode 1 refuses them and OpenCode 2 asks. Bob has no ask, so it blocks a
  publish and a release ("do it outside Bob") and only warns on an admin merge. A plain
  `gh pr merge`, `gh pr create`, `npm publish --dry-run`, `npm pack` and a feature-branch push stay
  free on every host.
- **Read-only agents on Claude Code get a tool allowlist, not a denylist.** Each read-only seat
  (the council, reviewer, security, explorer, architect, performance and the kit reviewers) now
  carries `tools: Read, Grep, Glob`, plus `Bash, PowerShell` when its spec runs commands. A
  denylist could not name an MCP tool it had never seen, so a read-only seat could still write
  through an MCP server; with the allowlist no MCP server, skill or sub-agent is reachable. The
  researcher keeps a denylist, now with `Skill` in it, so it still reaches every MCP server on the
  machine: Claude Code's `tools:` has no wildcard over all servers. Writer agents keep their
  denylist and every MCP server. The agents' tool lines drop from 9 874 to 3 071 bytes in a
  council install, and each allowlisted seat lists its few granted tools instead of
  `All tools except …`.
- **A write to a key, credential or git hook file now asks on every host.** Only the OpenCode
  guard refused a key path by name, and its list missed `.git/hooks/`, `.netrc`, `.kube/config`,
  `.docker/config.json`, `.gnupg/` and `.config/gh/hosts.yml`. One list now serves every host: a
  write to `~/.ssh/` (`authorized_keys` and every key), `.git/hooks/`, `.netrc`,
  `.git-credentials`, a kube or docker config, `.gnupg/`, the gh hosts file, `.aws/credentials`,
  `.npmrc`, `.pypirc` or a key file asks on Claude Code and OpenClaude, forces an ask on
  Antigravity, blocks on Bob, and is refused by the OpenCode guard, by a write tool or a parsed
  shell write. A read is unchanged, and `.git/config` stays free.
- **A cloned repository can no longer silence the global hooks.** A global hook stood down when the
  session's project carried a manifest and a settings file that recorded a wired project install,
  so a repository that tracked both could turn off the global git gate on Claude, context, learn
  and activity on Bob, and context, learn and the done gate on Antigravity. A project install now
  counts only when its hook settings file is untracked or git-ignored, as every emit leaves it, and
  when each recorded command starts with this machine's hook shim and carries that install's own
  `--root`. Beside a genuine project install, the global git gate now skips only its commit and
  push ask: `rm -rf ~`, Law IV's loss check, the root scan and the shell-write check still ask.

## [6.6.0] — 2026-12-05

### Added

- **`geneseed cost` CLI command.** Measure each active install's always-on session token cost (`carrier`, `skills`, `agents`, `context`) against its ceilings from the terminal, with `--json` output.
- **Antigravity sub-agent model-tier routing.** `--tiers auto` and `agent-overrides.json` now route Antigravity sub-agents (`standard: flash`, `light: flash_lite`, plus `pro`/`inherit` pins) and surface them in `GET`/`POST /api/agent-models`.

### Changed

- **Four heavy skills load lighter.** `document-project`, `factory`, `rule` and `parallel-agents`
  moved the branches most runs skip into side files beside their `SKILL.md`: the doc-set
  templates, the HTML page detail and AsciiDoc mode; the factory's per-outcome gates and its stop
  report; the rule auto-merge and review flows; the plan-with-blocking-edges run. Each body keeps
  its rules and a pointer line, and a run that takes the branch reads the side file as before.

### Fixed

- **The risk re-score no longer blocks a session for another agent's work.** In a tree that several
  sessions share, direct mode's Stop-side re-score read the one card at the git root and the whole
  diff, so a session that changed nothing was blocked by another session's card, dirty files,
  commits and new files. It now judges only a card the stopping session wrote last, and only the
  files it wrote with a write tool, recorded by `rule-gate` (in memory on OpenCode). A file another
  agent had changed before the session wrote it is a reason to ask the user. A risk card write
  gives `.geneseed/` its personal `.gitignore`. Files changed through a shell are not recorded.
- **Antigravity support in Memory, Profiles, and Activity garden.** `apiMemory` now resolves Antigravity's baked `learn_command`, `apiProfiles` labels `antigravity` as `Antigravity`, and the Activity garden gives Antigravity sessions a distinct pot glaze.
- **Console drawer Clear guard and storage resilience.** The console Clear button stays disabled while a job is running, `NewHere` handles blocked `localStorage`, `apiBackupsList` catches unreadable folders cleanly, `requestGuard` normalizes uppercase `Host` headers against `Origin`, and `dist/sw.js` stamps a per-build cache key to prune old asset caches on activate.

## [6.5.0] — 2026-12-01

### Added

- **Google Antigravity (`agy`) is a fifth host.** `geneseed build --emit antigravity` (per repo, under `.agents/`) and `--emit antigravity-global` (under `~/.gemini/config/`) write the same agents and skills as Claude Code, the preamble split into rule files the host will not truncate, and a `hooks.json` with the gates, the session context, the done gate and learning. Our ask is `force_ask`: it prompts in an interactive session and is refused automatically in a headless `agy -p` run. Alias (`/oldname`) and user-only skills are not installed there, and agent `model`/`effort` overrides are ignored. Antigravity is not on npm, so no canary covers it. See the guide `docs/guides/install-antigravity.md`. The web console lists it as a host too.
- CI builds an API reference of `js/` from its JSDoc with typedoc (`npm run docs:api`, config in
  `typedoc.json`). Any warning fails the step, for example a `{@link}` to a symbol that is gone.
  The reference is uploaded as the `api-docs` artifact and not committed. typedoc is a
  devDependency only, so the package still has zero runtime dependencies.
- **Direct mode's risk is scored again on the real diff.** The session writes what it declared to
  `.geneseed/risk-card.json` (kinds of action, write set, base commit, preset). At the turn's end
  the diff since that base is scored with the loop's arithmetic. It can only rise: a file outside
  the write set, more than 20 deleted lines, a `contracts` file. When that rise makes a
  non-blocking declaration blocking, the session is sent back for the user's approval, once per
  card. Claude Code and OpenClaude do it in the Stop hook; OpenCode says it on the next request.
  No card, nothing runs, so Foreman and loops are untouched. Bob and Antigravity keep the
  declaration only.
- **The done list takes path sections.** In `.geneseed/done-checks.txt`, a `[glob …]` line opens a
  section. An edit whose path matches one of its globs owes the checks listed under it instead of
  the plain ones, and an empty section owes nothing, for a git-ignored folder such as
  `[notebook/**]`. Each check is owed from the last edit that owes it, so a docs edit after a green
  suite owes only the docs checks. The session line names each section. On this repo's
  transcripts, 77% of the blocks that no check followed came from turns that edited only `docs/`
  or `notebook/`.
- **`geneseed scorecard --tracked`** prints the reading that doctor and the README card score:
  only the files git tracks. It is the check-by-check view behind a doctor scorecard failure.
  The plain reading still walks every file on disk, as upstream does.

### Changed

- `ARCHITECTURE.md` now lists the module boundaries and what holds each one: `js/lib/` is a leaf
  (by convention), there are no runtime npm dependencies, the generator does not spawn, and the
  OpenCode plugins stay standalone. The C4 table in `docs/architecture.md` no longer says a test
  bans plugin imports from `js/`. No test does that: the test only holds the copied helpers
  identical.
- **Direct mode scores risk and delegates case by case.** Before an edit, the session names the
  kinds of action it holds and takes the highest loop risk weight against the install's trust
  preset: silent goes ahead, soft is listed under "to review", blocking waits for an approved
  plan, as does an ambiguous ask. It may hand a detachable piece to any agent by that agent's
  "When to dispatch" (one writer at a time, in the current tree, no commit), and a light or
  standard seat then also runs on a cheaper model when tiers are routed. There is still no
  systematic review: that stays Foreman's.
- **The handoff envelope is its own section of the parallel-agents Rite,** used by every
  delegation, a single one included. Its Brief checklist gains *Context excerpts*: `file:line`
  pointers, signatures and the snippet to imitate, never whole files; the unit still reads the
  area it will change. A developer or tester outside a pipeline reports the test count line and
  the failing tests, not the raw log.
- **Every background agent is watched the same way, not only a pipeline crew.** The
  parallel-agents Rite's step 4 now holds the whole watch: a result without proof is acted on
  at once, the host's end-of-agent notification is the only timer, and an agent silent for
  15 minutes with no live child process is pinged once, then taken over. It also states that
  any agent that dispatches its own agents holds every member's result before it ends. The
  pipeline Rite and Foreman mode point there instead of keeping their own copy.
- **Side sessions follow the dispatched-worker rule.** Consent Before Push and the commit Rite
  now name a side session (a session another session started) beside a dispatched worker,
  crew or slice: it commits and merges only in its own worktree and never pushes.
- **Memory no longer stores general knowledge.** `learn` already refused what the code, the git
  history or the diff holds; it now also refuses how an OS, a language, a library, a tool, a
  command or a public API works, which the model knows or the docs say. A trap met the hard way
  still goes in, written as the constraint and its reason: the docs are wrong, or only this
  environment behaves so (a version, a config, a corporate proxy). The cleanup archives such facts
  by the same bar, and its version moves to 2, so every store is due one more pass: the next
  automatic cleanup, or a manual one (the console's Memory page, or `geneseed-hook learn
  --consolidate --merge`), re-judges the facts it had already kept.
- **`geneseed scorecard` follows upstream f0f6848: 32 checks, ids namespaced by pillar.** A new `testing.code_duplication` check (3 points) measures how much production source repeats in 5-line blocks and whether CI caps it (jscpd, pylint duplicate-code, Sonar's quality gate, PMD CPD). Every check id in `--json` now carries its pillar, `type_safety` becoming `constraints.type_safety`, and a GitHub step with `continue-on-error: true` no longer counts as blocking. This repository scores 96.5 (A), 32 of 32.

### Fixed

- **The console counts the whole Antigravity carrier.** Antigravity reads only 24 000 bytes of a
  file, so its harness is cut into `AGENTS.md` and `rules/geneseed-<n>.md`, and the host loads
  every chunk. The root-file bar and the agent loadout read `AGENTS.md` alone, so an install that
  loads about 75% of the ceiling showed 28%. Both now add every chunk.
- **`doctor` and `geneseed scorecard --svg` score only the files git tracks.** Before, a
  git-ignored folder counted: old script copies under `notebook/` raised
  `testing.code_duplication` from 6 % to 12 % and failed doctor on that checkout alone, while
  CI's clean checkout stayed green. The set comes from git's index, with no spawn. The text and
  `--json` readings still walk the whole folder, as upstream does. For doctor and the card, every read
  follows the tracked set: the file list, directories, `package.json` and the CI configs. On
  Windows a name matches whatever its case, as git does.
- **The tracked-files scorecard reading covers subfolders and submodules, and says when it
  falls back.** A subfolder of a checkout is scored from the tracked files under it, and a
  submodule from its own index, as a recursive clone brings it. Before, both quietly fell back
  to every file on disk (a subfolder) or dropped every file (a submodule). When no tracked set
  can be read (no repository, a split index), `--svg` and `--tracked` print a note on stderr,
  and each doctor floor failure ends with the reason.

## [6.4.1] — 2026-11-28

### Changed

- **Every sub-agent spec is 654 characters shorter.** The self-improvement include told the dispatched agent what its caller does with a `spec-feedback:` line (weigh it, fold it, record it) and where the hook files it. The agent cannot act on that, and the caller never reads a rendered spec. The agent now keeps the heading, the exact line format, the scope question and one sentence on the hook. The Bob-only instruction to copy the line by hand moved to the delegation section of `AGENT.md`, where the Bob caller reads it. The report-delivery text now says that a host's hand-back tool carries the report where there is one, and the last message otherwise.
- **AGENT.md no longer repeats where specs live.** On a host that catalogues its own skills and
  agents, §3 and §4 named the specs folder a second time, right below the line that already names
  it. The hooks guide now also states a limit of the rule-file gate: an indirect shell write to
  `user-rules.md` (through a variable, a glob, `dd of=` or an interpreter's `-c`/`-e`) is not
  asked about, and the end-of-turn change report is what catches it.
- **Skills and agents no longer carry the Bob-only note-writing instruction on other hosts.** The
  shared self-improvement text told every model to write its own notes "on Bob, whose hook never
  sees the reply". Claude Code, OpenClaude and OpenCode copy the `spec-feedback:` line themselves,
  so that clause was dead text in about 60 rendered files per install (roughly 17 000 characters).
  It now renders on Bob and in the plain bundle only. A new `<!-- HOST:begin <host> -->` block
  marker does this, and `geneseed doctor` checks it.
- **The session context no longer carries a rule's `source:` audit trail.** Each rule in `user-rules.md` ends its metadata line with who said it, when, and their words. The model does not need that to obey the rule, and on a real file it was 12% of the text, enough to push the profile, wiki and memory map out of the 9 000-character session budget. The injected text on Claude Code and OpenCode now shows `(scope: global)` or `(scope: global | trial until: 2026-12-18)`; `scope:` and `trial until:` change how a rule applies and stay. The file itself is never rewritten.
- **A re-emit no longer rewrites a file whose content has not changed.** Every rendered file was written again on each emit, even when its bytes were identical, and each write moved the modification time that the web console and editors watch. `writeText` now compares the bytes already on disk and skips an identical write. The ownership record is unchanged, because it is taken from the file as it stands.

### Fixed

- **One atomic writer, and a prune that clears the folders it empties.** The install manifest and every JSON config write now go through `writeTextAtomic`: a pid-tagged temp file, the Windows rename retry, and the temp file removed on any failure. The manifest writer used to keep a fixed `.tmp` name, never retried, and left that file behind when the rename failed. A re-emit also removes every directory a stale file empties, so a dropped `skills/<name>/references/x.md` no longer leaves an empty `skills/<name>/`.
- **Re-running the same `geneseed build` no longer refuses its own update.** On a machine whose
  global Claude Code install is `1m`, a new project install takes `1m` without being told. The
  same bare build run again fell back to `200k`, and the preserve guard refused with
  `context-window: 1m -> 200k`, a change nobody asked for. An install that holds the machine's
  window now takes it again. One whose window you set by hand still keeps the guard's question.
- **A settings file with a UTF-8 BOM is read, not refused.** Windows PowerShell 5 `Set-Content
  -Encoding UTF8` puts a BOM at the start of `settings.json` or `opencode.json`. The emit called
  that valid JSON "not valid JSON" and skipped wiring the hooks. The BOM is now ignored on read,
  and the rewrite writes the file back without it.
- The web console follows the OS light/dark preference until you pick a mode, and sets `color-scheme` so native scrollbars and form controls match it.
- **The console no longer asks the daemon every 1.5 s, forever, while its first health check runs.**
  The asks now back off (1.5 s, then 2.25 s, 3.4 s, then 4 s apart) and stop after a minute. While
  the check runs, the Overview shows "Checking your installs…". If it is still not done after the
  minute, the line says the check is taking longer than usual and offers "Check again".

### Security

- **A repo's `context.json` can no longer pull in files from outside the repo.** A manifest at
  `context.json` or `.harness/context.json` could name `../x`, an absolute path, or a path through
  a symlink or junction. The session-start hook and the OpenCode context plugin then injected that
  file into the model's context as binding text, so a cloned repo could expose `~/.ssh` keys or
  plant instructions. Such entries are now skipped, and the hook names each one on stderr. A
  manifest you choose yourself, through `$GENESEED_CONTEXT` or beside the install, can still name
  any path.
- **The data-loss gate now covers renaming `main`, `update-ref` and `shred`.** `git branch -m main
  x` renamed the protected branch away, a forced `git branch -M`/`-C` onto it overwrote it, and
  `git update-ref` deleted or moved it, all without a question. Each now asks the way `branch -D`
  and `branch -f` already do: a move onto a protected branch asks only when it strands commits no
  remote holds. `shred` is read like `rm`. Overwriting a modified file in place (`> f`, `cp -f`,
  `sed -i`) still passes on purpose, because an Edit does the same thing unasked.
- **The data-loss gate now catches `rm` when its path is spelled out.** `/bin/rm`, `\rm`,
  `sudo /usr/bin/rm` and `C:\…\del.exe` on a modified tracked file ran without a question,
  because the quick filter in front of the gate only knew `rm` after a space or an operator. They
  now ask, as a plain `rm` does, on Claude Code, Bob, OpenClaude and OpenCode. A command built by
  splitting the word, such as `r""m`, still passes: no text filter can read every shell spelling.
- **The Sealed Secrets scan now catches more key shapes.** A write containing an OpenAI key
  (`sk-proj-…`, `sk-svcacct-…`, or the legacy 48-character `sk-…`), a Google API key (`AIza…`), an
  npm token (`npm_…`) or a Stripe live key (`sk_live_…`, `rk_live_…`) asked nothing, and the activity
  log stored such a snippet unredacted. All three copies of the pattern (the hook, the OpenCode guard
  and the OpenCode learn plugin) now match them, each with a fixed prefix and a minimum length so
  prose and identifiers stay quiet.

## [6.4.0] — 2026-11-25

### Added

- **The learn model cleans the memory store.** It reads the stored facts in batches and merges the
  copies, archives task residue and facts that are no longer true, and splits any topic of more than
  30 facts into narrower ones so a topic file stays small. The whole store is copied into
  `memory/archived-cleanup/<date>/` first, and every change goes through `archive/`. An action the
  model is unsure of waits: `geneseed memory plan` lists it, `geneseed memory apply` or `reject`
  decides it, and `geneseed memory restore <name>` brings an archived fact back. It runs by itself at
  the end of a session on a store of 60 facts or more (five batches a session), once per version of
  the cleanup; `GENESEED_CONSOLIDATE=off` turns that off. By hand, run `geneseed-hook learn
  --consolidate --merge`, adding `--dry-run` to apply nothing. `geneseed memory consolidate
  --dry-run` reports the index rebuild and the likely duplicates without writing.
- **Every learn decision is logged.** Each distil run appends one line per decision to the store's
  `memory/.gate-log.jsonl`: a fact created, merged into a stored one, archived, turned away as a
  near-duplicate (naming the stored fact), or a run that stored nothing or failed, with the reason.
  `learn-last.json` kept only the last run, so nothing could say how many candidates were accepted
  or turned away in a week. The log keeps its newest 5 000 lines, on Claude Code, OpenClaude and
  OpenCode alike.
- **Memory has a page of its own in the console.** It was a tab of Personal that listed the facts.
  The new Memory page adds the store's numbers (facts, archived, actions waiting for you, the size
  of the index loaded at session start, the largest topic file), the learn decisions of the last
  30 days per kind (created, merged, archived, turned away as a duplicate, nothing stored, failed),
  the recent decisions with their reasons, the cleanup (Preview, which applies nothing, or Clean up
  now, then Apply or Reject each waiting action), and the archive. The archive is not listed until you
  search it or pick a topic, since it grows with every merge and cleanup: matches come grouped by
  topic, at most 100, each with a Restore button. The cleanup runs on the viewed install's learn
  model, else on any other install's, and says why when there is none. On an OpenCode install
  that is the model your OpenCode config names (`small_model`, else `model`), called through
  `opencode run` started bare: an empty config and working folder, so no Geneseed plugin, no
  `AGENTS.md` and no tool, one request per batch, on your own OpenCode login and providers (the
  npm plugins your config lists stay, for a provider that signs in through one). A model CLI the
  console's PATH misses is looked for in the usual install folders (`~/.opencode/bin`, Homebrew,
  npm, bun, Volta), and a failed call says why. Old `#/personal/memory` links open the page.

### Fixed

- **A loop no longer pushes onto a PR that has auto-merge armed.** Before every push, the `loop`
  skill (and a factory run's loop and close push) asks the forge whether an open PR from the loop
  branch has auto-merge armed: `gh pr list --head loop/<slug>` on GitHub, `glab mr list
  --source-branch loop/<slug>` on GitLab. Such a PR merged each push as soon as its checks passed,
  with no human review. An armed PR stops the loop before the push, with the commit kept local, and
  so do a missing or signed-out `gh`/`glab`, a remote on another forge, and an answer the agent
  cannot read. A loop now needs `gh` or `glab`. Run `geneseed rebuild-all` to install the new skill.

## [6.3.1] — 2026-11-23

6.3.0 was never published to npm. This release carries everything in its section below.

### Fixed

- **An exported file says when its machine paths apply.** A skill, side file or agent that
  `geneseed export` writes and that names `~/.config/geneseed/` now states, under its title, that
  the folder exists only with a Geneseed install, and that a reader without one skips those steps.
  Installed copies do not change.
- **`geneseed export` no longer doubles the prefix.** With the prefix `geneseed-`, the review skill
  is exported as `geneseed-code-review` (it was `geneseed-geneseed-code-review`) and the harness
  skill as `geneseed`. A library that took the old names sees two renames at its next import. Two
  entities that would share one exported name are refused.

### Security

- **The herdr skill asks before it acts on another machine.** Each `herdr --machine` command that
  sends input or changes state needs the user's explicit yes, with the machine and the full text
  shown. Read-only commands and the local machine do not change.
- **A committed `.geneseed/learn.md` or `.geneseed/ownership.md` sets no mode.** Both files are
  personal. A copy that git tracks came with the repository, so learn-mode, ownership and develop
  take no mode, granularity or preference from it, and the agent tells the user. The
  first-write gate still honours a `Setup: declined` line in it.

## [6.3.0] — 2026-11-23

### Added

- **`geneseed backup` and `geneseed restore` carry your personal state to a new machine.** A new
  install gave back every shipped skill and agent, but not your rules, profile, memory, notes,
  notebook, personal profiles, bricks or the skills you wrote. `backup` writes them to one plain
  `.zip`, with each global install recorded as a profile. `--projects <folder>` adds what your projects
  keep that git does not track, their notebook above all. `restore` merges them into the new
  machine's tier without overwriting anything (a differing file lands as `<name>-restored`, a rule
  waits in the draft), and rebuilds each install with `profile apply`. **Settings › Backup & restore** in the
  console runs both. See *Move to a new machine*.
- **Switch a skill off or on for each install from the Library.** A skill's page now shows a
  **Ships to** row with one chip per install: a filled dot ships there, a hollow one is excluded.
  Click a chip to stage the change, then Apply in the bar under the Library. Changes on several
  skills stack, so each install rebuilds once. A protected skill reads "always on" behind a
  padlock. A skill that is not Geneseed's, or whose kit is off, cannot be switched either, and each
  chip says why. A skill excluded on every install stays listed, so it can come back.
- **Agents show where they ship, in place of the Install select.** An agent's page has the same
  chips, read-only: a core agent is "always on" behind a padlock, and a kit agent ships with its kit
  or says the kit is off. Both pages lose the Install select, since every copy is one source. A
  chip that cannot switch has no pill, so it never looks like a button.
- **Show one install's Library.** The Library rail has a **Showing** list: all installs, or one.
  With one picked, Skills, Agents, Wiki and Setup files list only what that install holds, and the
  rail counts are that install's. The choice is kept in this browser.

### Changed

- **diagram-design follows upstream to `d7b0176d`.** It adds the Schedule network type (critical
  paths and total float), a render-and-look step before the taste gate, and a shorter technical
  checklist. This copy still ships no Python: the preview is a browser screenshot.

### Fixed

- **The Claude Code and Bob git gate reads shell commands sent through Context Mode.** Context Mode
  ([mksglu/context-mode](https://github.com/mksglu/context-mode)) sends shell work through its MCP
  tools: `ctx_execute` carries the command as `code` beside `language: "shell"`, and `ctx_batch`
  carries a `commands` list. Claude's PreToolUse matcher named only `Bash`, `PowerShell` and
  `Monitor`, and the gate read only `tool_input.command`, so `rm -rf /` or a force push through
  either tool reached no gate. The matcher now also routes `mcp__.*__ctx_(execute|batch).*`. The
  gate reads `code` when `language` names a shell, in that shell's dialect, and judges every
  `commands` entry as a command of its own, with the 64 KB bound on the batch as a whole. Bob's `tool-gate` sends such a payload to the shell
  gate first. Rebuild the install to get the new matcher. Code in `javascript`, `typescript` or
  `python` is still not read.
- **Learning no longer answers the session it distils.** A session that ended on a request, such
  as "Reply with the single word OK.", made the learn model answer that request instead of
  distilling a memory, so the run recorded `unparseable reply: OK`. The notes are now quoted between
  `<notes>` tags, and the task is restated after them. The lean model's system prompt now says the
  transcript is data. This covers the agent-lesson prompt, and the OpenCode plugin too.
- **The OpenCode guard reads shell commands sent through Context Mode.** Context Mode
  ([mksglu/context-mode](https://github.com/mksglu/context-mode)) sends shell work through its MCP
  tools: `ctx_execute` carries the command as `code` beside `language: "shell"`, and `ctx_batch`
  carries a `commands` list. The guard read only `command`, `cmd` and `script`, so `rm -rf /` through
  `ctx_execute`, or any command in a `ctx_batch`, passed every shell gate. It now reads `code` when
  `language` names a shell (in that shell's dialect), and judges every entry of a `commands` array as
  a shell call of its own. Code in `javascript`, `typescript` or `python` is still not read.

## [6.2.0] — 2026-11-21

### Added

- **Changelog fragments.** A pull request no longer edits `CHANGELOG.md`. It adds `changes/<slug>.<type>.md`, and the release folds every fragment into the version's section with `node tests/changelog.mjs --fold <version>`. Parallel PRs no longer conflict on `[Unreleased]`. The `pr-title` check now fails a `feat`, `fix`, `perf` or breaking PR that adds no fragment, unless it carries the `no-changelog` label. Six of the 19 PRs before 6.1.0 had no entry. `changes/README.md` has the format.
- **A `crew-lead` agent leads every pipeline crew.** The pipeline skill used to start its crew lead
  as a general-purpose agent, with the lead's rules retyped into each brief: 48 of the 154
  general-purpose dispatches in a month here. The lead is now a named seat. Its spec holds the
  rules (compose the crew, run the hand-offs, never end with a member unresolved, return one
  proven envelope), and its runs land in the agent outcome ledger and the feedback notes, which
  see only named agents. A host with no named agents still uses its general-purpose one.

### Changed

- **The council is an opt-in kit.** The `council` skill, seven of its seats (`advocate`,
  `pragmatist`, `visionary`, `framer`, `empiricist`, `operator`, `historian`) and the OpenCode
  `council` workflow are now the `council` kit, off for a new install. The seats took about half of
  the agent list each session. `skeptic`, `steward` and `user-advocate` stay core, because the
  factories' review panel and the architecture-decision loop seat them. An install built before the
  kit keeps the council: while it still owns a council member, its next rebuild turns the kit on and
  says so in one line. A kit manifest may now list `workflows`, copied only with the kit on.
- **Test-first now reaches the work that is delegated.** Cover and Verify named the develop skill
  for a bug fix's reproducing test, but most code here is written by dispatched developer workers
  (281 runs in a month against 2 develop runs), and their procedure said only "explore, implement
  and test". The doctrine now says the develop skill drives the test-first step whether you write
  the code or a worker does, and the developer's task-worker procedure runs it: the pinning test
  for new behaviour, and for a bug fix the reproducing test, seen red before the fix.
- **The reviewer takes the lessons its runs kept noting.** Its spec now says to run mutations,
  builds and servers in a copy outside the reviewed tree, to leave other worktrees out of
  reference greps, and to probe a path or spawn guard on the real filesystem and launch shape.
  Each came back two or three times in the reviewer's feedback notes. A report template the brief
  prescribes now replaces the default findings shape, so a plan-execution flow can hand its task
  reviews to the reviewer and keep its own format.

### Fixed

- **The done gate no longer blocks a turn that only waits on its background proof.** When every
  owed check is a background run still running, the turn ends with a `done-gate-pending` ledger
  line (and, on a main turn, a warning naming the checks), and the run is judged when its
  notification resumes the agent: green passes, red blocks. Before, the block was followed by the
  cap in nearly every case: 230 blocks against 237 caps in a month of one machine's ledger. A
  sub-agent the host does not resume ends unjudged, as it did one stop later under the cap.
- **A sub-agent's green background run is credited again.** In a sub-agent's transcript Claude Code
  writes the task notification behind a `[SYSTEM NOTIFICATION - NOT USER INPUT]` preamble, which
  the gate did not read, so the worker owed a suite that had passed.
- **The developer agent runs its proof unpiped.** Its procedure now says that a pipe hides the
  exit code from the done gate, and to redirect output to a file instead.
- **Agents return their report inline, never as a file.** The parallel-agents Rite asked each unit
  to write its report to a file and reply with the path, but the read-only agents (reviewer,
  researcher, security, explorer, architect, performance) have no write tool, and the host may
  refuse a sub-agent's write outside its worktree. Six feedback notes recorded the clash. The Rite
  now asks for the report inline, and every agent spec says to answer inline when a brief names a
  file. Installs need a rebuild to pick it up.

## [6.1.0] — 2026-11-21

### Added

- **Search every memory fact.** `geneseed memory search "<words>" [--limit n]` ranks the facts by BM25 over slug, description, topic and body. On OpenCode the `memory_search` tool does the same, on V1 and V2. The memory map's hint names both.
- **codebase-design gains an audit mode**, ported from Matt Pocock's `improve-codebase-architecture` (credited). It starts only on an explicit ask ("audit the architecture", "where should we refactor"). It ranks hot spots by churn × friction, writes its report to the notebook and never edits code. A picked candidate goes through the design interview, then becomes a plan file or a wayfinder ticket.
- **Reading seats step their effort down on Claude Code.** An agent source can carry `<!-- effort: low|medium -->`, and a Claude Code install writes it as `effort:` in the agent's frontmatter. `explorer` runs at `low`; the ten council debaters, `docs` and `memory-curator` at `medium`. The verification seats (`reviewer`, `tester`, `security`, `performance`) and `developer` carry no marker and keep your session's effort, where effort pays. A marker can only step down, never up. OpenCode and Bob are unchanged.

### Changed

- **Memory topics are chips that filter the facts.** The Topics card on Personal → Memory was a display-only list. Each topic is now a pill with its fact count and a thin bar sized against the largest topic. Pills sit family by family (`geneseed`, `geneseed-git`, … side by side, a faint rule between families). Click one to narrow the fact list below to that topic, and click it again to clear; a picked topic is never cut by the 50-row cap.
- **One memory home on Claude Code.** A Claude Code install now sets `"autoMemoryEnabled": false` in its settings, so Claude's own auto memory stops writing a second store beside the Reliquary and stops loading its `MEMORY.md` (about 3k tokens in a busy repo) at every session. Uninstalling or deactivating Geneseed removes that key while it still holds Geneseed's value, so Claude's memory turns back on; a reactivate turns it off again. A value you set yourself, `true` or `false`, is kept and never removed. OpenClaude is left alone (its auto memory is not verified).
- **The relay ceiling follows the context window, and OpenCode has it too.** `--context-window` takes a third value, `250k` (the skill-listing cap of `200k`, with the fraction scaled to the same 7 800 characters). The ceiling past which a Foreman task worker must hand off is now the window's: 300k tokens on `1m` (measured), 150k on `250k` and 120k on `200k`. On a smaller window the host compacts long before 300k, so a fixed 300k never fired there; 60 % of the window sits past a worker's own start and before the compaction. That 60 % is reasoned, not measured. The OpenCode guard (V1 and V2) now stops a `developer` child session past its ceiling the way the Claude hooks do, from the tokens OpenCode reports for each assistant message, and reads the window from the install's `AGENT.md` once at start. The console's Installs panel offers the **Context window** picker on OpenCode and OpenClaude installs too, and says the ceiling each value sets. Set it to your model's window: `geneseed build … --context-window 250k`.
- **Handoff and plan name a smart zone.** The handoff skill used to trigger when "the context window is filling", and plan sized a slice to "one fresh context". Both now name a size from `--context-window`: about 100k tokens on `200k`, about 250k on `1m`. A model reasons worse as tokens pile up, whatever room is left, so the 1M window gives more room, not a zone five times larger.
- **A one-way door never auto-merges.** The ship Rite already writes a Merge danger in every PR body (one-way or two-way door, blast radius). Auto-merge now reads it: a PR that names a one-way door (a migration, a deletion, a published contract) waits for a human merge, whatever its tier and your standing rule say. When the agent is unsure which door it is, it counts as one-way.
- **The relay ceiling is measured, not guessed, on Claude Code and OpenClaude.** A Foreman task worker was told to hand off "at about 150k tokens", and none ever did: a model cannot see its own context, and 9 of 14 workers since passed 150k, one to 635k. The git and rule gates now read a `developer` sub-agent's last turn usage from its transcript (its last 512 KB). Past **300k** tokens they refuse every call but `git add`, a read-only git look and `git commit`, telling the worker to commit and end with `STATUS: RELAY`. 300k, not 150k: replayed over a month of workers, a relay at 150k saves about 2 % of worker cost, one at 300k 20 to 40 %. The done gate no longer judges a sub-agent report that opens with `STATUS: RELAY`, so a hand-off costs no extra turn; the next worker owes the checks. A lead (a worker leading sub-workers, a pipeline crew lead) hands a member's relay to a fresh member, at most twice per task. An unreadable transcript is no ceiling. OpenCode and Bob keep the written bound only.
- **Claude Code and OpenClaude learn with no `GENESEED_LLM` in the settings.** The `--learn` model now rides in the learn hook's own command (`--learn-model haiku`, or `session`), and the hook builds `claude -p --model haiku` (`openclaude -p …`) itself. The next rebuild removes the `GENESEED_LLM` an earlier build wrote into the settings `"env"`. A `GENESEED_LLM` you set yourself, in the settings or the shell, still wins and is never touched. Nothing changes in what learns or with which model. In the `env`, the variable reached every shell the host starts: a test suite run inside a session read it, and `tests/unit/claude.test.mjs` failed 4 tests there. A tier model holding a shell character (from `agent-overrides.json`) is refused with a warning and learning uses your default model. The setup wizard no longer says learning is off until you set `GENESEED_LLM`.
- **Agents start lighter on Claude Code and OpenClaude.** Every agent now carries a `disallowedTools` list of session-only tools it never needs (artifacts, workflows, user cards and files, scheduling, cross-session messaging, the desktop app's own MCP servers). Each loaded tool's schema sits in an agent's context and is read again on every turn; measured on Claude Code 2.1.318, the list takes an agent's start from 60.9k to 43.0k tokens. It is a denylist on purpose: every MCP server it does not name stays available, so a worker keeps the servers of whatever machine it runs on. `SendMessage`, `Agent`, `Skill` and `ToolSearch` stay. Read-only agents keep their own denies, with the list after them on the same line.
- **Foreman mode delegates less.** A worker costs a fixed start (about 80k tokens of instructions and tools on Claude Code, read again on every turn) and a blind review, and a month of measured sessions put a Foreman commit at about 55 % more tokens than a direct one. The session now delegates only a task that runs a command longer than about a minute, work that runs beside other work in flight, or a change to five or more files (was three). When unsure, it does the task inline (was: delegate). It always starts a worker as the `developer` agent, never as a general-purpose one.
- **Foreman review rounds are bounded.** A task gets one full blind review and at most one delta review (only the diff since the last review); non-blocking findings are fixed and proven by the session's re-run, with no new review, and a task that still fails goes to you. A failing verdict goes back to the worker in one message, at once, because a worker resumed after its prompt cache expired pays its whole context again (such rewrites after a pause were 20 % of measured worker cost).
- **The memory map is bounded.** `MEMORY.md` is injected at every session start and listed every topic: at 300 topics it passed 13 KB, and the OpenCode context plugin drops a session file above 16 KB whole. It now lists the 25 largest topics plus `misc`, and one line counts the rest, reached by the search above. 300 topics give a map under 2 KB, and every topic keeps its file.
- **Memory learning distils each transcript region once and stops re-creating facts.** A per-session cursor sends only the new turns, so a quiet window no longer re-mines the whole session tail. Fresh text under 200 characters waits for more. The ALREADY STORED list in the prompt holds the 10 newest facts plus the best BM25 matches for the notes, not the first 8 000 characters in alphabetical order. A new fact whose similarity to a stored one reaches 0.7 is skipped and reported as a near-duplicate. This runs on OpenCode and on the Claude-family hosts.

### Fixed

- The Memory tab of the web console was hidden at the default Essentials level, so there was no visible way to list or search stored facts. It now shows at every level, and the list filter also matches a fact's topic.
- On Windows, an atomic write over a file that another process held open failed with `EPERM`, so a learn run that succeeded could still read as `running`, later as stuck. `writeTextAtomic` now retries the rename for about 2 s before it throws. The memory index, fold state and web API writes share the fix.
- An `Agent` call with no `subagent_type` was not counted in usage. Claude Code runs `general-purpose` for it, and usage now counts it under that name.

## [6.0.4] — 2026-11-18

### Added

- `--learn off|light|standard|session`: the model memory learning distils with (default `light`). The build records it per install (`Learn model: <value>` in the carrier, written only off the default), `rebuild-all`, `upgrade`, profiles and the setup wizard keep it, `diff` reads it, and `status` shows it in an install's row when it is not `light`. Claude Code and OpenClaude use it (see Changed); the OpenCode plugin does not yet.

### Changed

- Rules a tier migration drafted from the memory index no longer load at every session (6.0.3 loaded them until decided). They load only once approved: the 1 800-character bridge slot is gone, on the Claude Code hook and the OpenCode plugin alike. The one-line `[drafts] N drafted items … wait for the user's decision` reminder stays, and an approved draft moves into `user-rules.md`, which loads. The web console's Rules page now labels such a draft "not loaded until approved" instead of "binds on memory".
- **Memory learning on Claude Code and OpenClaude now follows `--learn` (default `light`: Haiku on Claude Code).** The next rebuild of a Claude or OpenClaude install that has no `GENESEED_LLM` writes `"GENESEED_LLM": "claude -p --model haiku"` into the install's settings `"env"`, so that install starts learning. Opt out with `--learn off` (the next rebuild removes the key). A `GENESEED_LLM` you set yourself, in the settings or the shell, is never overwritten, and `status` shows it as `active (set by you)`. On OpenClaude `light` and `standard` need a model named in the `tiers` map; without one it learns with your default model (`session`).
- Learning is cheaper and no longer slows a reply: the model runs at each `PreCompact` and at `SessionEnd`, not after every turn (a session with n compactions makes n + 1 calls). `Stop` keeps only its no-model work (spec-feedback copy, done check, change report); a sub-agent's lesson is queued at its stop and distilled in the next run. The run is a detached worker (`geneseed-hook learn-worker`) with a lean `claude -p` (no settings, MCP servers, tools or session file: about 3k tokens instead of 68k), so a closing session never cuts it short. On Windows an npm-installed `claude.cmd` or `openclaude.cmd` is found and run too (through `cmd.exe`, the prompt on stdin); before, `learn` could not start it. `SessionEnd` now runs `learn`, which records the activity view's session end as before. ADR 0002 names the second spawn and the one known limit: on the Windows `.cmd` path the timeout stops the wait (the model's answer and prompt travel through files, so an orphaned child cannot hold the call), but not the child itself, which ends when the CLI does. A custom `.cmd` or `.bat` model command gets its prompt on stdin. The worker has no terminal, so it records each run in `~/.config/geneseed/cache/learn-last.json`; `status` and `doctor` add `· last run failed <date>: <reason>` to the learn line when the last run failed (or `· last run stuck since <date>` when a run never ended; an empty reply and a reply that is prose, not a memory file, count as failures), and a hook that can name no install skips the distil instead of running the model inline.

### Fixed

- `status` and `doctor` called memory learning dormant on installs that learn. The `learn` line read only the shell's `$GENESEED_LLM`. It now judges each installed host: OpenCode distils with the session model (active), Bob sends no transcript (n/a), and a Claude Code or OpenClaude hook also counts `GENESEED_LLM` set in the `"env"` of its settings files.
- The web console's Doctor counted `[note]` lines as problems, so a healthy machine read "1 problem". Notes are now split out as the CLI does and shown as muted lines.
- The Models page lost a routing flip (`off` ↔ `auto`). Save stayed disabled, the footer said "No unsaved changes", and a reload put the old value back: only *Rebuild…* applied it, and the page did not say so. A flip now counts as an unsaved change, and Save becomes *Save and rebuild…*: it writes any tier or pin edits, then rebuilds the install with the new routing.

## [6.0.3] — 2026-11-18

### Added

- **View levels in the web console: Essentials, Standard and Power.** A new browser starts on Essentials: Overview, Library (Skills, Agents), Installs (Hosts, Doctor), Personal (Rules, Profile), Docs and Settings. Standard adds Kits, Activity, Constitution, Memory and install profiles; Power shows everything, Models, Loops, Factories, the Wiki and Setup files and the Danger zone included. Switch it in the Appearance popover or in *Settings › Machine*; the choice is this browser's alone. A hidden part keeps working: a link, a bookmark or a search result still opens it with a "This is a Power view" banner, search tags such results with their level, and the rail foot names running loops and factory runs the level hides. One table, `web/src/lib/tiers.js`, decides every level.

### Changed

- Memory: a top-level file whose name is all capitals (`ARCHIVE-INDEX.md`, `README.md`, `MEMORY.md`) is a store document, not a fact: it leaves the index, `learn`'s list and the curation count. The next emit also moves the machine tier's flat `MEMORY.md` to the topic map, drafts the standing rules that index loaded (`user-rules.draft.md`, loaded until you decide them), and the curation nudge no longer fires on topic size.

## [6.0.2] — 2026-11-18

### Added

- **A Models page, and tier routing on OpenCode and OpenClaude.** *Build → Models* sets which model each sub-agent runs on, for every Claude Code, OpenCode and OpenClaude install: the routing switch, the standard and light tier models, and a pin per agent, picked from the models that install can use (your own providers first, then the models.dev ones you have a key for, then local Ollama or LM Studio). A company setup with a private URL and in-house model names works without any catalogue, and an OpenClaude install on the same endpoint offers the same names. The page never reads or sends an API key. `--tiers auto` now writes `model: provider/model` on OpenCode and `model:` on OpenClaude for the tiers your `tiers` map names; neither has a default model, so nothing changes until you pick one. With `--tiers off` every agent file is byte-identical.

### Changed

- The Installs panel no longer has the *Model tiers* switch and editor, and the Library no longer has the pin field: each shows one line (routing, pins, the model an agent runs on) with a link to the Models page.

## [6.0.1] — 2026-11-18

### Added

- **The console sets the sub-agent model tiers.** On a Claude Code install, the Installs panel has a *Model tiers* switch (off or auto) beside the context window, kept by the same rebuild. With auto on, an editor shows the models of the standard and light tiers (an empty field means inherit; strong is always your session model) and saves them into `agent-overrides.json` key by key: your other keys are kept, and a file that does not parse is refused, never rewritten. It says a rebuild applies the change and offers it, and shows the Bedrock/Vertex alias warning when the console's own environment has it. In the Library, each agent shows its tier, the model it resolves to on that install and why, and a field to pin a model (an empty pin removes only `model`). New `GET` and `POST /api/agent-models`. The precedence (pin, then the map, then the tier default, then inherit) now lives in one function, `claudeAgentModel`, which the emit and the console both use.

### Fixed

- **Console text fields follow the theme.** A text input with no page-specific style (the new tier and pin fields, the profile and onboarding fields) showed the browser's white box in the dark theme. It now has the select's look and keeps its focus outline.

## [6.0.0] — 2026-11-17

### Added

- **Sub-agent model tiers on Claude Code, opt-in with `--tiers auto`.** Each agent carries a tier: *strong* (review, security, architecture, performance) runs on the session's own model, *standard* (the default) on `sonnet`, *light* (explorer, researcher, the council seats) on `haiku`. A `tiers` map in `agent-overrides.json` names other models, and a per-agent pin still wins. The setting is recorded with the install and kept by every rebuild: rebuild-all, upgrade, profile apply, the wizard, console deploy and restore. Off by default, and with it off every agent file is unchanged. OpenCode, OpenClaude and Bob still inherit for now. On Bedrock or Vertex, the doctor says to pin `ANTHROPIC_DEFAULT_SONNET_MODEL` / `ANTHROPIC_DEFAULT_HAIKU_MODEL`.

### Changed

- **BREAKING (6.0.0): five Rites are now the `superpowers` kit.** `brainstorm`, `debug`, `plan`, `geneseed-code-review` and `review-response` are Geneseed's vendored, modified copies of obra/superpowers (Jesse Vincent, MIT). They are off unless a build names the kit (`--kits superpowers`). With the kit off, core links to them point at the official plugin's skills (`superpowers:systematic-debugging` on Claude Code, the bare name on OpenCode), and the instructions file gains a Workflow provider block. `parallel-agents`, `pipeline` and the `reviewer` agent stay core. See [the superpowers kit](docs/concepts/superpowers-kit.md).
- **Existing installs keep the five Rites.** `rebuild-all`, `update` and `migrate` turn the kit on for an install built before it existed, unless the plugin is seen, and print one line per install saying which.
- The Shipped profiles `starter` and `corporate` set the kit on; `mentor`, `minimal` and `autonomous` choose it by detection (`kitsByDetection`, a new optional profile key). The setup wizard asks the kit question after the install mode and defaults it by detection (Bob and OpenClaude default to yes).
- `doctor` and `status` warn when the kit and the official plugin are both on, or both off. Detection reads files only: the Claude Code and OpenCode settings, then the desktop app's own plugin state, labelled as app state; each line names the file it read.
- The `ci-fix` brick carries its CI-specific steps in its own body, so it works with the kit off.
- **Foreman workers spend fewer tokens.** A task worker runs the targeted test file while it iterates, sends the output to a file and reads only the count line and the failing test names, and waits for a background run's notice instead of polling it. Its loop bound is now countable: after the 3rd run in a row that leaves the same test red, it returns `STATUS: ERROR`. At about 150k tokens of context, or after about 20 proof runs, it commits its work in progress and returns `STATUS: RELAY` with a handoff note, and the session hands the task off to a fresh worker on the same branch. A task gets at most 2 hand-offs; then it goes to the user. An idle worker takes a new task only when it works in the same files and its context is under about 100k tokens. Text only; reaches an install on its next emit.

### Fixed

- **An excluded rule is no longer cited when the source wraps the citation list.** The render drops an excluded rule's citations from the always-on file, but it missed a list that breaks onto a new line after a comma. So with `process 2` excluded, the lean *Bound the Loop* still ended `(*Surface Failures*, *Plan Before Acting*)`. Such a list is now one group, and only the kept citations stay.
- **`--exclude-skills` now counts relative links.** It protected only `{{DIR_SKILLS}}/<name>` links, so it accepted a skill another skill linked to by a relative path and shipped a dead link. `prototype` was one: the `minimal` profile excluded it and `wayfinder` linked it. The profile no longer excludes it, and an install whose `Excluded skills:` line names a now-linked skill has the exclusion dropped, with a notice, at its next rebuild.

## [5.6.0] — 2026-11-17

### Changed

- **Catching your own branch up with its base no longer asks.** Off the main branch, the commit gate now accepts a plain `git fetch` in the same command as your commits, merges and pushes, so `git fetch origin && git merge origin/main && git commit … && git push origin <branch>` goes through in one piece. A fetch into a local branch (`origin main:main`) or one with an option that runs a program (`--upload-pack=`) still asks. A Foreman worker's local merge in its own worktree may fetch first too.
- **Commits stop asking because of how the message is written.** Claude Code tends to commit with `-m "$(cat <<'EOF' … EOF)"`, and the gate cannot see inside a `$(`, so every such commit asked, even on your own branch. The commit skill now says to pass a body as `git commit -F - <<'EOF'` with the delimiter quoted, a form the gate already reads. The docs say why the other form asks.

## [5.5.1] — 2026-11-17

### Added

- **Four more Shipped install profiles.** `mentor` (a learner: mentor posture, prudent trust, every gate armed, the ownership gate included), `corporate` (a locked-down work PC: prudent trust, `--strict-consent`, no login item), `autonomous` (a fluent user who delegates: expert posture, foreman mode, aggressive trust, 1m context, the deletion and secrets gates armed) and `minimal` (a small model or a tight token budget: assistant posture, the `craft` and `rigor` packs only, eight niche skills left out). [Install profiles](docs/reference/profiles.md) gives the reason for each choice.

### Changed

- **The Constitution page's doctrine switches apply on their own.** There is no Apply button to click: once the switches have been still for a moment, the install rebuilds once with the whole selection, so a burst of clicks or a pack switch is still one rebuild. A plain rule rebuilds without a dialog; a change that also removes a gate or a hook, or offers to re-arm one, still asks, and a no puts the switches back. The switches lock while their rebuild runs. A rebuild the server refuses keeps the change on screen with Retry and Revert, and is never retried on its own.
- `geneseed export` writes the harness release as the version of every entity, skills and agents included; it no longer reads the never-bumped per-entity versions of `registry.json`.
- `geneseed export` writes the constitution as a side package: a skill or an agent that cites a law no longer lists the `laws` entity in its `requires`, so a library can take the skills and agents without the laws. The `laws` entity itself is still exported (the profile's `laws: false` still leaves it out).

### Fixed

- The one-line `starter` install failed on a second run, and Windows PowerShell 5.1 could not run it: `git clone` refuses an existing folder, and PowerShell 5.1 has no `&&`. The README and the install guide now give a line that clones the first time and pulls on later runs, so the same line installs, updates and repairs. On Windows the line runs through `cmd /c`, so it works in cmd, PowerShell 5.1 and PowerShell 7.
- `geneseed export` lost the constitution's `LAWS.md` index on Windows and macOS: it shared a folder with `laws.md`, the same file on a case-insensitive file system. The laws file is now `laws-<stem>.md` (`laws-universal.md`), and a test refuses any two exported paths that differ only by case. A library that took an earlier export holds a stale `laws.md`: remove it by hand.

## [5.5.0] — 2026-11-15

**Upgrade note.** The new behaviour reaches an install only when it is emitted again: `geneseed upgrade` (or `rebuild-all`) does it for every active install. An existing install reads as `--context-window 200k`, so on a machine whose model has a 1M-token window, rebuild it once with `--context-window 1m` or apply a profile that says `1m`. Project notes written by earlier versions move to `<project>/notebook/` on that rebuild, with no loss.

### Added
- **Feedback notes have a machine and a project scope.** A `spec-feedback:` line now picks where it goes by its tag, not by the install kind: `[agent]`, `[general]`, `[skill:<id>]` and `[skill:<id>:general]` go to the machine notes in the shared tier (`~/.config/geneseed/notes/`), for every host and install kind, because a defect of a spec is true in every repo; `[agent:project]`, `[general:project]`, `[skill:<id>:project]` and `[skill:<id>:general:project]` go to `<project>/notebook/{agent,skill}-notes/`, one folder for every host, for a fact true only in that repo. Step 0 of every agent and skill reads the machine notes, then the project notes, which win where they disagree. The project folders are kept out of git through a marked block in the clone's `.git/info/exclude`; no `.gitignore` is written into the project. On the next project emit, notes written by earlier versions in a host's own notebook (`.claude`, `.bob`, `.openclaude`, `.opencode`) merge into the project notebook as project notes, read back before the originals move to an archive beside them. An OpenClaude project install now reads its notes where it writes them.
- **Install profiles: a one-line install with no questions.** `.\install.cmd --profile starter` (Windows) or `./install --profile starter` (macOS, Linux) from a fresh clone installs the `starter` profile globally into every AI coding tool found on the machine, puts `geneseed` on `PATH`, sets the web console to start at login, starts it (or restarts it when it runs), runs the doctor and prints an ASCII summary with the console address. It needs no terminal. A failure on one tool does not stop the others; the run then exits 1. A second run is an update and a repair: it puts each setting back to the profile's value and names every setting it put back. On macOS and Linux it writes the PATH block into the shell's startup file without asking and names the file. Without `--profile`, `setup` and both install scripts are unchanged. See `docs/reference/profiles.md`.
- **`profiles/<name>.json`**, shipped in the package and the clone, checked against the generator's own value lists (an unknown key is an error) and by `geneseed doctor`. Two ship: `starter` (neutral, peer, direct, all packs, every gate armed except the ownership gate, all four tools) and `guillaume-claude-global` (the author's Claude Code setup: imperial, expert, foreman, six rules excluded, the deletion, ownership and external gates off).
- **The agent outcome ledger: did a spec change help?** When a named subagent finishes, the SubagentStop hook appends one line to `notebook/agent-runs.jsonl` in the install: the day, the agent, a 12-hex hash of its rendered spec (none for an agent Geneseed does not ship), whether the done gate let the turn end and how often it blocked it first, the tool calls and refused calls of that turn, the `spec-feedback:` lines and whether a report came back. Only facts the hook reads, no self-score and no model call; a stop the gate blocks writes no line. `geneseed catalog agents --scores` prints one row per agent and spec hash (runs, judged runs never blocked as `n/judged`, mean refused and mean tools with their run counts, shown from 3 runs, feedback lines, reports, first and last day), so the runs before and after a spec edit compare. A refused call is read off the first line of a tool result only, so a red test that quotes a gate's words is not one. The OpenCode learn plugin writes the same line for a named child session, without the done-gate fields, and with empty tool counts when it sees no tool part it knows (the OpenCode 2 shape is unverified). Off with `GENESEED_NO_USAGE` or `.usage-off`, as `usage.jsonl` is. Bob has no subagent-finished event, so it writes nothing.
- **`geneseed profile save <name> --from <host>-global`** writes a profile from an existing global install, every setting as it is, gates off included, and prints how it differs from `starter`, gates first. It refuses an existing file without `--force` and reads no personal file (user rules, profile, memory, wiki, notebook).
- **Personal install profiles.** Profiles come from two sources: Shipped (`profiles/` in the checkout, added by pull request) and Personal (`~/.config/geneseed/profiles/`, beside memory and rules; an update never touches it). `geneseed profile save` writes a Personal profile by default; `--shipped` writes the checkout's `profiles/`, and only a git clone takes it. A Personal profile may not reuse a Shipped name: `save` refuses it, `--force` included, and `geneseed doctor` names a clash made by hand (the Shipped profile is the one that loads). `profile save` also reads a project install: `--from <host> --project <dir>`.
- **`geneseed profile apply <name> [--project <dir>] [--hosts a,b]`** applies a profile globally, or to one project folder (`--emit <host> --out <dir> --root <dir>` per tool). A profile has no scope of its own. It builds only the tools the profile lists that this machine has (`--hosts` narrows them), touches no other install, and does none of the onboarding of `setup --profile` (no `PATH`, login item, console or doctor). Like `setup --profile`, a failure on one tool does not stop the others, and the summary lists every setting a build put back. In project scope, a tool whose global install is active gets one more line: both root files load, and it names the global gates that still run in the project.
- **A profile may carry `sharedTier`.** A project apply passes it (`--shared-tier on`); a global apply ignores it.
- **Skills keep their own feedback, with no model call.** When a skill hindered the work, the reply ends with `spec-feedback: [skill:<id>] <fix> [— situation: …] — seen: …` (`[skill:<id>:general]` goes to `skill-notes/_general.md`); each skill's real id is rendered into its text. The Stop hook copies the line into `skill-notes/<id>.md`, which the skill reads at step 0, before the done gate's verdict, so a blocked turn keeps it; the sub-agent capture gets the same fix. Not captured: a skill the install does not ship, a malformed skill tag, a line inside inline code or a fence, an excluded folder. The OpenCode learn plugin does the same at turn end (V1 reads one message per turn). Bob's Stop carries no reply, so there the skill text has the model append the line itself. The hook marks its own bullets `(<writer>, date)` and the caps drop only those: a hand-written line is never dropped. In 30 days, 20 of 73 skill runs hit friction and no skill note was ever written. Run `geneseed rebuild-all`: an install captures nothing until it is re-emitted.
- **`--context-window 200k|1m` sets Claude Code's skill-listing budget** (default `200k`). Claude Code lists skills under about 6 000 characters on a 200k-context model and 30 000 on 1M, and drops the descriptions of low-usage skills first, so a fresh install on a 200k model showed none of Geneseed's. The Claude Code emits write `skillListingMaxDescChars` 80 and `skillListingBudgetFraction` 0.013 (`200k`) or `skillListingMaxDescChars` 120 (`1m`) into the settings file Geneseed already merges, values set by a simulation of the listing. A value set by hand is never touched; uninstall removes only what Geneseed wrote; a project never undercuts a key the user-level settings set, and a new project takes the machine's window. In profiles (`contextWindow`: `starter` 200k, `guillaume-claude-global` 1m) and the web console. OpenCode and Bob do not cap the list: the setting writes nothing there. **Upgrade:** an existing install reads as `200k`, so its next rebuild writes 80 and 0.013 and prints one line; on a 1M-token model, rebuild once with `--context-window 1m` or apply a profile that says `1m`.
- **Installs › Profiles in the web console.** One card per profile of both sources (tools, settings, the gates it turns off, the installs that follow it), an Apply panel (Global or One project, a tool checklist, what each build would put back, the global install that keeps running beside a project), and a Save panel (an active install as a Personal or Shipped profile, with its difference from `starter`). The Selected install panel names the profiles its install follows and has a **Save as profile…** button. Both writes are background jobs that run the CLI command.

### Changed
- **One theme-neutral catalogue line of at most 80 characters per skill.** `src/skill-descriptions.json` holds one line per skill, purpose and trigger, trigger first; it is the model-visible description on every host and in the export, and the themed purpose stays in the body (this reverses the 2026-11-11 decision for the frontmatter line only). A vendored skill keeps its upstream description as the first body line. The default install's skill listing drops from 8 836 to 3 971 characters, so it fits a 200k model's budget; the routing probe went from 35 to 38 of 43 cases, with no negative case lost. A doctor check and an emit check fail on a line over 80. The `grill-me` alias of brainstorm is retired (a user's own grill-me skill is left alone; an old `Excluded skills: grill-me` still resolves).
- **Release, brainstorm, plan and rule take what their runs showed.** **release:** fires only when the user asks to cut or publish a release; lands its PR with `gh pr merge --squash --auto`, never `--admin` or a direct push; waits with `gh run watch --exit-status`, never sleep-then-poll. **brainstorm:** a "go" on the decision ledger approves the ledger, not the build; in a worktree the spec is committed on the worktree's branch. **plan:** the plan goes beside its spec in the project's spec or plan home when one exists, else the notebook. **rule:** approval names the items or says approve; a remark is not approval. Text only; reaches an install on its next emit.
- **The brief checklist names the worker's model tier, the done gate and where the report goes.** The parent picks each worker's tier per task and names it in the brief: the strongest is its own current model (no override), and it steps down, never up — intermediate for scoped writing, light for read-only search and digests, its own for judgement and a retry; on a host whose model names are unknown (OpenCode), inherit. A project's done-gate checks run unpiped and a background suite is waited on; paths outside a worktree may be refused; a stand-down across a global and a project install holds only for records every copy sees alike, never a verdict; the worker writes its full report to a file and replies with the path. Text only; reaches an install on its next emit.
- **Foreman mode falls back to direct work when the session holds no dispatch tool.** With no tool that can start a writing (developer) worker (`Agent` on Claude Code and OpenClaude, `subagent`/`task` on OpenCode, `spawn_subagent` on Bob), the session does each task itself, one at a time, in one tree, and says so once; the pipeline skill makes such a session its own crew lead. The check is on the tool, not the host: Bob IDE and Bob Shell read the same `~/.bob` install, Bob IDE gives `spawn_subagent` only to modes whose groups hold `subagent`, and its `ask` mode may start only `explore`. Bob's `start_subtask` does not count, as it appears to make the parent wait (inferred from the bundle, not observed live). The Bob facts are corrected, the host matrix included: a Bob subagent cannot spawn another (Bob IDE 2.2.3), so a Bob worker has no sub-workers and a Bob crew lead plays the roles in turn; Bob Shell has no subagents at all (reported by Bob Shell itself, not read in code). Text only; reaches an install on its next emit.
- **Foreman mode names how each host resumes a worker, and lets a settled worker take a related task.** A follow-up goes back to its worker by `SendMessage` on Claude Code (on OpenClaude only in its agent-teams mode) and by the `subagent` tool with the worker's `sessionID` on OpenCode (V1: `task` with `task_id`); Bob has no resume. A new task still gets a new worker by default, but it may go to an idle worker whose own task is merged or dropped when it works in the same files or context and that worker's context is still light; the worker starts it on a new branch from the current BASE, under a new ledger line, and never holds two live tasks. The pipeline skill names the same per-host resume for a crew lead. Text only; reaches an install on its next emit.
- **The four most-used agent specs take what their own feedback reported.** A digest of the 47 real `spec-feedback:` lines of 2026-10 and 11, attributed per agent from the transcripts, gave these edits. **developer:** it may install dependencies only when the brief allows it. In a worktree it runs one plain command per call (`git -C`, no `cd … &&`, no heredocs) and keeps a `\u` escape an escape. As a Foreman worker it hands back a full run with its count line, and calls a failure pre-existing only after reproducing it on a clean BASE. **reviewer:** a diff with nothing to run is traced against its readers by hand. A new entry in a family (theme, host, world) is checked against every per-entry test list. The ref is authoritative over a diff file. **explorer:** it skips its reads on a context-only brief and names the commit it read. **tester:** it re-runs a failure seen only in a concurrent run alone before diagnosing it. **Every agent:** a refused step-0 read is skipped and named in the report, never a stop. Text only; reaches an install on its next emit.
- **One brief checklist for dispatched workers.** Step 3 of the parallel-agents skill now carries a **Brief checklist** with six items: the git ref and diff state, the whole write set (other call sites, twin copies), a scratch path and a load cap per worker, long suites in the background, whether a dependency install is allowed, and the host's shell limits. The Foreman mode and the pipeline skill point to it instead of restating it. The 5.4.0 rule against opening a worker command with `cd` into the worktree moved into that checklist. Text only; reaches an install on its next emit.
- **The brainstorm skill takes the lessons of Superpowers 7.0.2.** It reads what the user pointed at before the first question and never asks what that answers; a request clear from the start is restated with any constraint or cheaper path found, and confirmed; for a project, the 2–3 approaches go in a message of their own, picked before any design is written, and the spec records them; where the spec goes is the agent's call; and a brainstorm that started on its own offers to just start, stating any platform, language or tool chosen when the user takes it. The `superpowers` pin moves to v7.0.2. Its subagent-driven-development changes mostly moved text into reference files; the rest (running its scripts from the working tree) is already in the Brief checklist, so parallel-agents and pipeline are unchanged. Text only; reaches an install on its next emit.

### Fixed
- **The usage ledger counts a typed `/skill`, and each call once.** A skill typed as `/name` made no Skill tool call and was never counted; the UserPromptSubmit hook (Claude Code, OpenClaude, Bob) now records it with `via: "slash"` when the skill is installed, and OpenCode 1 on `command.execute.before` (OpenCode 2 has no command hook). A global install beside a live project install counted every call twice; the global copy now stands down when the project copy can count, and on OpenCode exactly one copy counts, the nearest live project's. An excluded folder stays out, counting included. Name and day only.
- **On an OpenCode project install, the gate log, agent runs and notes reach the console and the agents.** The plugins wrote `usage.jsonl`, `gates.jsonl`, `agent-runs.jsonl` and the spec-feedback notes under `<repo>/.opencode/notebook`, a folder no emit creates; they now use `<repo>/notebook`, as the emit and the console do. Each guard copy records its own refusals, since a global and a project copy judge a call from their own config. Re-emit OpenCode project installs.
- **The routing probe tells an outage from a miss.** `tests/skill_triggers.mjs` scored a run that ended on an API error (a usage limit, for one) as "the skill did not fire", failing every positive and passing every negative; such a run is now left out, and a case with too few valid runs is inconclusive (exit 1). A max-turns stop is still a miss. Cases added for release, pipeline, parallel-agents, refactor, deck and workflow.
- **The done gate accepts a check run from a worktree or at another concurrency.** Workers in worktrees ran `npm --prefix <worktree> run lint` and the suite without `--test-concurrency=8`, as their brief asks, all green, and the gate still blocked their SubagentStop 5 to 7 times each, because those commands do not start with the listed line. Before the prefix match, the gate now removes from both the line and the command `--prefix <dir>` on `npm` and `-C <dir>` right after `git`, only when `<dir>` is the judged project's own root (the worktree whose files were edited, by real path), and `--test-concurrency N` on `node --test`. Nothing else changes: another project's dir, a sibling worktree or the main checkout, a changed glob or reporter, a pipe or a masked exit code still read as not run. The gate does not follow `cd`: it reads the command line only. The OpenCode reminder does the same.
- **The agents' self-improvement loop keeps what they report.** The `spec-feedback:` lines a subagent ends its report with were meant to be written down by the caller, which never happened, and the agents read another file anyway. Now the SubagentStop hook copies each line, with no model call and whether or not `GENESEED_LLM` is set, into `agent-notes/<name>.md` (the tier's `notes/` on a global install, else the install's `notebook/`), a `general` line into `agent-notes/_general.md` instead: one dated bullet each, appended under a file lock, no duplicates, quoted and fenced lines skipped, capped at 100 bullets an agent file, 30 in `_general.md` and 8 000 characters a file (only the hook's own bullets ever drop). Every agent's step 0 now reads those notes beside `memory/agents/<name>.md`. The OpenCode learn plugin does the same for a named child session (V1 and V2). Bob has no subagent-finished event; there the caller still copies the line. Run `geneseed rebuild-all` to get the new agent text.

## [5.4.0] — 2026-11-13

**Upgrade note.** *Consent Before Push* changes meaning: run `geneseed rebuild-all` after the
update. An install that excluded *Consent Before Push* because it asked on every commit can switch
it back on (`--exclude-rules` without it, or its row on the console's Constitution page). A repo
whose remote was added by hand has no default branch recorded, and every commit there asks:
`git remote set-head origin --auto` records it.

### Changed
- **An edited deployed file reads as kept or diverged, and only a diverged one alerts.** "Kept" means the source still renders what the last emit wrote; it shows as neutral in the console and in `geneseed diff`. The base hash survives rebuilds (manifest `kept_hashes`). An edited `.md` file still alerts when kept. The self-improvement text no longer claims the doctor reports such an edit.
- **Worker briefs never open a command with `cd` into the worktree.** The Foreman worker brief and the pipeline crew brief tell workers to run from the worktree or with absolute paths (`git -C`, `npm --prefix`), because Claude Code asks the user to approve a compound command that opens with `cd` into another folder. Text only; reaches an install on its next emit.
- **The README opens with a hero image and each main section with a banner.** Seven new SVGs under `docs/assets/` share one dark panel, the brand teal and a gene-seed helix; the terminal demo is redrawn to match, says five targets, types no counts and shows each gate's first two ask lines as the hook prints them. Repository page only: none of it ships in the package.
- **`herdr` is a skill name again.** It left `RETIRED_SKILL_IDS`, where it sat since its removal in 2026-10: the kit skill drives the same tool, so an install whose `Excluded skills:` line names `herdr` now excludes the kit skill, which is what that line meant. It is listed in the new `REVIVED_SKILL_IDS`, so an old herdr skill folder that no manifest owns is still moved to `archived-skills/` on a global emit: with the kit off nothing replaces it, and with the kit on the current kit copy is written in its place. A herdr skill you edited, and that an emit already kept as yours, is never moved, with the kit on or off.
- **Consent Before Push guards the main branch, not every commit.** The main branch (`main`,
  `master`, a remote's default, and from a linked worktree the main checkout's branch) changes
  only through a pull request with green checks; a green one is merged on the user's yes or
  under the standing auto-merge rule below, a red, pending or unchecked one never. On any other branch, commits, local merges and plain
  pushes of the checked-out branch run without a prompt, a quoted Conventional Commits message
  (`fix(x): y`) or a bash `-F -` heredoc with a quoted delimiter included.
- **The git gate follows on Claude Code, OpenClaude and Bob.** It asks for a commit or push onto
  the main branch, a forced push, a bare `git push`, a push of another branch, or a command it
  cannot read; and for everything in a repo with no remote, or a remote with no default branch
  recorded. On Claude Code and OpenClaude a sub-agent's push asks too. Bob sends no sub-agent
  field, so there a worker's push of its own branch passes like a session's; dispatched workers
  are still told never to push. OpenCode keeps its static `git commit*`/`git push*` asks,
  since a glob cannot read the branch, and its carrier says so. The rule id and name stay. The
  `loop/*` exemption now matters only under strict consent.
- **The done gate may block up to 3 times per continuation, each time only after a new edit or a changed background verdict.** It used to block once per turn. A task notification starts a new continuation with a fresh count. Over the whole turn, up to the next human prompt, it blocks at most 10 times, so a red suite relaunched in the background cannot loop. A Stop with no new edit and no new verdict since the last block ends the turn with the `done-gate-cap` ledger line. A block names the checks whose background run is still running or reported a failure. The count is kept per session (and per sub-agent) in the install's `notebook/done-gate/`.
- **The startup text states its order without shouting.** The readiness-sigil paragraph loses "required", "MUST", "verbatim" and "do not paraphrase"; §9 loses "not deferrable" and "this is not a suggestion". Every ordering clause stays: read the rules and load the project context before the first reply, begin it with the sigil line, and a matching skill is still the first tool call. Strong current models over-apply emphatic wording; a weak model keeps the same sequence. The sigil line itself is unchanged, so theme detection and Bob's own first-reply override are untouched. Reaches an install on its next emit.
- **A build no longer resets an install's settings in silence; a bare build over one now exits 1.**
  A `geneseed build` (or `geneseed-build`) over an existing install of the same host compares
  each setting it was not given — theme, footprint, posture, mode, trust, packs, excluded rules
  and skills, kits, shared tier, gate switches — with the install's own. If one would change, it
  refuses before writing anything, exit 1: it lists each change as `name: current -> new` and
  prints the install's own rebuild command with the flags you passed applied on top. A flag you
  pass is never compared. A build that ran before and reset a setting now stops there; the new
  `--reset` flag accepts the defaults for one build. `rebuild-all`, `upgrade`, `migrate` and
  the console's rebuild replay an install's whole profile and run as before; the console's
  install and deploy forms, its Build onto another emit, and the setup wizard, which compose a
  whole selection, pass `--reset`. A rebuild command now spells `--posture` and `--mode`
  unless they equal `harness.config.json`'s default, not the literal `peer`/`direct`. The first
  `geneseed upgrade` into this version still replays with the old code, so an OpenCode project
  bundle with the shared tier on can be refused once: run `geneseed upgrade` again.
  `installProfile`, `setupBuildArgs` and `rebuildCommand` moved to `js/build/profile.mjs` so the
  generator can read an install without reaching a module that spawns.

### Added
- **A new opt-in kit, `terminal-tools`, for terminal programs the agent drives through their own CLI.** It adds two skills and no agent. `herdr` controls Herdr workspaces, tabs, panes and agents from inside a Herdr pane, gated on `HERDR_ENV=1` and on the user naming Herdr; it is adapted from the official skill of [herdrdev/herdr](https://github.com/herdrdev/herdr) (Apache-2.0), pinned at the v0.9.4 metadata sync, and carries the Windows notes of herdr's own docs page (native support generally available; signed binaries and SmartScreen avoidance unsupported; one x86_64 Windows asset in v0.9.5). `opencode-cli` drives OpenCode V2 from another session: headless `opencode run` with JSON output, the background service against `--standalone` and `--server`, sessions, MCP, plugins, models, stats and debug; it is first-party, verified against the V2 source at v2.3.0, and leaves every credential command to the user. The kit's rules gate on the environment, read live state before acting, close only what the agent opened, and never stop the user's server or service. It is off by default; turn it on with `--kits terminal-tools`.
- **`--strict-consent`** (the *Strict consent* switch on the console's Constitution page)
  brings back the old behaviour: every commit and push asks, own branch included. The install
  records it (`Own-branch pass: off`), every rebuild and upgrade keeps it, and the carrier
  says so under the rule.
- **Auto-merge green PRs, off by default.** Say "turn on auto-merge" and the `rule` skill writes a standing rule into `user-rules.md` (global or per project; the project layer wins). With it, the `ship` skill and a factory's close step arm the forge's auto-merge on a PR the agent opens, on the reviewed head, only when the base branch has required checks: docs and tests only can arm at once, other code waits for one approving review (or the blind reviewer, for a solo repo), and a sensitive diff never arms, whatever the rule says. An armed PR is disarmed before any later push. Without the rule nothing changes, and the agent says once per session in a repo how to turn it on. No host gates a merge command, so the rule is text on every host; see `docs/guides/auto-merge.md`.
- **Sub-agents are judged at SubagentStop.** The done gate reads the sub-agent's own transcript and judges each git root it wrote under against that root's own list. A block keeps the sub-agent working; an inferred check there is a stderr line and a ledger entry only.
- **The `geneseed` skill covers a reinstall.** Its trigger now names reinstalling, updating,
  upgrading, repairing and re-running the install, and it opens with the rule: start from the
  install's `rebuild` command, change only the named flag, run the command a refusal prints, and
  add `--reset` only when the user asked for the defaults.

### Fixed
- **Bob prints the readiness banner once.** Bob's first-reply override told it to begin with the sigil line, and Bob also echoed the theme's fenced banner block right under it: two banners in every first reply. The override now says to print the sigil line once and never reproduce the banner block. Reaches a Bob install on its next emit.
- **`install.cmd` puts `geneseed` on PATH, as `./install` does.** After the setup wizard, when `geneseed` is not on PATH, the Windows installer now runs `geneseed link`, which writes `%LOCALAPPDATA%\Geneseed\bin\geneseed.cmd` and adds that folder to the user Path. Before, a fresh Windows clone had no `geneseed` command until the user found `geneseed.cmd link`. The check is `where $PATH:geneseed`: a bare `where` also searches the current folder and would find the clone's own launcher. A failed link only warns; `geneseed.cmd` still works from the clone. npm installs are unchanged, since npm already puts `geneseed` on PATH.
- **A background launch is not a pass.** A check started with `run_in_background`, or moved to the background after its foreground timeout, counts only when its task notification says it completed with exit code 0. Before, the launch itself counted, which was 76 of 112 accepted passes in 30 days of real transcripts. A task notification no longer opens a turn.
- **An excluded rule is no longer cited by the instructions file.** Owner decision D3 (2026-11-11) made an excluded rule off, but the carrier still cited it: an install that excluded process 5 read `(*Consent Before Push*)` in §3, Foreman mode and three process rules. The render now removes a parenthetical citation of an excluded rule, and only that name from a list of citations. The rule files on disk keep every citation. `geneseed doctor` refuses a carrier parenthetical that mixes a doctrine citation with other words; the three such sites (§3 twice, §6) and one in ops 4 were rewritten. Reaches an install on its next emit; a build with no exclusion is unchanged.
- **Skill and agent descriptions no longer end in `;`.** A description keeps the first clause of the trigger, and a clause that ended at a `;` kept it: six skills (dependencies, geneseed, loop, review-response, skill-forge, wayfinder) ended their `description:` in a `;`, which reads as text cut short. That `;` is now a `.`. Reaches an install on its next emit.
- **`geneseed help <hook-verb>` prints the hook's help instead of refusing.** `geneseed help context` (and `geneseed context --help`) answered with the hook-verb refusal and exit 2. It now prints one line saying the host runs it as `geneseed-hook context`, then that binary's own help for the verb, and exits 0. A bare `geneseed context` still refuses.
- **The notebook path names `.claude/` or `.bob/` on a project install.** On a Claude Code or Bob project install the notebook is `.claude/notebook/` or `.bob/notebook/`, but the Foreman mode's ledger and status files and the notes file of every skill and agent self-improvement loop said `notebook/…`, a folder that does not exist at the repo root. They now carry the prefix, as §6 already did; Bob's global `rules/geneseed.md` says `../notebook/`. OpenCode and OpenClaude project installs, plain bundles and the shared tier's notes path are unchanged. Reaches an install on its next emit.

## [5.3.1] — 2026-11-12

**Upgrade note.** The fixed hook commands, matchers and plugins reach an install only when it is emitted again: run `geneseed rebuild-all` after the update.

### Fixed
- **A gate that cannot run asks instead of letting the call through.** A gate verb that cannot parse its arguments, or runs on a Node below the floor, asks (Bob warns and exits 0, because an exit 2 there refuses every tool). An OpenClaude gate that cannot start asks. On OpenCode each guard gate runs alone, and a gate error asks on OpenCode 2.
- **A Bob call that carries text is a write, whatever the tool is called.** The check went by tool name only, so `create_file` to `user-rules.md` passed.
- **The OpenCode content scan reads `edits[]` and nested calls.** The ownership gate skips headless `geneseed-*` sessions, and its marker survives a restart.
- **A read-only agent cannot dispatch or open a shell monitor.** `Monitor` joins the shell matcher, and Bob spawns are counted.
- **Geneseed's hook handlers are recognised by signature** (shim, verb and this install's root), not by deep equality. A flag change no longer stacks a second group, a field you added such as `timeout` survives, and uninstall removes what it finds. A commented settings file gets the canonical groups printed.
- **A commented `opencode.json` is refused whatever its extension**, and uninstall removes the bash gates the manifest recorded.
- **Stop prints one document.** The change report was lost behind raw model output. The `learn` model call is bounded (`GENESEED_LLM_TIMEOUT`, default 120 s), and no lesson is keyed on a dispatch id.
- **The OpenCode context plugin keeps the prompt prefix stable**: reminders are appended, and the model line is pinned per session.
- Host docs: one dated "What is verified" block, and Bob's `learn` and `process-1` wording corrected.

### Added
- **`GENESEED_HOOK_TAP`**, opt-in, records what a host really sends, every string redacted to its type and length. `doctor --probe` sends Bob its own payload shapes.
- **A ceiling on the skill listing**, gated by the doctor and drawn in the console on a Claude Code install's details row.
- `tool-gate` takes `--no-consent`.

### Changed
- The host canary runs the OpenCode guard's deny on the real hosts against a scripted model on loopback. The twins tool writes every plugin copy that can be byte-identical (6 -> 48 rows).
- Console dependencies: marked 18.1.3, vite 8.3.7, @vitejs/plugin-react 6.3.0, vitest 5.1.0, jsdom 31.0.0, with `web/dist` rebuilt.

### Removed
- The drifted `adapters/claude-code/settings.json` sample.

## [5.3.0] — 2026-11-11

### Added
- **A factory run records its times, and `geneseed factory report` prints its numbers.** `init` stamps `started`, and `record` and `decide` stamp `at` on their history entry. `record --tokens <n>` stores the token count the host reported for the stage's agent; nothing estimates one, and there is no cost in money. `report` is read-only and prints one JSON object: per stage its runs, its reworks (an outcome that spent a cycle), its work time and its tokens, and for the run its work time, the time it waited at human gates, its tokens and its transitions. A number nobody recorded is `null`, never 0, so a `FACTORY.md` written before this release still validates and still runs. The `retro` brick and the Rite's stop report copy those numbers, and `retro` adds how many rounds each `review-panel` seat failed.
- **The factory queue.** Ask the agent for the queue, or name no work item: the `factory` Rite lists the open issues that carry the label `factory` (or the label you name) and you pick one, several or all. Several picks run in sequence, each as its own run in its own worktree with its own merge question; a run that holds a gate holds the queue. No config file, and nothing starts a run by itself.
- **`intake` can refuse a work item.** The new outcome `reject` holds the gate when the item is already done, a duplicate, or against a rule the project states, with the reason and its evidence: `ok` accepts the refusal and stops the run, `amend` re-runs `intake` with your reason to build it, `no` stops. The three shipped factories route `reject` to `$stop`. A factory with no `reject` edge still passes `check` and stops the same way, so a factory of your own, and a run already in flight, need no change. `reject` names no lane: `intake` stays a plain stage.
- **Factories › Active is a board.** With no run selected, the console shows every registered run as a card in three columns: **Waits for you** (a held gate, or a `FACTORY.md` that cannot be read), **Running**, and **Ended**. A card gives, on one line, where the run stands (a held gate as `stage · outcome`), its task as `i/n`, its work time, the wait still open at its gate, and each cycle spent above 0 as `name n/max`; the list rows carry the same line, and the list's header names an open run by its title, not its root path. `geneseed factory report` and the board add `openWaitMs`, the wait still open at a held gate, measured to the time of the call or the poll. A card opens the run, which gains a timeline: each history entry with its outcome or your answer, its time, its duration and a rework mark, and for a held run the gate's stage, outcome and the path of its note. `GET /api/factories/active` adds `metrics` to each live run. The board is read-only: you answer a gate in the agent's session. Its poll no longer writes `factories.json` either (it used to stamp a closed run and drop old rows every 5 s, and could race a `factory init`): `geneseed factory init` now does that tidying, dropping a run whose worktree is gone and a closed run 7 days after an init first saw it closed.
- **`geneseed --version`, `help [verb]`, and a nearest match for a mistyped verb.** `geneseed stauts` answers `unknown command 'stauts'. Did you mean 'status'?`. `build --help` and `validate --help` list every flag with its choices, read from the generator instead of a copy. A verb's long help moved to a `description` its own `--help` and the console's CLI page show; top-level help is one line per verb.
- **`doctor` prints one progress line per theme on stderr during a sweep.** stdout is unchanged.

### Changed
- **The always-on catalogue is about 1 500 tokens lighter.** Every theme's skill and agent purpose line is about 40-60 characters, followed by the unchanged "Use when" trigger; the ten council seats are one line each. Measured on a Claude emit, imperial: 17 964 -> about 12 100 characters.
- **The lean root is lighter and says one thing about commits.** Consent Before Push gains a batch for a dispatched worker, crew or slice: it commits in its own worktree, never pushes, never merges outside its own branch. The commit, pipeline and parallel-agents Rites, the developer spec and Foreman mode now agree, and a Rite never loosens a Doctrina. Repeated always-on text is trimmed, and three clauses the lean text had lost are back.
- **Lean drops the Latin rule names and the section epigraphs.** `### Dictate I — Sealed Secrets` instead of `— Arcana Sigillata · Sealed Secrets`; the full footprint and the on-disk `laws/` and `doctrines/` keep the voice. The two "given in brief" notes are one. About -400 tokens on the imperial theme.
- **SessionStart and SubagentStart no longer send the untouched `user-rules.md` seed explanation** above your first rule (1 690 -> 315 bytes for a seed with two rules), on Claude Code and in the OpenCode context plugin. Text you wrote above your rules is still sent.
- **`status` piped or redirected prints no box and no padding** (4 783 -> 1 378 bytes on a typical machine).
- **`version`, `diff` and `uninstall` default to the one install there is.** With several global installs and no `--target`, `uninstall` refuses with exit 2 and lists the targets, also with `--yes`. On a machine with only a Claude install, `uninstall --yes` now removes it (it used to aim at an empty OpenCode folder and exit 1).
- **`tui` is retired and `bootstrap` is `upgrade --setup`.** Both still work for one release: `tui` points at `geneseed menu`, `bootstrap` prints a deprecation line and runs the same flow. `upgrade --theme NAME` is added.
- CI runs the Ubuntu suite once under c8 instead of a separate coverage job, and a new `suite-count` job requires the Windows shards' summed test count to reach the whole-suite floor.

### Fixed
- **A very long command no longer outruns the hook gates.** Two gate regexes were quadratic: a 540 KB command took about 80 s, past the host's hook time-out, and the call went through unguarded. Both are linear with the same verdicts, and a command over 64 KB makes the gate ask before it reads it. The OpenCode guard gets the same regex.
- **A large `apply_diff` (Bob) no longer outruns the secrets gate.** The diff is read in one pass, and a diff over 64 KB asks.
- **A gate whose module fails to load asks instead of letting the call through.** A non-gate verb that fails writes one line on stderr and stays silent on stdout.
- **The console no longer freezes for about 12 s after a job.** The doctor runs on a worker thread for the daemon and for every per-install view (the Doctor page), and a worker that dies records a failed verdict instead of respawning on every poll.
- Console: truncated labels show their full text on hover; a failed Ledger read says why and offers a Retry that keeps focus; polls that return the same data no longer re-render; a Popover closes when Tab leaves it; the Loops jump respects reduced motion; a failed profile read says so.

## [5.2.0] — 2026-11-10

### Changed
- **OpenCode: a gate whose rule you switch off is removed from `opencode.json`.** The install manifest now records the `permission.bash` entries Geneseed itself added (`bash_gates`). A rebuild with the process pack off, with *Consent Before Push* excluded or with `--no-deletion-gate` removes the recorded entries that still read as Geneseed wrote them. An entry that was already in the file, or that you changed, stays and is named in the warning. A commented `opencode.jsonc` is still never rewritten: the build names the entries to remove.

### Added
- **`geneseed export --out <folder> [--profile <file>]`** writes the skills, the agents and the constitution as catalogue entities for a shared library that is not a Geneseed install: one folder each, with `SKILL.md` or `AGENT.md` (frontmatter `name` and `description` only) and a `metadata.yaml` (type, owner, maintainer, version, status, compatible tools, licence and origin of a credited port, `requires`). A reference to another exported entity takes its exported name and becomes a requirement; a skill's side files move under `references/`; the constitution is one `laws` entity that every citing entity requires, written as one file per category (`ontology.md`, `laws.md`, `doctrines-<pack>.md`) behind a `LAWS.md` index. The profile, a JSON file, carries the library's own values (name prefix, owner, maintainer, folder names, `only`/`exclude`); a git checkout's `export.profile.json` is the default, `--profile none` ignores it, and the npm package does not carry it. One way: `src/` stays the source. Vendored folder skills and aliases are not exported, and are named.
- **`geneseed build --force`** takes Geneseed's copy of every file it ships, for that one build. It replaces a shipped file you edited and a file of yours at a shipped name, removes a retired file you edited, and removes retired skills an older build left in a bundle. Every file is named. A skill or agent under a name Geneseed does not ship is never touched, nor are memory, the notebook, your rules or your profile. To keep your own file at a shipped name for good, use `--exclude-skills`.
- **The console says when an install holds files a rebuild keeps.** Each emit records them (`kept` in the manifest, `kept` and `stale` in a bundle's `.geneseed-srcdirs.json`), `/api/installs` returns them as `leftovers`, and the install's panel lists them with a **Replace with Geneseed's copies…** button that runs the forced rebuild behind a confirm naming each file.
- **`geneseed build --prune-gates`**, for an install made before this release, which has the gates and no record. For that one build it removes every such entry still set as Geneseed writes it; an entry you changed stays. No rebuild replays it. Take the install's `rebuild` command from `geneseed status --json` and add the flag.

### Fixed
- **OpenCode: the change report is posted once, however many projects are open.** One `opencode serve` loads the guard plugin once per opened project and every instance hears every session, so a rule or memory change was reported once per project: four projects, four identical messages. The instances now share a marker per change, and the first to claim it reports.
- **A destructive command hidden behind an escaped quote or a line continuation is read as what it is.** `echo 'it'\''s done' && rm -rf /` and `rm -rf \⏎ /` passed every gate, because the gates' lexers treat a backslash as an ordinary character. Every Bash gate, on Claude, Bob and OpenCode, now reads one normalised form of the command (`shellReading`): continuations joined, an escaped quote or separator made inert. PowerShell commands keep their backslashes.
- **The loss gate no longer looks in the wrong folder after `popd` or a `cd` inside `( … )`.** The directory is unknown from there on, so a relative removal asks.
- **Consent Before Push asks for a commit or a push, not for the words.** `git log | grep push`, `cat .git/hooks/pre-commit.sample`, `git stash push` and `git diff -- docs/commit-style.md` no longer ask. The ask stands unless every segment is a program that only reads or `git` with a read verb.
- **The done gate no longer accepts `npm test; echo "exit: $?"`,** a check run in the background (`npm test &`), or one behind `||`.
- **The managed block is found the same way by every reader.** The hook-side readers and the OpenCode plugins still matched a marker anywhere in a line after the writer stopped doing so; one module now defines it.
- `tests/mutate.mjs` requires a mode and refuses anything else (`--help` used to start the matrix, which edits product files), and restores a file an interrupted run left mutated.
- **An OpenCode project install no longer deletes the user's own `agents/`, `skills/`, `laws/` or `AGENT.md` at the repository root.** The bundle now records each file it writes (in `.geneseed-srcdirs.json`) and owns only those: a file already there is kept and named in a warning, a rebuild prunes only recorded files, and uninstall removes only recorded files. Before, the second emit wiped those folders and uninstall deleted them whole. A bundle built by an older version has no record: the next build overwrites what it ships, removes nothing, starts the record, and names any retired skill it left behind (`--force` removes those).
- **`geneseed uninstall` on an OpenCode project no longer deletes `.opencode/` on a retry.** A file of the user's under `.opencode/` made the first pass report INCOMPLETE with the manifest already removed, and the retry it advised then removed the whole folder. The uninstall now completes in one pass and leaves the user's files, and the whole-folder removal kept for pre-manifest installs runs only where the root still carries a bundle marker.
- **The managed block in `CLAUDE.md` / `AGENTS.md` is found by whole-line markers.** A sentence that mentioned `<!-- BEGIN GENESEED -->` was taken for the block's start, and the next emit silently deleted everything from that sentence to the real block.
- **Editing a shipped `SKILL.md` no longer makes the next emit delete that skill's side files and licence files.**
- `tests/unit/sandbox.test.mjs` no longer fails when run as root.

## [5.1.1] — 2026-11-10

### Added
- **`geneseed memory consolidate`** rebuilds the memory index by hand: `MEMORY.md` and `topics/`, from the fact files on disk. It prints `+N indexed, -N pruned` and each pair of facts that share a description, and never merges them. It takes `--memory <dir>` like `list` and `rm`; a fact name, `--archived` or `--purge` is refused with exit 2.

### Fixed
- **The memory instructions name a command that runs.** The rule skill, the `memory-curator` agent and the memory README told the agent to run `geneseed learn --consolidate`, which the CLI refuses: `learn` is a hook verb. They now say `geneseed memory consolidate`. The `learn` hook still rebuilds the index after every fact it writes.

### Removed
- **`adapters/claude-code/skills/geneseed/SKILL.md`**, a stale hand-written copy of the `geneseed` skill that no install used. It told the agent to run `geneseed learn` and `geneseed context` by hand. The skill every install gets is rendered from `src/skills/geneseed.md`.

## [5.1.0] — 2026-11-09

### Added
- **Every shipped factory checks the work after the loop, and the `checks` and `review-panel` bricks.** `checks` (as `tester`) runs the repo's done list as the base branch holds it, never the branch's copy; a red command or a command that changes a tracked file fails it; a timeout, a missing tool, a failed fetch or no default branch is an `error` whose finding starts `environment:` and holds for you; the tree is restored afterwards, whatever the outcome. Once every command passes, a diff that touches a locked path holds for you. The locked paths are the done list, `.github/workflows/`, `.gitlab-ci.yml`, `.geneseed/factories/`, `loops/`, `bricks/`, and each path in the factory's new `protected` list, a rename's old path included. At that gate, `ok` lets it through, `no` stops. With no done list on the base, `checks` proposes one from the base's manifests and holds; on your yes it goes to the base by a PR of its own for you to merge, and `checks` runs again once. `review-panel` seats agents by the work item's size and areas from the factory's new `review.seats` table (default: `reviewer`, plus `tester` for medium, plus `steward` for large; `security`, `performance` or `user-advocate` by area), each blind to how the change was built, and merges their verdicts. The order is now loop → `checks` → `review-panel` → `holdout` → `pr-open` → `merge-gate` → `retro`; a failed check or review sends the work back to the loop, twice at most each (cycles `checks` and `review`). `geneseed factory check` refuses a seat that names no shipped agent (a project's own agents are not seats), a size with no list, and a malformed `protected`.
- **`intake` can ask.** It reports `needs-info` when a question only you can answer blocks the work, and holds: answer with `amend` (three times at most), go on with its stated assumptions with `ok`, or stop with `no`. `needs-info` names no lane, so `intake` is not a fork. It also rates the work item's `size` and `areas` for the review panel. Factories written before keep working, and so do runs in progress: the `needs-info` edge is optional, and without one, `ok` follows intake's `pass` edge. Add the edge only to route `needs-info` elsewhere.
- **The merge is proposed at the end.** After the close commit, when CI is green, the `factory` skill shows the PR, the CI state and the review verdicts, and asks you once whether to merge; on yes it squash-merges. A run still never merges without that yes, and never enables auto-merge.

### Changed
- **A reinstall or upgrade moves aside the skills an old build left behind.** Every global emit (so `rebuild-all`, `upgrade` and `migrate` too) moves each `skills/<name>` folder that an earlier build rendered under a name that no longer ships (an old alias or a retired skill), and that no manifest owns, to `<config dir>/archived-skills/<name>/<timestamp>/`, on Claude Code, Bob, OpenClaude and OpenCode, with one `pruned retired skill` line each. A folder moves only when it is a plain, readable directory with no links in it and its `SKILL.md` has the Geneseed render shape (`name:`, a JSON-quoted `description:`, and outside code fences a `# <theme skill label>: <name or the skill it aliases>` heading); a same-name skill of your own stays, and `migrate --dry-run` still lists it as an orphan.
- **`geneseed migrate --dry-run` prints `would prune`** for each folder the next emit moves, now for OpenCode too; `/api/migrate/preview` gains a `prunes` list, and `orphans` lists only what stays.
- **The Factories page draws every `loop:` stage as a compact box.** On the main path as in a fork's lanes, a loop stage names its loop over `whole loop` (or `not in catalogue`), and during a run `at <node>` names the child loop's step. The ring no longer sits inside the factory graph; the Loops page still draws it.
- **The factory transition ceiling is 60 per task** (was 30), and so at most 1200 over a run, for the two new stages and their laps.

### Fixed
- **The factory counts spec tasks as CommonMark reads the list.** A numbered line nests only from the text of the task above it, so tasks indented 1 or 2 spaces, or under a two-digit marker, are no longer lost; a backtick fence whose info string holds a backtick no longer hides the tasks under it; a heading indented 1–3 spaces, or a setext heading, now ends the list; and a task's own indented paragraph, `---` or `##` no longer ends it.
- **`geneseed factory record --spec` says what it checks:** a `spec.md` one folder under `specs/`.
- **A hand-edited `FACTORY.md` is refused for every stage it names** that the factory graph does not hold, and for an `awaiting` that does not match the status; `decide` on such a file gives the readable-state error, not a TypeError.
- **Every `geneseed factory` path argument is relative to the current directory.** `--spec` used to resolve against the git root.
- **`geneseed factory record --carry-file` and `decide --note-file`:** free text (your words, a stop reason) is written by the agent's file tool to a file, never put on the command line.
- **The factory skill pipes the porcelain into `geneseed factory record` in one command** (`git status --porcelain --untracked-files=all | geneseed factory record …`), in a POSIX shell and in PowerShell; `record` strips the CRLF and the leading BOM Windows PowerShell 5.1 can add. A record line whose spec path, carry path or outcome holds `commit` or `push` still makes the git gate ask: a false alarm, answer yes. `factory init` refuses a slug holding `git`, `commit` or `push`, which removes the commonest case.
- **A project factory that shadows a shipped one is named** in `geneseed factory check` (`overridden`), a factory parse problem names its level, and a project file that does not load makes `factory init` refuse instead of running the shipped graph of that name.
- **`geneseed factory check` refuses an environment outcome routed to a loop:** `checks` `error` and `merge-gate` `none` may not lead to a `loop:` stage or `$lane`.
- **An amended fork no longer keeps its old lane**, and **an amend at the spec gate may add tasks even after a loop that ran before the spec**: only the first task loop freezes the count.
- **A spec under a non-ASCII slug records:** the engine unquotes git's quoted porcelain paths.
- **`merge-gate` reads CI from the checks' states, never the exit code**; a red (1) or pending (8) exit is a verdict, not an environment failure.
- **The review panel no longer reviews `FACTORY.md` and `LOOP.md`**, and **the run report finds the notes of closed loops in git**.
- **The merge proposal states its guard truthfully:** `gh pr merge` runs only on your explicit yes in chat; no Geneseed gate asks before it.
- **The factory docs state the transition ceilings right** (60 per task, 1200 at most over a run, gated against the engine), the `factory-forge` example lists the stages of the factory it names, and a done-list branch that already exists on the remote is reported, not pushed over.
- **`geneseed web start` ends an unrecorded console of this install by challenge and response.** The console hands out a single-use nonce that lives 30 s, and the proof covers the port and that nonce, so a proof an impostor collects while the console is down can no longer shut the real console down later. A console from before this change gets no proof: it is named and left running, to be ended by hand once.
- **`geneseed web start` names a console of this install without the shutdown secret** (a foreground `geneseed web`, or a daemon that could not read its secret) and says how to stop it, instead of reading as an impostor.
- **An `--exclude-rules "comms 5"` exclusion (the retired *Mark the Ask*) says what it stopped doing:** the ask markers now bind inside comms 1, so the exclusion no longer removes them.
- **A rule exclusion whose address once belonged to a retired rule, and now belongs to a different live rule, warns loudly at build time**, naming both rules.
- **The Factories graph draws a fork only where the engine sees one**: a brick that declares a named outcome. A `loop:` stage, or a brick whose pass/fail edges reach two stages, is no longer drawn as lanes. Many routes back into one stage now land inside its box instead of overflowing it.
- **Factories › Active** says which install's catalogue drew a run's bricks and loops, shows "No runs yet" when the active-runs payload has no `factories` list instead of loading forever, and a catalogue payload without `factories` no longer crashes the page.
- **Stacked library list:** a click on the open row no longer keeps the list open for a later Ctrl-K jump from outside, and ArrowDown from the filter unfolds a folded list before it focuses the first row.
- **The pinned Primary agent row follows the text, category and Show filters**, so "No matches" and the picker count agree with the rows; its loadout is read once. "Show all rules" in the Loadout panel collapses again when you open another agent.
- **`docs/web-ui.md`** describes both ways to start a factory (the agent request and the by-hand worktree command), the fork definition, and the catalogue the Active tab borrows.
- **A loop's discard no longer stashes `FACTORY.md`.** The `loop` skill's discard kept only `LOOP.md` out of the stash, so a loop run as a factory stage stashed the factory's state with the attempt: an untracked `FACTORY.md` was lost, and a tracked one rolled its counters back. The discard now keeps both engine files, and the `checks` and `review-panel` bricks, which delete the untracked files their commands created, never touch either.
- **`geneseed factory record --spec` refuses a spec that is not at `specs/<slug>/spec.md`.** It took any path inside the worktree and stored it, and every later action then refused `FACTORY.md` as unreadable. The refusal now comes first, names the required shape, and leaves the state as it was. The `--spec` help names the shape too.
- **An amend at the spec gate may add tasks.** The factory froze the task count at the first `--spec` record, which comes before the spec's human gate, so a spec amended to list more tasks was refused. The count, and the run-wide ceiling with it, now follow each `--spec` record until the first loop launches; from then on they are frozen as before. The amend cap of 3, the per-task ceiling and the 20-task cap still bound every run.
- **A factory run with no loop closes cleanly.** The `factory` skill closed every run with `git rm -f FACTORY.md`, which fails in the `docs` lane of `issue-to-pr`: no loop runs there, so `FACTORY.md` is never tracked. The close step now deletes an untracked `FACTORY.md`, and commits and pushes only when there is a removal to commit; with no close commit, the final CI state is the one `merge-gate` read.
- **The `spec` brick states the task format the factory counts.** It now names the heading the engine looks for, the numbered-item forms, the indentation and where the list ends, and refers to the factory's task limit. In a factory it names the run's slug (it said the loop's title) and takes an amendment from the stage's carry (it said LOOP.md's notes); in a loop it keeps both as before. The count now matches it: a numbered sub-item (`   1.` under `1.`) is no longer counted as a task, and a fenced block in the list no longer ends it at a `# comment` line.
- **An environment failure no longer goes back to the loop.** `checks` reported a failed fetch, no default branch, a timeout or a missing tool as a `fail`, and `merge-gate` reported CI still pending after 30 minutes as a `fail`; every factory routes `fail` back to the loop, whose code cannot fix them, so each one burned laps and cycles. `checks` now reports them as `error` and `merge-gate` as `none`, each with a finding that starts `environment:`. Both outcomes already hold for you: `amend` runs the stage again once the environment is fixed, `no` stops. No factory graph changes. The `factory-forge` skill says never to route those outcomes to a loop.
- **A proposed done list reaches the base by PR, never by a push to it.** At `checks` `none`, the `factory` skill pushed the done list straight to the default branch, against the rule every factory gives every stage: push only your own branch. It now commits the file in a separate worktree on its own branch, `geneseed/done-list-<slug>`, pushes that branch and opens a PR for you to merge; `ok` still waits until the file is on the base.

## [5.0.4] — 2026-11-09

### Added
- **The Factories page draws a factory vertically, with its forks.** Stages run top to bottom; the lanes of a fork sit side by side, each labelled with its outcome, and join again at the first stage they all reach. Routes back are rails on the left (`↺ <cycle> · max N`), stop edges one rail on the right; a live run lights the lane it took and the stage it stands on. A loop stage's ring is about twice its old size. The graph never scrolls sideways: in a narrower pane its rails become tags and its lanes shrink to compact boxes, and only below about 524 px do the lanes stack.
- **The factory engine and `geneseed factory`.** A factory carries one work item through a graph of stages, each a brick or a whole loop (`loop:<name>`). A failure may route back to an earlier stage, but only through a declared cycle with its `max` (5 at most). The state lives in `FACTORY.md` beside the child loop's `LOOP.md`. Every run ends by construction: 30 stage transitions per task, and a run-wide ceiling fixed at the first spec record (20 tasks at most). The CLI has the actions `check`, `list`, `init`, `next`, `record` and `decide`. It refuses an outcome that contradicts the child loop's `LOOP.md`, a dirty tree after a stage outside a loop, and a hand-edited `FACTORY.md` past the engine's bounds. See `docs/reference/factory-actions.md`.
- **The first shipped factory, `bug-report-to-fix`, and the `factory` skill.** The factory runs `intake` → `loop:bugfix` → `pr-open` → `merge-gate` → `retro`, and red CI at `merge-gate` sends the fix back to the loop, twice at most. The run ends at an open PR with green CI; the merge stays yours. The `factory` skill creates the run's worktree on `loop/factory-<slug>`, steps the engine, and runs each loop stage through the `loop` skill in that same worktree. Four new bricks: `intake` (reads a request, a document, or a GitHub or GitLab issue), `pr-open` (pushes, which asks, and opens or updates the PR), `merge-gate` (waits for CI, 30 minutes at most, and asks you when the repo has no CI) and `retro` (writes the run report to `.geneseed/factory-runs/<slug>.md`). Each run is registered in `factories.json` beside the loop registry. See `docs/concepts/factories.md` and `docs/guides/run-a-factory.md`. Run `geneseed rebuild-all` to get the skill.
- **A Factories page in the console**, in the rail's Build group after Loops. **Templates** lists the factories an install resolves and draws the selected one as a graph: its stages as blocks left to right, joined by lines labelled with their outcomes; each `loop:` stage as a block holding its loop's ring; each route back as an arc above the row with its cycle and `max`; `close` and `stop` as end caps. **Active** lists every registered run, polled, and draws it with its current stage lit, its cycle laps, its task number, and the child loop's current node. It reads `GET /api/factories/catalog` and `GET /api/factories/active`. It changes nothing in a run; the Active poll only drops finished runs older than 7 days from `factories.json`, as Loops › Active does for `loops.json`.
- **A second shipped factory, `issue-to-pr`, and the `triage` brick.** The factory runs `intake` → `holdout-write` → `triage` → one lane → `holdout` → `pr-open` → `merge-gate` → `retro`. `triage` is a fork: it reads the work item and reports the outcome that names its lane (`bug`, `feature`, `deps`, `refactor` for the matching loop, `docs` for the `docs-update` brick). A failed scenario or red CI sends the work back to that same lane, twice at most each. The merge stays yours.
- **Factory forks, named outcomes and `$lane`.** A brick that declares an outcome other than `pass`, `fail`, `error` or `none` is a fork: each outcome has its own edge to its own lane, a loop or a brick. `geneseed factory next` hands a fork its `lanes`, and the outcome recorded names the lane taken, kept in `FACTORY.md` as `lane`. An edge target or a cycle node may be `$lane`, the stage the run's most recent fork chose, so a route back returns to the lane the run took. `geneseed factory check` refuses `$lane` with no fork, or before any fork on some path; cycles, their `max` and the transition ceilings are unchanged. The `loop:$triaged` stage, the factory's `loops` list and `record --loop` are retired: `check` (and so the doctor) names each with its replacement, and never rewrites a user's file.
- **The `factory-forge` skill.** It composes bricks and loops into a factory of your own. It interviews you for the input, the stages, the human gates, the failures that route back and their `max` (5 at most), then writes `.geneseed/factories/<name>.json` (project) or `~/.config/geneseed/factories/<name>.json` (global). It runs `geneseed factory check` until the file passes and explains each rule a problem names. When a stage needs a brick that does not exist, it offers the `brick-forge` skill or runs it: `brick-forge` stays the only skill that writes bricks. Then it hands the factory to the `factory` skill. Run `geneseed rebuild-all` to get the skill.
- **A third shipped factory, `analysis-to-build`.** The factory runs `intake` → `spec` → `loop:feature` → `pr-open` → `merge-gate` → `retro`. The `spec` stage writes `specs/<slug>/spec.md` with an ordered task list, and you approve it at its gate; the spec is then committed, and `loop:feature` runs once per task, in order, in one worktree, with one PR at the end. Red CI after the last task sends the work back to the loop as one extra task: `geneseed factory next` hands out the last task's index with `extra` set to the stage that sent it back (`"merge-gate reported fail"`). That lap spends cycle `ci` (twice at most) and the transition ceilings, and gives no fresh budget.
- **Holdout scenarios in every shipped factory, and the `holdout-write` and `holdout` bricks.** After `intake` (or `spec`), `holdout-write` writes 3 to 8 prose scenarios (given / when / then) to `~/.config/geneseed/holdout/<slug>/`, outside the worktree. After the loop, `holdout` plays them against the built change, before `pr-open`. A failed scenario sends the work back to the loop with one sentence per failure (observed against expected, never the scenario's text), twice at most (cycle `holdout`). `error` stops the run, for example when the diff touches the holdout folder. Both stages run as `tester`, and the `factory` skill never hands holdout content to the developer. No hook refuses a read of the folder on any host: it is protected by its place outside the worktree, by `holdout`'s `error` and by the skill's rule.
- **`geneseed loop init --factory <slug>`** stores on the loop's registry row the factory run the loop is a stage of.
- **`geneseed loop init --note <text>`** starts the new loop's notes with that text, so a factory can hand on the reason a stage failed.

### Changed
- **The console's Library, Loops and Factories pages stack their panes when the page is narrow.** When the page has less than 1174 px for these panes (for example half a window), the reader could not keep 560 px beside the rail and the list. The panes now go one under the other, each block only as tall as its content. Under the page header comes a toolbar card: the sections as one row of buttons with their counts (the open one filled with the accent), the filter with the usage filter beside it, and the categories as chips (only for a section with categories). Next comes a picker card: its header shows how many entries the filter leaves and which one is open; under it, about five rows scroll on their own. Picking a row keeps the picker open, so the next entry is one click away. A link to an entry from outside the list opens with the picker closed, and a section opens with it open. The entry comes last, as a plain card. A locked Library (Personal › Memory, Notebook) stacks only under 942 px. The reader no longer scrolls sideways: the start command and code blocks wrap, a source path breaks after a slash, and a loop ring scales up to its own drawn width (it was capped at 680 px, which drew the widest shipped ring at 82%). The ring takes the width that keeps its labels at 11 px or more before "How it runs" sits beside it; a reader narrower than that still shrinks them. The Constitution's packs column and the Docs map's piece panel go under their content when it runs out of room, not at a fixed 1180 px window width.
- **The Library's Loadout panel, redrawn.** The total in tokens comes first, with the install it was read from and the delta against the primary as pills. The bar shows three groups (Constitution, Catalogues, This agent) instead of one slice per block, each with its own card; the Constitution card is folded for an Adept. The rules start with the ones the agent's spec cites, then one pill per pack, and the full list sits behind "Show all". What is not counted moves to a footnote.
- **The Constitution table's last columns read Status, Rule text, Enforced by, Hook gate**, so each switch sits beside what it acts on. When the table is narrower than 760 px, Status and Enforced by still fold into chips under the rule name.
- **The loop engine ignores `FACTORY.md`** in its scoring and porcelain checks, as it ignores `LOOP.md`. Loop behaviour is otherwise unchanged.
- **Doctrine comms 5, *Mark the Ask*, merged into comms 1, now *Codes and Markers*.** Both rules set the reply format and shared one example, so one rule now holds the reference codes and the ask markers. The id `mark-the-ask` is retired and never reused; the doctrines now hold 30 rules. An install that excluded `comms 5` gets a warning ("comms 5 was retired") and excludes nothing; the rebuild does not fail. *Automate Repetition* (craft 1) and *Search Before Creating* (craft 4) lose the sentences that repeated each other, and the Memory section points to *Persist Insight* instead of restating it. The lean root is about 900 characters shorter. Run `geneseed rebuild-all` to get it.
- **Five situational rules keep one line in the lean root.** *Edit the Source, Not the Surface*, *Record the Probe, Not the Snapshot*, *Restart Is Not Reload*, *Serialize Against a Rationed Resource* (ops 3, 5, 6, 7) and *External Gate* (rigor 5) now carry one trigger sentence in a lean install; the full text stays in the pack file, which the root already points to. The full footprint does not change. The `parallel-agents` and `workflow` skills cite *Serialize Against a Rationed Resource* at their fan-out step. The lean root is about 1 200 characters shorter, and the lean size ceiling drops from 41 612 to 40 312. Run `geneseed rebuild-all` to get it.

### Fixed
- **A loop can pass in a project with no linter.** The `test` brick listed a check the project does not have as `SKIPPED`, which the engine rightly refuses for a `pass`, so `bugfix` and `feature` could never close on such a repo (found by the factory end-to-end run). The brick now lists it as `<check>: N/A (not configured)`; a check that exists but did not run is still `SKIPPED` and still blocks.
- **`pr-open` builds the PR body from what it is given.** It asked for the loop's notes, which leave with `LOOP.md` when the loop closes; it now uses the run's `requirement` and `input` and the branch's commit subjects.
- **The Loadout panel no longer counts user rules a sub-agent never receives.** On a host with no SubagentStart wiring (Bob, OpenCode), or an install emitted before it, the user rules render muted with the reason and are left out of "Rules it follows".
- **`geneseed factory record` no longer accepts `pass` from a loop stage on a HEAD move alone.** With no `LOOP.md` left, `pass` now also needs the loop registry to show a `geneseed loop init` in the worktree after `factory next`. `next` stores the launch time, and each `loop init` stamps the registry row with a new `initAt`. Without that evidence only `fail` is accepted.
- **`geneseed loop init --note-file <path>`** now reads the starting note from the file, as `record` does. Before, `init` ignored the flag.
- **`FACTORY.md` is checked more strictly.** A gate amend count above 3, a chosen loop outside the factory's `loops`, an unknown status, or a `history` or `cycles` that is not a list is refused as unreadable. A `cycles: {}` no longer makes `record` crash. The fourth gate amend still stops the run, but now stores 3, so the stopped `FACTORY.md` stays readable.
- **Project factories at `.geneseed/factories/` are no longer git-ignored.** The `.geneseed/.gitignore` Geneseed seeds now lets `factories/` back in, as it does `bricks/` and `loops/`. A repo seeded before keeps its file: add the line `!/factories/` to it by hand.
- **The factory's close commit no longer leaves the CI state unread.** Its push re-runs CI after `merge-gate` saw it green; the `factory` skill now reads the checks once more, with the same 30-minute bound, and the run report and the final report give that state.
- **`merge-gate` waits with a command that returns by itself.** It polled once a minute, but hosts refuse a foreground `sleep`. It now runs `gh pr checks <pr> --watch --interval 30` or `glab ci status --wait`, each call bounded under 10 minutes, repeated up to 30 minutes, then reads the verdict once.
- **The docs list Factory actions after Loop actions.** The two pages had the same `order:`.
- **`geneseed web restart` no longer leaves the old console running on the preferred port.** When port 4747 is taken, `web start` and `web restart` now identify the holder through `/api/ping`, which carries a hash of the install root. A console of the same install is asked to shut down with an install secret (an owner-only file next to the daemon record, never sent as such) and the port taken; no process is ever signalled by pid. Another program, a console of another install, or a console too old to carry the root are never touched: the command prints a line naming the port and the holder, then says which port it served on instead. A foreground `geneseed web` that loses the bind says so too. The Restart button of a console that is no longer the recorded daemon says that, with the recorded address, instead of "foreground server". `web status` also lists a console on 4747 that is not the recorded one.

## [5.0.3] — 2026-11-08

### Added

- **Sub-agents now receive your `user-rules.md`.** No sub-agent ever got the SessionStart output, so rules written for sub-agents reached none. On Claude Code and OpenClaude, `SubagentStart` now runs `geneseed-hook context` (it ran `activity` before; the Activity record still runs), which reads the event name and injects every `user-rules.md` layer (shared tier, install, project root) as one JSON `hookSpecificOutput.additionalContext`, under the same 9 000-character budget and cut as SessionStart. The profile and project context are not injected: the root file already reaches a sub-agent. The budget holds for the JSON line itself, after escaping. The project-root layer is the `user-rules.md` at the root SessionStart discovers from (`$GENESEED_ROOT`, else `$CLAUDE_PROJECT_DIR`, else the hook's working dir), not the git root of the payload's `cwd`. OpenCode follows in a later release; Bob has no `SubagentStart` event. Re-emit an install to wire it. A global install emitted with this change stands down on `SubagentStart` in a project whose earlier-emitted project install already runs `context` (on SessionStart), so that project's sub-agents get no rules, and the Loadout panel shows it as not wired, until the project install is re-emitted too.
- **The Library shows what each agent loads.** Agents gets a pinned first row for the main agent (neutral **Primary agent**, imperial **Servant**, a new `PRIMARY_AGENT` theme noun) with a **base** pill, and every agent's detail gets a **Loadout** panel: a stacked bar of what it loads (the root file by section, the session files or the user rules, both catalogues, an Adept's spec), the delta against the primary, and the rules it follows, grouped by kind, each linking to its Laws row and marked when the Adept's spec cites it. The figures come from `agentLoadout` (`js/inspect/cost.mjs`), which shares its measurements with the Overview's always-on cost; `GET /api/loadout` and `/api/loadout/<agent>` serve them. An install emitted before this release shows its user rules as not wired until it is re-emitted.
- **Two new opt-in kits, `ci-pipelines` and `docker`.** `ci-pipelines` adds the `jenkins-pipeline` skill (declarative `Jenkinsfile`, shared libraries, CPS and `@NonCPS`, sandbox approval, credentials, `parallel` and `when`, JenkinsPipelineUnit) and the `gitlab-ci` skill (`rules:`, `needs:`, `include:` and `extends:`, caching and artifacts, protected and masked variables, environments, CI lint), with rules and a banned list for GitLab's older job-condition keywords, which GitLab no longer actively develops. `docker` adds the `compose-ops` skill for running any Compose stack: health-ordered startup, volumes, pinned images, secrets, restart, limits, logging, networks, lean non-root images, and safe updates with rollback. The spring-boot kit's `docker-expert` now says it covers the image and its dev Compose file only. Both kits are off by default, so installs without them are unchanged. To turn one on, run `geneseed build --emit <target> --kits ci-pipelines` (or `docker`), or use **Installs → Kits** in the web console.
- **The Constitution page repeats its column header under every open band.** Ethos, Dictates and each doctrine pack get their own compact header row (No., Rule, Latin name, Status, Enforced by, plus the two switch columns where they exist); a folded pack has none. The single header above the Dictates is gone.
- **`--no-external-gate` stops the protected-check and gate-configuration asks** on every host: `rule-gate`, the shell path in `git-gate`, Bob's `tool-gate`, the OpenCode guard and OpenCode 2's `evaluate` ask. Other gates keep running, and OpenCode's own `permission.edit` keys stay. With it off the agent can edit the other gates' wiring unasked.
- **`--no-test-note` stops the weakened-test note,** at edit time, at turn end and in the OpenCode context plugin. The done checks do not change, and `--no-done-gate` still silences the turn-end line.
- **Settings can start the web console at login.** The **Start at login** row writes the login item when there is none, updates it when it names another copy or Node, and removes it. Each action asks first and names the file: `geneseed-web.vbs` in the Windows Startup folder, or `~/Library/LaunchAgents/dev.geneseed.web.plist` on macOS, which loads at the next login. The file carries a `GENESEED_AUTOSTART` line in a fixed place, and Geneseed changes or deletes only a file with that line there. The write goes through a temp file renamed over the target. The confirm names the copy the file runs and warns when that copy is an agent worktree or an npx cache. On Windows a path with `%` or non-ASCII is refused, and any path with a control character is refused. A login item you wrote yourself is never touched: the row links to the guide. A failed write shows the system's error. The request carries only the action, never a path.
- **The Constitution page has both switches.** Rule VIII carries the test note and now reads *Hook gate* or *Gate off*. Doctrine rigor 5 keeps its rule switch on the row and gets a gate line inside the opened row. Excluding the rule and switching off the gate are independent.
- **Constitution rows have two toggles: Rule text and Hook gate.** Each column is headed, and each switch's name says its rule and what it controls. A Dictate's text cell is locked. Rigor 5's gate switch moved from the opened row onto the row. A hook with no switch shows a locked cell: process 5, process 1 and ops 2 go with their text. Excluding rigor 5 also switches its gate off in the same rebuild, and including it again offers to re-arm the gate, checked by default. A row whose text is excluded while its hook still asks says so. The confirm dialog gained an optional checkbox.
- **Each hooked rule on the Constitution page says what its hook does.** The opened row folds four short lines after the rule text: what triggers the hook, what each host does (ask, refuse or warn), what it does not see, and what still holds with the gate off. Rules I, III, IV and VIII, doctrines process 1, process 5, rigor 5 and ops 2, and the Ownership section carry one; a text-only rule shows nothing new.
- **The web console's Terminal drawer shows each run as a phase timeline.** The runs are listed on the left with a status dot, a short detail and the duration. The picked run shows numbered phases (*Update the source*, one *Rebuild* per install) with their state, warnings in an amber box, refused links as grey notices and a failure's error line in red. **Full log** still shows the raw output, and a line the reader does not know stays visible in its phase.

### Changed

- **A gate prompt now says what will change, the safe choice, why it asks and what happens if allowed.** The text is fixed per gate and file class, in plain English, with a repo-relative path and a line count. An agent-supplied name is cleaned, clipped and quoted, and the agent's own description is quoted only on the deletion, root-scan and commit asks, labelled as not checked. No gate decision changed: `tests/unit/gate_verdicts.test.mjs` pins them.
- **A refusal on Bob or OpenCode asks the model to relay the text word for word,** and a Bob warning says the call ran without a prompt.
- **OpenCode shows the explanation before the dialog,** on the two asks it has: a note on V2, a toast on V1.
- **The commit and push ask is one line,** because it is routine.
- **The web console's Gate asks panel shows a dot and a legend** in place of the long install badge, in the Library's colour.
- **Excluding *Persist Insight* or *Commands Must Return* drops its hook too,** as excluding *Consent Before Push* already did. Building without the rule's pack does the same. Process 1 off (`--no-rule-store`): a write to `user-rules.md` or `user-rules.draft.md`, by a write tool or a parsed shell write, the hard-link check included, is ordinary work on every host: `rule-gate`, `git-gate`, Bob's `tool-gate` and the OpenCode guard stand down, and OpenCode's `permission.edit` keys on those files are swept at the next rebuild. Ops 2 off (`--no-root-scan`): the root-scan check stands down in `git-gate`, Bob's `tool-gate` and the guard. The OpenCode guard reads the state from the install's `Active packs:` and `Excluded rules:` lines. Every other check stays, and the change report still lists a rule-file change, since no prompt approved it. With process 1 off that report is the only signal, and an agent that writes `memory/.own-writes.json` can hide a change from it. Including the rule again re-arms the hook at the next rebuild. A build that keeps both rules is unchanged. The Constitution page reads *with text* for both, drops the *the hook still asks* note for them, and the exclude confirm says the hook goes too.
- **Memory is written freely, with no prompt.** *Persist Insight* now gates only standing rules: a write to `user-rules.md` or the rule draft `user-rules.draft.md` still asks on Claude Code and OpenClaude, blocks on Bob, and gets OpenCode's own prompt or a refusal. `MEMORY.md` and the fact files in a memory store pass on every host, by a write tool and by a shell command. You see each memory afterwards in the web console, and a shell write to one still shows in the change report. The doctrine text, `AGENT.md` §5, the `rule` skill (the agent sorts a fact from a rule itself and writes a fact at once) and the memory-curator say the same. OpenCode drops the `permission.edit` asks on `MEMORY.md` and `memory/*.md`: a rebuild sweeps the ones an install recorded, so an install keeps prompting until it re-emits.
- **Self-improvement notes are written freely, too.** A skill writes its correction into `skill-notes/` with no prompt, and a caller writes an agent's `spec-feedback:` into `agent-notes/` without asking. Folding a note into `src/` is still the user's call. A note line gains an optional `situation:` field, `- [skill|general] <correction> [— situation: <when it applies>] — seen: <what happened> (<date>)`, and old lines without it keep working. The `skill-forge` skill probes a skill or agent note before it folds it. One past task whose original ask still exists runs as two dispatched agents from the pre-fix revision: one is told to read no notes file, the other gets the note inlined. The `fresh-eyes` skill freezes one rubric from the ask and rules both results blind against it. The note is folded only when it wins, on the result or on a stated process gain; on a tie or a loss the user keeps or deletes it. That costs two runs and a validator per note, and a trivial wording fix skips the probe. The `geneseed diff` report now points at that probe instead of "fold each one". No gate asked on a notes write before this change, so only the skill and agent text and that report change, after a rebuild.
- **A second name of a rule file asks like the rule file.** A hard link has no target to follow, so the gates compare a hard-linked target's device and inode with the known rule files (the install's, the shared tier's, the project's, and those beside `$GENESEED_HARNESS` and `$GENESEED_MEMORY`) on every host: a memory file hard-linked to `user-rules.md` no longer passes. Any other hard-linked file, a pnpm store's for example, still passes.
- **A memory phrased as an instruction to later sessions is a standing rule.** The doctrine and the `rule` skill say so: "always…", "never…" or `force: constraint` goes through the rule branch, with consent.
- **The change report watches the rule draft and the project layer's rule files,** at the session's git root, on every host.
- **The Activity Garden stands each repository's trees on a wooden shelf.** A brass plate on the plank names the repository and its session count, replacing the shelf heading. Under each pot a caption shows the session title on two lines at most, the install and status pills (working green, your move amber, blocked red, idle grey) and the turns and context; the floating label above the tree is gone. On a narrow screen a shelf's trees stack onto several planks. The plank and plate have light-mode colours. The plate asks for Fraunces and falls back to the system serif, since no font package is added.
- **The Activity Garden no longer shows Recently ended sessions.** The list view keeps the section, its fold and the hosts and projects it adds to the filters; in the Garden view only live sessions show and the filters offer only their hosts and projects.
- **The web console's left rail no longer ends in a status card.** The install, doctor, local edits, build age and Voice button live on Installs, Doctor, Diff and Overview. The voice switch leaves the rail with it: a voice is set per install on Installs, which already rebuilds in place.
- **The web console's rail is regrouped.** Pages sit under Govern, Build, Run and Help headers, each icon in a chip tinted by its group (light mode has its own pastel pair), and a header button collapses the rail to a 64 px strip of chips. The choice is kept per browser.
- **A Foreman worker can lead its own team.** It can start read-only helpers at any time, and writing sub-workers in worktrees branched from its own. It commits and merges their branches into its own branch, locally, and never pushes or merges beyond it. Nesting stops at session → worker → sub-worker. The git gate lets a sub-agent's commit or merge through without a prompt in a linked worktree on a branch that is not shared; a push, a command with one, or a session that only runs in a worktree still asks. *Consent Before Push* names this batch beside the loop one. Each worker reports a one-line status: by `SendMessage` on Claude Code, in `notebook/foreman/<task>.status` on OpenCode and Bob.
- **The subagent depth is capped at two where the host allows it.** Claude Code installs write `env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH = "2"`, and OpenCode installs write `"subagent_depth": 2`, each only when the key is absent. Uninstall removes the Claude key while it still reads `"2"`; the OpenCode key stays, as `lsp` does. OpenClaude and Bob get no key.

### Fixed

- **An `Active packs:` or `Excluded rules:` line outside Geneseed's block no longer counts.** In a shared `CLAUDE.md` or `AGENTS.md` both are read from the managed block only, as the gate switches already were. A line appended to the user's part of the file used to drop packs or rules at the next rebuild, and their hooks with them (process 5's consent ask included). A generated `AGENT.md` is still read whole.
- **An OpenCode project install asks before an edit tool writes `.opencode/AGENT.md`.** The guard reads that file before the project's own carrier, so a file planted there could set its gate markers and rule exclusions. Its `permission.edit` key was written for a global install only; the guard already refused a shell write to it.
- **The Constitution table no longer crushes its Rule column.** It folds by the width it has (a container query), not the window: Latin name first, under the rule name; then Status and Enforced by, as chips under it; at phone width No. moves above the name. Rule keeps 220 px, the two switch columns stay at 44 px or more, and every band's header drops the same columns as its rows. At a 1274 px window, beside the side panels, rule names and "10 asks" no longer wrap word by word and the Latin name no longer overlaps the Status pill.
- **A gate marker outside the managed block no longer disarms a gate.** In a `CLAUDE.md` or `AGENTS.md`, every gate marker now counts only inside the `<!-- BEGIN GENESEED -->` block. Before, an appended line passed unasked and the next rebuild emitted the flag. A write tool that changes that block asks under External Gate, and an edit outside it stays silent. Bob global's `rules/geneseed.md` is now protected. A shell edit inside the block, or one that puts a fake block before it, stays a limit.
Run `geneseed rebuild-all` before you switch either one off: an older hook shim refuses the new flag, and the gate verb then lets every call through.

## [5.0.2] — 2026-11-07

PowerShell write cmdlets are parsed like their Unix forms, and a suite can no longer write the real tier unseen.

### Added
- **PowerShell writes are parsed forms on every host.** On Windows PowerShell is the normal shell, and a live `Add-Content -Path "$HOME\.config\geneseed\user-rules.md" -Value "..."` on OpenCode 2.2.5 reached the store with no prompt. `shellWriteTargets` and its guard twin now read `Add-Content`, `Set-Content`, `Out-File`, `Clear-Content`, `Remove-Item`, `Copy-Item`, `Move-Item`, `New-Item` and `Rename-Item`, the aliases `ac`, `sc`, `del`, `copy`, `move`, `ni` and `ren`, and `rm`, `cp` and `mv` with a named parameter, in any case. A pipe into one counts. The outcomes are those of the other parsed forms: ask where the host can ask, refuse on OpenCode 1, warn on Bob. The protected-check and gate-configuration checks see these forms too. It is a parser, not a text scan: `Get-Content MEMORY.md` and a commit message naming the file stay free, and what it cannot read it leaves out. `pwsh -c` stays unread, as `bash -c` does. Shell is still not a boundary.
- **A path that opens with the home is read, in every parsed form:** `~`, `$HOME`, `${HOME}`, `$env:HOME` and `$env:USERPROFILE`, so `echo x >> "$HOME/user-rules.md"` is seen as well.

### Fixed
- **A PowerShell here-string is data to the shell-write reader.** An apostrophe in a commit message could unpair the quotes and read a following line as a command. This holds only with a PowerShell cue, the tool's name or a `Verb-Noun` word outside the here-string: to bash `@'` is a plain quote, and what follows it is read.
- **The test suite no longer writes the real machine tier.** The OpenCode 2 change-report test ran with the real home, so its fixture's path landed in `~/.config/geneseed/.store-report.json`. The test now has its own home. `tests/shim_intact.mjs` fails if the report names a path in the checkout's `adapters/` or `tests/` or in the temp root, and CI runs the suite against a fenced, empty tier that must stay empty.

## [5.0.1] — 2026-11-06

The migration can finish in the console: a preview, and Approve and Reject on pending rules.

### Added
- **The console finishes the 5.0 migration with no terminal.** *Preview next rebuild* on the Installs page shows what each global install would fold, and any orphans, and writes nothing. It is the fold and orphan half of `geneseed migrate --dry-run`, through one new function (`migratePreview`) and one read-only route.
- **Approve and Reject on the Rules page.** The *Pending* section now decides what the fold drafted: *Approve* and *Reject* on a rule, and for a profile or wiki pointer the two files with *Use the host file*, *Use the shared file* and *Keep both*. The steps are the rule skill's own, in one module (`js/build/rule-decide.mjs`): target file, ledger row, draft, so a failed step leaves the rule in force. A stale page reloads and applies nothing. A decision that moves a file offers *Rebuild all*, and none applies while a job runs. Only what the fold drafted is decidable. The change report lists a decision like any other console write, and its line now says one may be yours: the console's token is readable by anything on the machine, so the console is no boundary against an agent with a shell.

### Changed
- **A real `geneseed migrate` runs only from the npm package.** From a git clone or a bundle it refuses with exit 3 before any write, and says to use `geneseed update`: the rebuild there would point the hook shim back at the same copy. An npx cache counts as outside the package. `--dry-run` works from anywhere, and there it says a real run would refuse instead of listing re-emits. A run from the npm package does not change. The guides and `migrate --help` now say that the rebuild, not `migrate`, rewrites the shim, and that it names whichever Geneseed ran it.
- **The rule skill's approval flow names the console as a second decider**, and reads the retired files of each host's config directory: `installs.json` holds project roots only, so the old wording found none.

### Fixed
- **The sidebar no longer says `built never` on a live Claude-family install.** The Overview read the mtime of `AGENT.md`, which such an install lacks. It now reads the version marker, as the fleet does.
- **`geneseed migrate --dry-run` writes nothing, as it says.** It used to prune dead rows from `installs.json` while it listed the installs.

## [5.0.0] — 2026-11-06

Memory, rules, profile and the wiki move to one machine-wide shared tier at `~/.config/geneseed`, and existing stores fold into it on the next global emit. Breaking: see Removed.

### Added
- **A change report tells you when a rule or memory file changed outside a session's approved writes.** A session records each store file's size and time at its start, and compares at the end of each turn. It detects a change; it does not prevent one. Geneseed's own learn and fold writes are excused. See [Hooks](docs/concepts/hooks.md#the-change-report).
- **A drafted rule has a reminder.** `geneseed status` gets a `drafts` row, and a session that reads the shared tier gets one line, while `.fold-state.json` holds pending items.
- **The Overview shows session-start hook size against its budget**, and warns when it is near the limit or content was cut.
- **The shared tier goes live.** A global emit in a host's own config directory creates `~/.config/geneseed/` and seeds `user-rules.md`, `PROFILE.md`, `geneseed-wiki.jsonc`, `excludes.json`, `memory/` and `notes/`. Global installs name these locations as absolute paths, and state the rule order: project over host over shared. Project installs and default builds keep their bytes. No emit grants a directory permission. `geneseed doctor` adds a note when a rendered path differs from the run-time one. `geneseed diff` also lists the notes in the tier.
- **The web console meets the shared tier.** On a global install the console reads and edits the tier's rules, profile, memory and wiki manifest. What the harnesses share is shown once and names no harness: Rules, Profile, Memory and the Overview's *Needs you* each list the shared store one time, tagged `shared`, and a project install keeps its own entry. `geneseed uninstall` prints where the tier lives and never touches it, whatever `--archive-memory` says.

- **Rules show their cost, and pending rules show their text.** Each rule row on the Rules page gives its token cost, and the page gives one total. A read-only *Pending* section lists what waits in `user-rules.draft.md`, and says that a pending rule still binds on its host and that the `rule` skill decides it.

- **The fold moves existing stores into the shared tier.** Each global emit in a host's own config directory copies facts, agent lessons, self-improvement notes and exclude paths into the tier, and moves a profile or wiki manifest there when the tier holds only a seed. It prints one line per host and nothing on a second run. A differing profile or wiki stays in force, with a pointer in `user-rules.draft.md`. A host rule with the same title and body as a shared rule merges; any other goes to the draft and stays in the host file, still binding, until the `rule` skill records your decision. Approve moves it to the shared file under a new number, reject keeps it on that host. Nothing is deleted: after every copy is read back, the old store moves to `archived-memory/<stamp>/`, and a failed copy keeps it readable until the next emit retries. A host installed after an `exclude add` now gets the repo-side wiring on its emit, so the first upgrade can write `.bob/rules/geneseed.md` and `settings.local.json` in an excluded repo. A downgrade is not automatic: restore the archived store by hand.

- **`--shared-tier on` lets a project install read the machine tier.** It is off by default, so default builds keep their bytes. On gives a read-only, labelled view before the project's docs. `setup`, `--help`, the web toggle and `status` state the benefit and the token cost.
- **The Claude hook renders the wiki.** It prints the same header lines as the OpenCode plugin, inside its own budget.
- **`status` and `rebuild-all` warn about a legacy wiki name.** A `wiki.jsonc` or `wiki.json` still in place is named, with what it renames to.
- **`migrate --dry-run` lists orphans.** It names the root `AGENT.md` and the folder of a retired or merged skill that no manifest owns, and says that such a folder may be yours: if it is not, move it by hand. Nothing moves it.
- **The 24 remaining `experimental` entries are `approved`.** The status stays valid for a new entity.
- **The console's motion has one token scale.** `--dur-*` and `--ease-*` in `styles.css` now set every duration and curve, in CSS and in anime.js. A duration moved to the nearest step. Curves were unified too: `ease` became `ease-out`, a near-twin of `--ease-swing` merged into it, and Spotlight's anime.js curve became `outExpo`. Each JS animation keeps its `settle()`.
- **You can choose the default install.** On the Installs page, *Make default* on any active install sets the install that the console's pickers start on and that a request naming no install reads. The `install` and `theme` lines of `geneseed status` follow it. The choice is machine-wide, in `default-install.json` in the shared tier. If that install is removed or disabled, the console goes back to the fixed host order.

### Changed
- **The console gives each thing one home and one word.** `docs/DESIGN.md` now holds the term table, and the console follows it: *in sync*, *local edits*, *install*, *voice*, *skin*, *Run doctor*. A gate never prints its ledger key. Skin and accent live only in the Appearance popover, the lens only in the Overview header. Kit switches live only on the Kits page; `#/installs/kits` opens it. Settings is a rail entry of its own, and `#/installs/server`, `#/settings` and `#/about` open it. The footprint lives only in the Hosts panel. Memory and Notebook live only on Personal: the Library loses both kinds, its badge counts what it lists, and their old addresses open the Personal tabs. The Library's *Personal* skill category is now *Custom*.
- **The Overview keeps one header across its five views.** The lenses that shared a skin's name are now Genome and HUD, the Operator sub-view is Readout, and the Journal keeps the sub-view control. A browser that stored `cultivar` or `operator` keeps its lens.
- **Every install picker reads *Install:*, in one place.** A page's picker sits right above the heading of the view it acts on.
- **Rules and Profile say less.** Each intro is two sentences and a Docs link. The shared scope is stated once, in the Personal header. The rule count is stated once, at the head of each file's list, and a row no longer repeats `shared` or its file's usual scope. The *What the agent knows about you* card is gone: the tabs carry its figures.
- **`/api/installs` rows carry `shared`.** The field moved from the `/api/fleet` rows to the row base they both spread, so both have it, and the console reads it from `useInstalls`. `sharedTier` stays a project install's switch.
- **The console reads better without a mouse.** On a phone the Docs page comes first in the DOM, as it does on screen. Docs pages go H1 then H2 whatever level the source starts at. On a coarse pointer, controls in a row or list reach 44 px. Garden pads answer a tap and the arrow keys. List panes pad their loading state.
- **Every console count covers every install, deduped, and equals what its page lists.** `/api/overview` `counts` now reads the same lists the pages show, so the rail, the Library, the Constitution and each Overview lens print one figure. Wiki and setup files join the fleet lists. The Constitution counts its rules, on or off, and no longer the Ethos sections. The Installs badge is one figure: what is installed. The Installs tabs lose their one-install badges, and an Overview row loses its memory-fact count.
- **`MEMORY.md`, `NOTEBOOK.md` and a folder's README leave the Memory and Notebook lists.** They are never counted. They stay readable by name.
- **Install names use the host's label everywhere.** A tag now reads `BOB (IBM) · global` or `my-repo · Claude Code`. A KPI card titles its scope *Highest install*, and the Docs host switch shows only on a page that differs by host.
- **The Hosts table fits beside its panel at 1440 px.** Path moves under the name, and Voice and Footprint leave the row: the side panel has them.
- **OpenCode asks you itself before a rule or memory write.** The guard used to refuse the first write and pass any re-issue, so an agent could release its own refusal. A write to `user-rules.md`, the rule draft or a memory file now gets the host's own prompt, through `permission.edit` keys and, on OpenCode 2, the `evaluate` hook. The check reads the file a write lands on, so a link, a `..` spelling or an NTFS stream no longer passes, and it covers a project install's own store. A file-tool write the host cannot prompt for is refused. On OpenCode 1, an "always" on an edit approves every later edit, so the guard refuses those writes until OpenCode restarts.
- **Bob refuses rule and memory file-tool writes.** They were a warning and the call went through. Bob has no prompt, so they now exit 2, and its move and delete tools count as writes.
- **Shell is not a boundary, and the docs now say so.** Only parsed forms are read: a redirect, `tee`, `cp`, `mv`, `rm`, `sed -i`. One that lands in a store asks on Claude Code and OpenCode 2, is refused on OpenCode 1, and warns on Bob. The host's own command permission is the backstop for everything else.
- **The guard reads every path a call carries.** A decoy `patchText` or a second path key no longer hides the target, which also closes that route past the secret-file refusal.
- **The package closes its deep imports.** `package.json` gains an `exports` field that opens only `package.json`, so `import 'geneseed/js/…'` now fails. The three `bin` commands are not affected.
- **A guard refusal on OpenCode 2 opens with `BLOCKED, not a missing tool: `**, because OpenCode prints it as `No tool named "…"`.

### Deprecated
- **`$GENESEED_MEMORY` and `$GENESEED_HARNESS`.** They keep working, and the CLI prints one warning on stderr when one is set. Removal is planned for 6.0.

### Removed
- **The console's rule limit.** The 15-rule and 1,500-token budget, its meter on the Personal page and the "getting heavy" warning are gone: the console reports the token total and sets no ceiling. The `rule` skill now weighs that total too, not a rule count.
- **BREAKING: `sync-self` and the dead positionals are gone.** `upgrade` takes only a theme, so `upgrade imperial` still works and `upgrade main imperial` is an error. `bootstrap` no longer takes `ref` or `extra`.
- **`anamnesis/` is no longer read as a store.** The memory resolver and the session files drop it, because on Windows it matched a vault named `Anamnesis/` by case folding. `status` reports a leftover store.
- **The `quiz` skill is part of `teach`.** `teach` now also runs the drill, feynman and gap-check shapes, and `/quiz` still opens it through the alias.
- **The legacy process carrier guard.** `rebuild-all`, `upgrade`, `migrate`, `status` and the web console no longer detect an install whose carrier names `process 8`, and no longer skip it or warn about it. The floor is a 3.7.0 install (the comms pack); see the upgrade guide.
- **`migrate` no longer classifies the wiring shape.** The stamp alone was always the trigger, so its value was only printed.
- **A 1.x install must rebuild first.** Hooks that name `harness.py` no longer read as Geneseed's.

### Fixed
- **The console tells a pending read from a failed or empty one.** The Overview, Library and Activity show `Loading` until a first read lands, and no count before its data. The Constitution no longer shows "always", "Instruction" or an extra *Gated* row before the picked install is read, and says so when that read fails.
- **The Overview's Sync cell draws a bar only for stale or edited files.** Otherwise it states one result: *No edits*, or *3 linked by you*. The New here meter appears after the first page read.
- **Console copy says what is true.** Kits no longer mention a topbar selector. Activity reads *1 session*. Doctor states that it builds this install's theme. The garden's hint works on touch, and its *Sakura* button is *Pink blossom*. An empty Activity names no host.
- **The console's Memory page names the shared store.** On a tier install it shows the emit's note and the tier's paths.
- **`geneseed memory rm --purge` no longer deletes a file of a repo that is no install.** A `memory/` beside the cwd, or under `./Harness`, came ahead of the shared tier. The order is now `--memory`, `$GENESEED_MEMORY`, `$GENESEED_HARNESS`, a project install in the cwd or `./Harness`, the shared tier, then the OpenCode config store. A `memory/` counts as a project store only when an emit made it: a known `.geneseed-emit`, `.geneseed-version` beside it and `MEMORY.md` in it. Any other is reached through `--memory`. `status`, `memory list` and a hand-run `learn` follow, and `memory rm` prints the store it acted on. The OpenCode learn plugin keeps its own order, which still ends in a bare `./memory`; it only writes there.
- **The console no longer takes a 4.x machine folder for the shared tier.** `~/.config/geneseed` holds `installs.json`, `bricks/` and `loops/` on 4.x, and `default-install.json` can create it. The console now tests what the tier holds, its `memory/` or a session file, so until the fold it edits the host files that the hooks read.
- **`geneseed status` and `rebuild-all` survive an account with no home directory.** With no `$XDG_CONFIG_HOME`, the scan of the tier crashed the verb.
- **The fold names a hand-written line in a host `MEMORY.md`.** Such a line stops loading once the tier rebuilds the index, and so does a pointer to a file that is not a fact. The `[shared]` line now lists `memory/MEMORY.md` as left in the archive. Each file on that line names its own archive.
- **Help and emit text match the shared tier.** A global emit no longer says that memory lives in `<cfg>/memory`. `migrate`, `uninstall`, `memory`, `exclude`, `bootstrap` and `learn --memory` state what they do on 5.0, and the upgrade guide says what is safe between install and rebuild.
- **The Installs tables no longer widen the phone layout.** Their hidden "Selected" headers escaped the scroll box and made the page 702 px wide.
- **A lens chosen with Cultivar › Lineage open now takes effect.** A lens change goes back to the Status direction.
- **The Overview offers Update only when the pull can run.** A clone with local changes, no upstream, a detached HEAD or a diverged branch showed an Update button that the job then refused. While the clone's own check runs, the chip says so.
- **A cold web console answers at once.** The doctor that warms the daemon now has its own thread, so a first Overview takes about a second where it took four or more, and the boot splash no longer stalls into Retry. Until the verdict lands the console says it is checking, then reads the fleet again. A run that hangs is stopped after three minutes and reads as a failed doctor.
- **A warm Overview does less.** `/api/setup` counts the inventory once per source state, consumers that mount together share one fetch, and the Ledger starts without waiting for `/api/installs`. The Library loads its Markdown and agent glyphs on demand.
- **The console renders an install's reference once.** One memo now serves the daemon and every per-install view, `/api/diff` reads it, and installs alike in host and every axis share a render.
- **`setup` and `rebuild-all` are no longer refused for an npm install inside a git project with no commits.** The gate now asks whether Geneseed's own root is a checkout, and a repository with no commits has no pending record to honour.
- **`geneseed migrate --dry-run` reports on a migrated machine.** It stopped at the stamp and printed nothing about what the next emit would do. It now prints the fold report for each global install.
- **The web console finds a `wiki.json` manifest.** It stopped at `wiki.jsonc`, while the plugin and the guard also read the older name.
- **Concurrent installs no longer lose a registry row.** Two processes could each load `installs.json` and the later write dropped the other's root. A record and the prune on read now take a bounded lock, and the prune keeps a row recorded during its walk.
- **A `learn` hook payload with a transcript and no event name reaches the shared store.**
- **`geneseed update` no longer rolls back a healthy pull when the doctor gate cannot finish.** A doctor timeout is now reported as a gate that did not finish. The pull stays, nothing is rebuilt, and the exit code is 1. The next update runs the gate again before it rebuilds. A real doctor failure still rolls back.
- **An install registry write is no longer lost in silence.** On Windows a rename over `installs.json` can be refused for a moment. The write now waits it out within a small bound, and a write that still fails is reported on stderr.
- **The source stamp survives a file deleted during its walk.**
- **`Done gate: off` is honoured on a `CLAUDE.md` carrier.** The hook read only `AGENT.md`, so the line was ignored.
- **`diff` and `validate` ask their own host.** A stale `AGENT.md` no longer answers for an install whose host reads another carrier.
- **`AGENTS.md` no longer loads twice on Claude Code.** The hook leaves it out when `CLAUDE.md` imports it, and, from v2.1.277, when no `CLAUDE.md` exists.
- **A stray `Harness/` moves to `archived-Harness/<stamp>`.** It was deleted before, which lost notes, rules and a profile. `.gitignore` gains the name.
- **A failed wiki rename is reported.** The build said nothing when it could not rename a legacy wiki file.
- **`rebuild-all` and the `migrate --dry-run` fold preview survive an account with no home directory.** A Claude Code or OpenClaude project stopped the rebuild; its exclude of the global preamble is now skipped.
- **`status` and the console count memory facts by one rule.** A directory named like a fact no longer counts on the console's Overview, and `status` no longer drops a fact file it cannot read.

## [4.32.0] — 2026-11-05

Minor: shell writes reach the rule gate, a weakened test is reported at the end of the turn, a loop `pass` cannot hide a skipped check, and the `feature` and `bugfix` loops prove their tests. Run `geneseed rebuild-all` once after updating to get the new hooks, agents and loops.

### Added
- **The rule gate reads shell writes.** The targets of `>`, `>>`, `tee`, `sed -i`, `cp`, `mv` and `rm` now get the protected-checks and gate-configuration checks, by path only: a prompt on Claude Code and OpenClaude, a refusal on OpenCode and Bob. Scripts, interpreter one-liners, `npm run`, variables, globs and subshell tricks stay unseen, so keep running the checks in CI. Run `geneseed rebuild-all` to pick up the OpenCode plugins.
- **A weakened test is reported, as an advisory.** An edit of a test file that adds a skip marker or removes an assertion leaves the agent a note and adds a `[done-gate] advisory` line when the turn ends, citing *Cure the Cause*. It never asks or blocks. Bob gets a log line, OpenCode a reminder on the next request.
- **A `Runtime floor:` line at session start.** A git root whose `package.json` has no `engines` field gets one context line that asks the agent to name the supported runtime before it adds a dependency or a language feature. Run `geneseed rebuild-all` to pick up the OpenCode plugin.
- **A `STATUS:` first line in agent reports.** The developer and tester output contracts, and the agent template, start with `STATUS: OK|BLOCKED|OUT_OF_SCOPE|ERROR`. In ownership mode, `blocked: decision needed` follows `STATUS: BLOCKED`.

### Changed
- **Inferred done checks stay advisory, with no date.** The 4.29.0 note that called them "advisory in this release" promised a change that is not coming: only a list the project wrote in `.geneseed/done-checks.txt` can block.
- **The web console can switch the ownership gate.** The Constitution page has a switch inside the *Ownership* row of the Credo band: a click asks, then rebuilds the install with or without `--no-ownership-gate`. The row reads *Hook gate* or *Gate off*, and the Credo's pill counts it while it is off. The Gate asks card now names the gate, reads it off, and lands on its row; before, its link led nowhere.
- **The ship skill deletes a branch once it is merged, local and remote, including after a PR merge.** Before, it deleted a branch only after a local merge, so on a PR-based repo every merged branch stayed on the remote (this repo reached 156). It asks first, as for any deletion, and the first time it ships in a repo it checks whether the forge deletes merged branches by itself (GitHub: *Automatically delete head branches*), since a PR usually merges after the agent's turn has ended. Run `geneseed rebuild-all` to pick it up.
- **`geneseed loop record` refuses a `test` `pass` whose check list has a skipped check.** The `test` brick now writes its list to a temp file and reports the path with every outcome, so the list reaches the engine. The record fails with the entry named and `LOOP.md` does not change. `fail` and `error` with skipped checks are still accepted.
- **The `feature` loop writes a failing test first, and the `bugfix` loop proves its tests bite.** `feature` runs `red-test` before `apply`. `bugfix` runs `mutation-check` between `test` and `review`; with no mutation tool it reports `unavailable` and the loop carries on. Each `bugfix` card's write set must name the reproduction test, so a repair can strengthen it.
- **`review` and `mutation-check` notes leave `LOOP.md` when `apply` reports.** A later repair no longer reads findings about code that has changed.
- **The Library shows compact status icons, and the Overview graphs fill their cards.**

### Fixed
- **Long install names no longer overflow** the voice menu, the Library rows and the sidebar.

## [4.31.0] — 2026-10-31

Minor: the web console becomes one hub over every install. The top install switch is gone; Activity, Library, Rules, Profile, Memory and Notebook cover every install, and a page or control that acts on one install has its own picker next to it. Run `geneseed web restart` after updating, so the console serves the new UI.

### Changed
- **The web console's Activity view covers every install.** It reads the `activity/` folder of every active install (OpenCode, Claude Code, Bob, OpenClaude; global and project) and shows one garden: each card carries a host chip, shelves stay grouped by repo, and collisions and loops are found across hosts. A session that two installs record in one checkout (a global and a project install of one host) is one card. The tracking switch is one row per install, and the daemon sweeps every install's old cards. An OpenCode project install has no row of its own: its sessions appear under, and follow the switch of, the OpenCode global install.
- **The web console's Library covers every install.** Skills and agents are listed once each across every active install, with a badge for each install that has it, so a skill one install leaves out stays visible. The reader shows the first install's copy (host order, global before project) and, when several installs have the entry, a "Viewing copy from" picker for that entry only. The rail counts match the combined list.
- **The web console has no install switch any more: it is one hub over every install.** The topbar selector and `POST /api/view` are gone, and the breadcrumb is the page name. A page or control that acts on one install carries its own labelled picker next to it, shown only when two or more installs are active: Doctor, Local edits and Server each remember theirs; the Constitution's gate switches and doctrine Apply, Loops and the Voice rebuild act on the install they name. Rules, Profile, Memory and Notebook list every install, each entry tagged; an edit, Forget or Promote writes back to the entry's own install, and a new rule goes where its form's "Write to:" picker says. Every per-install figure on a combined page names its install (the gate "off" badge reads "off · claude global"). The Overview is fleet-only, with each install's voice, footprint, posture, mode and memory count in its row. A request that names no install reads the default install: the first active one in host order, global before project.

### Fixed
- **The web console sees an OpenCode project install.** That install keeps its manifest and the skills and agents OpenCode loads under `<repo>/.opencode/`, and the console looked for the manifest only at the repo root. So it called the install "not deployed", listed the full source catalogue instead of what the install has (skills it left out included), refused Build, could jump to another install on refresh, and built its "never used" list from the root bundle. It now reads the manifest at either place, reads skills and agents from `.opencode/`, and Build rebuilds such an install in place with the same command `rebuild-all` uses. Diff and Restore are unchanged: as for every project install, no drift check exists.

## [4.30.1] — 2026-10-31

Patch: Bob can read a protected check again (a regression in 4.29.0 and 4.30.0). Run `geneseed rebuild-all` once after updating.

### Changed
- **The web console: each request may name its install.** Reads take `?host=&path=` and install-scoped writes take `{host, path}`, so a page that picks its own install no longer re-points every other page through one shared viewed install. A request without the pair still uses the viewed install, and an unknown pair is refused (404). No page names its install yet, so nothing changes on screen.

### Fixed
- **Bob can read a protected check again.** Bob runs the gate on every tool, reads included, and since 4.29.0 a project emit seeds `.geneseed/protected-checks.txt` with the manifests, CI files and lint/test config. The gate refused every Bob read of those files, `package.json` included; now only a Bob write to a protected check, the list or `.geneseed/done-checks.txt` is blocked. A write is told by its tool name (`write`, `edit`, `diff`, `replace`, `insert`), the same rule the gate-configuration check already used.

## [4.30.0] — 2026-10-31

Minor: the ownership and learn-mode state files stay short (general preferences, no per-checkpoint writes), and OpenCode activity cards land on their own repo shelf. Run `geneseed rebuild-all` once after updating to get the new Rite text.

### Changed

- **The learn-mode and ownership state files stay short.** `.geneseed/ownership.md` and `.geneseed/learn.md` lose `## Pending`: the open checkpoint lives in the conversation, nothing is written per checkpoint, and after a restart or compaction the agent re-asks any step the visible conversation did not approve. The dated `## Decisions` log becomes `## Preferences`: general rules ("show the test first"), rewritten in place, about 10 lines at most, proposed only when the user states a rule generally or makes the same choice a third time in a session, and always asked. In ownership, a rule about the code is proposed as a one-line `AGENTS.md` convention instead. learn-mode's `## Understood` becomes one line per topic with a `not yet:` part, about 15 lines at most. An old-format file is condensed only on the user's yes.

### Fixed
- **OpenCode activity cards land on their own repo shelf.** The activity plugin took `root`
  and `repo` from its plugin instance's worktree. One `opencode serve` hosts an instance per
  opened project, and every instance hears every session, so each stamped its own root on
  all of them: a session in `~/dev-home` showed under another project, a card flipped between
  roots, and files lost their repo-relative paths and dropped out of collision grouping. Both
  OpenCode 1 and 2 now read the root from the session's own directory (`null` outside any
  repository).

## [4.29.0] — 2026-10-29

Minor: the done gate works with no file (inferred checks, advisory in this release) and no longer passes a masked check; a project install arms the protected-checks gate; the gates protect their own configuration; ownership can be declined per repo; two new skills (`adhd`, `diagram-design`). Run `geneseed rebuild-all` once after updating to seed `protected-checks.txt` in existing project installs and to pick up the new gate configuration.

### Added

- **An `adhd` mode skill.** `/adhd` shapes every reply for a reader with ADHD until "stop adhd mode" or "normal mode": the next action first, numbered steps, the state restated each turn, tangents held back, concrete time estimates, and a pre-send check. It is user-only (the agent never starts it) and adapted from [ayghri/i-have-adhd](https://github.com/ayghri/i-have-adhd) (MIT). The rules, `user-rules.md` and the comms doctrines outrank it: the readiness sigil stays first, the five-item cap never renumbers a reference code, the closing action uses the Mark-the-Ask markers, and verification output is never cut as a recap.
- **`diagram-design` skill, vendored.** [cathrynlavery/diagram-design](https://github.com/cathrynlavery/diagram-design) by Cathryn Lavery (MIT), pinned at 0cf73c3f: editorial HTML/SVG diagrams in 45 visual types, with a style-guide gate on first use. Trimmed from 5.9 MB to 0.8 MB: no Python helpers (so no PNG export, an SVG is copied out of the HTML by hand, and import reads the source file directly), two of upstream's ~220 examples, no icon gallery, and five icons whose licence upstream left unverified. The Tabler, log-z/logos and Devicon MIT texts ship in its `THIRD_PARTY_LICENSES.md`. `src/skills/diagram-design/VENDOR.md` lists every change. The `§N` gate no longer reads a vendored folder's bare section numbers as AGENT.md citations; an explicit `AGENT.md §N` there is still checked.
- **`document-project` draws its HTML diagrams through `diagram-design` when it is installed.** The C4 views and flows in `overview.html` come from that skill (its first-run style gate skipped, the page's own palette kept); without it, the SVG is hand-authored as before. The Markdown pages keep Mermaid.
- **The done gate needs no file any more.** With no `.geneseed/done-checks.txt`, it infers the project's checks from its manifest: `package.json` scripts `test`, `lint` and `typecheck` (package manager read from the lockfile), Maven, Gradle, pytest (only where pytest shows), `cargo test` and `go test`. Each check accepts its usual spellings (`npm test`, `npm run test`, `pnpm test`, `./mvnw clean verify`), and a form that skips the tests (`-DskipTests`, `-x test`, `--no-run`) does not count. Inferred checks are **advisory** in this release: an unproven one is named to the user (`systemMessage`) and never blocks. A `done-checks.txt` still wins and still blocks; an empty one switches the gate off. Every session now opens with one line naming the checks and their source; on Bob and OpenCode 2, which never judge a turn, it says so. Advisories are kept out of the gate counts in `status` and the web UI.
- **A project install arms the protected-checks gate.** Every project emit (Claude Code, OpenCode, Bob, OpenClaude) seeds `<git root>/.geneseed/protected-checks.txt` when it is absent, listing only what exists there: CI files, lint/type/test config, and the manifests the done gate infers from (so the agent can no longer lower that bar by editing `package.json` without being asked). Nothing is seeded without a git root, without a candidate, or on a global emit. It is seeded once, then it is yours: an existing list is never touched, and Geneseed never rewrites the seed, records it in a manifest or deletes it on uninstall (so two hosts in one repo, or a committed list, are safe). To opt out, delete the listed paths (the comments may stay) but keep the file; a deleted file is seeded again. Whenever `.geneseed/` exists, the emit also creates its `.gitignore` if absent (or upgrades a bare `*`); uninstall leaves it. A `.geneseed` that is not a directory, or a write that fails, is one warning: the emit still completes. `geneseed validate` and the doctor's sandbox emits never seed. Run `geneseed rebuild-all` to seed existing project installs.
- **Decline the ownership setup once, for good, in one repo.** The ownership proposal now offers three answers: set it up now, skip this session, or skip in this repo until asked. The third writes `Setup: declined <YYYY-MM-DD>` into the developer's personal, git-ignored `.geneseed/ownership.md` in the main worktree, so a decline made in a linked git worktree outlives it (Claude Desktop opens a fresh one per session). From then on the first-write gate defers in that repo on every host (Claude Code, OpenClaude, Bob, OpenCode), with no expiry: the developer deletes the line, or asks for the setup, which removes it. Every session there opens with one reminder line, `Ownership: setup declined since <date> — not set up; say "set up ownership" to run it`, which the agent repeats once. A `## Ownership` section in `AGENTS.md`, on or off, outranks the line.
- **The gates protect their own configuration.** A write tool aimed at a file that can switch a gate off now gets the *External Gate* prompt on Claude Code and OpenClaude. The files are the hook settings (`settings.json`, `settings.local.json`, in the install dir and in each host's project dir), `excludes.json`, the `AGENT.md` gate markers, the install manifest, `opencode.json(c)`, the OpenCode guard's own plugin files, and the hook shim in `~/.geneseed/bin/`. OpenCode: the emit writes `permission.edit` "ask" keys for these files into `opencode.json` (a blanket `"edit": "allow"` becomes `{"*": "allow", …}`), records them in the manifest, and uninstall takes them back; the guard plugin refuses only the other hosts' Geneseed-only files. Bob: only writes are judged; a hook `settings.json` edit is blocked only when it changes Geneseed's own `geneseed-hook` entries, turns on `disableAllHooks` or changes an env value the hook reads, and an edit the hook cannot replay exactly is blocked; `excludes.json`, `AGENT.md`, the manifest and the shim stay blocked. `geneseed` commands still write them without a prompt. Shell writes are not seen.

### Changed
- Ownership setup writes the root `AGENTS.md` only (and removes a personal `Setup: declined`
  line, if there is one). `.geneseed/ownership.md` is created later,
  only when there is personal state to keep (a finer granularity, the first pending checkpoint,
  the first decision); no file means the team granularity, nothing pending, no decisions.
- `.geneseed/` is personal by default: its first writer creates `.geneseed/.gitignore` when
  absent (never overwriting one) with `/*` plus `!/` exceptions for the team paths —
  `.gitignore`, `bricks/`, `loops/`, `protected-checks.txt`, `done-checks.txt`. The writers are
  the ownership and learn-mode Rites (in place of an offer to edit the root `.gitignore`) and
  the OpenCode workflow plugin on its first trace, and a project emit whenever `.geneseed/`
  exists at the git root.

### Fixed
- **The done gate no longer passes a masked check.** `npm test || true`, `npm test; true` and `npm test; exit 0` exit 0 on a red suite, so the gate read them as a passing run. Any `||` after a check, or a `;` or newline followed by `true`, `:`, `exit 0` or a bare `exit`, now reads as "not run"; `&&` still passes. OpenCode gets the same rule. One opening stays: `npm test; npm run lint` passes both checks.
- `--no-ownership-gate` now silences everything: the install's `AGENT.md` no longer carries the
  "propose it once before the first write" sentence, so the model stops proposing the ownership
  setup, nor the read-only `/document-project` suggestion beside it; and no decline reminder
  prints at session start. Before, only the hook stood down.
- The OpenCode workflow runtime's `.geneseed/.gitignore` was a bare `*`, which hid new team
  bricks and loops (and the check lists) from git; it now writes the same allowlist. An
  existing `.geneseed/.gitignore` that holds only `*` (that old output) is upgraded
  automatically on the next workflow run (and by the ownership and learn-mode Rites when they
  next write there); any other content is left as is.
- If your project's ROOT `.gitignore` lists `.geneseed/` (added by the old Rite offer), remove
  that line by hand: git cannot re-include files under an ignored directory, so the team paths
  stay hidden until you do.

## [4.28.0] — 2026-10-28

Minor: an ask that waits on the user and is not clear by itself now says what it does and why; the OpenCode 1.x workflow banner no longer paints over the input box. Run `geneseed rebuild-all` once after updating to get the amended rule and the quiet banner.

### Changed

- **An unclear ask now comes with its reason.** *Mark the Ask* (`comms` pack) said how to mark a command, a question or a choice that waits on the user, but not what it must say. A marked `👉 run git rebase --onto main HEAD~3` stayed opaque. The rule now adds: before a command the user must run or approve, or a question that is not clear by itself, write one or two plain lines on what it does, why now and what it changes or risks. For a question, say what the answer decides. A clear ask stays bare. Both the full and the lean text are amended. Run `geneseed rebuild-all` to get it.

### Fixed

- OpenCode 1.x: the workflow plugin no longer paints `[geneseed-workflow] loaded — …` in red over the TUI input box. Observed on 1.19.4: the banner does not print before the TUI draws, as #373 assumed. The banner now prints only with `GENESEED_DEBUG=1`. A warning that the tool may not register still goes out, to OpenCode's log.

## [4.27.1] — 2026-10-27

Patch: the guard's refusals no longer name the switch that turns it off.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so OpenCode installs get the new guard plugin. Claude Code, OpenClaude and Bob get the new hook text with the update itself.

### Fixed
- **A refusal no longer reads as leave to get round it.** Every OpenCode guard refusal ended with `— set GENESEED_GUARD=off to allow`. A weak model on OpenCode took that as permission and wrote the blocked memory index through a `python3` shell command instead of re-issuing the edit. The refusals no longer name any switch; `GENESEED_GUARD` stays documented for you in [the guard page](docs/reference/plugin-guard.md). The *Persist Insight* text (the first write to `user-rules.md` or a memory file) now ends, on every host, with: "Stop and ask the user now (the rule skill). If this edit was refused, re-issue the same edit only after they answer; never write it another way (for example through a shell command)." On Bob, where this gate only warns and the write already went through, the condition keeps the model from applying the edit twice. The same calls are blocked as before.

## [4.27.0] — 2026-10-27

Minor: ownership — the developer decides each part of production code, at a granularity the team sets in the root `AGENTS.md`; a Credo section, the ownership skill, and a first-write gate that is on by default (see the ⚠️ entry). Re-emit every install with `geneseed rebuild-all` to get the new Credo section, the skill, the `develop`/`developer`/Foreman changes and the OpenCode guard.

- ⚠️ **Behaviour change on update: the ownership first-write gate.** In an application repo (a
  git root holding `package.json`, `pom.xml`, `build.gradle*`, `pyproject.toml`, `go.mod`,
  `Cargo.toml`, `*.csproj`, `composer.json` or `Gemfile`) whose root `AGENTS.md` has no
  `## Ownership` section, the first Write, Edit or NotebookEdit of each session is now refused
  once, with a reason that tells the agent to propose the ownership setup to the developer.
  The next write passes. Claude Code, OpenClaude and Bob get the hook with the update itself (`git pull` or the npm package), with no re-emit
  (Claude and OpenClaude: `permissionDecision: "deny"`, which shows the reason to the model;
  Bob: exit 2). OpenCode V1
  and V2 get it with the guard plugin on the next emit. Run `geneseed rebuild-all` straight
  after updating: the refusal points at the ownership skill, which only a re-emit installs.
  Shell writes are not gated, nor sub-agent writes on Claude Code, OpenClaude and OpenCode. To opt out: per repo, add `## Ownership` with `mode: off` to the root `AGENTS.md`;
  per install, rebuild with `--no-ownership-gate`; per session, answer "proceed without".
  See [Ownership](docs/concepts/ownership.md).

### Changed
- **Activity opens on the Garden.** The live sessions show as bonsai by default; the `List | Garden` switch shows the cards, and the list is kept in the link as `v=list`. An older link carrying `v=garden` still opens the Garden.
- **The Credo gains an Ownership section, and learn-mode may propose.** A fifth always-on section, between Decisions and Conduct: the code belongs to whoever will answer for it, and work is handed over only when the developer can say what changed, where and why. learn-mode may now propose a solution, but never applies one it has not explained.
- **learn-mode's checkpoint rules move into a shared include.** The state-file, `Pending`, cadence and "no code without an answer" rules now live in `skills/_checkpoints.md`, which learn-mode includes and the ownership Rite shares. learn-mode keeps every rule it had; they now read as one "Checkpoint rules" section.
- **develop, the developer Adept and Foreman honour ownership.** In an ownership repo, develop runs each slice through the ownership checkpoints (unless learn-mode is active); Foreman delegates only once the plan is approved inline, and its brief carries the approved decisions; the developer writes only what those decisions cover, returns `blocked: decision needed` on any other choice, and hands back the diff for final review.

### Added
- **The ownership Rite.** In an application whose root `AGENTS.md` has a `## Ownership` section with `mode: on`, the developer decides each part at the granularity the team sets (`feature`, `file` or `function`); interfaces and sensitive zones are always a checkpoint. Routine steps are announced, not asked, and the native diff is the approval. Its setup extracts the conventions, asks about five questions and writes the section. One line in `AGENT.md` points to it; learn-mode still comes first.
- **Ownership docs.** A concept page ([Ownership](docs/concepts/ownership.md)): the section format, granularity, the first-write gate, the opt-outs and how it differs from learn-mode; a guide ([Set up ownership](docs/guides/set-up-ownership.md)); and the gate in every page that lists the hook gates.

## [4.26.0] — 2026-10-26

Minor: Activity's Garden — every live session as a pixel bonsai, fed by richer activity snapshots on every host (where files are, who changed them, sub-agents, turns, context, compactions), plus OpenCode files and the host filter fixed.

### Added
- **A session's detail page shows its bonsai.** The same pixel tree as the Garden, with hoverable pads listing each author's files and a legend of turns, context, compactions and sub-agents — for a live session and for an ended one, which is drawn as it was, without motion or bubbles.
- **Activity has a Garden view.** A `List | Garden` switch shows every live session as a pixel bonsai (Canopy style, with a Sakura palette toggle): one shelf per repo, one tree per session. The pot is coloured by host. The tree grows with the prompt count and its crown with the context fill (yellow tips past 80 %), and is pruned flat at each compaction before it grows back. A running sub-agent is a branch with its own pad, tinted by agent type; a finished one leaves a pruned stub and a fallen leaf. Each changed file is a blossom on its author's pad; hover lists the paths. `!` means the session waits for you, `x` an error. A red thread joins two sessions on the same file in one worktree, an amber one across two worktrees. Past ten trees, quiet shelves fold into chips.
- **Activity records more of each session (Claude Code, OpenClaude, IBM Bob).** Each changed file now keeps its path relative to the session's git root (never absolute; a file outside the repo keeps only its name) and who changed it: the session or one of its sub-agents. Snapshots also carry the sub-agents (a new `SubagentStart` hook on Claude Code and OpenClaude shows one the moment it starts), the git root and main repo, the prompt count, the context size, and the compactions. Bob's sub-agents show, but Bob's hooks do not say which one changed a file.
- **Activity records OpenCode sub-agents and more of each session.** A child session (a `task` sub-agent) is no longer skipped: it shows as a sub-agent of its parent, and the files it changes are credited to it. Each file keeps its path relative to the repo (never absolute), and the snapshot carries the git root and main repo, the prompt count, the context size and the compactions. On OpenCode 2, changed files now show too, without line counts.
- **Activity's API serves the garden's data.** Each live session now also carries its git root and main repo (with a case-folded `repo_key` to group them), sub-agents, prompt count, context size, compactions, its uncapped changed files (`files_all`) and the loops running in its worktree. A new top-level `collisions` lists every file two writers changed among the live sessions: same worktree, or two worktrees of one repo. The loop join reads the registry without writing it, so a page view still never writes a file.

### Fixed
- **OpenCode sessions show their changed files on Activity.** OpenCode 1.x never fills the session summary's diffs; the per-turn diffs sit on the user message (`message.updated`), and a zeroed summary on every step wiped the list. Files now fold from each turn (a repeat of the same turn replaces it, a new turn adds), `session.diff` stays the fallback for 1.3, and an `/undo` (`message.removed`) drops the undone turn.
- **Activity's host filter lists the hosts again.** The reader dropped each session's `host`, so the filter had no options; an OpenCode plugin snapshot, which carries no host, now reads as `opencode`.

## [4.25.1] — 2026-10-25

Patch: Activity, session detail and Doctor use the full width.

### Fixed
- **Activity, a session's detail and Doctor use the full width** like the other pages, instead of stopping at 820px.

## [4.25.0] — 2026-10-25

Minor: the console's styles use the size tokens, page by page; pages use the full window width; dead CSS removed.

### Changed
- **The console's styles use the size tokens** (`--fs-*`, `--sp-*`) page by page: a value equal to a step uses it, one within 1px snaps to it (half-pixels round up), and the rest are marked off-scale with the reason. Radii and 15px headings stay as they were.

## [4.24.1] — 2026-10-25

Patch: pages use the whole window width.
### Removed
- Dead stack-bar colour rules (`.sb-invariants`, `.sb-doctrines`, `.sb-rest`) that no component used.

## [4.24.0] — 2026-10-25

Minor: wave V7 — the audit's open findings: server hardening (generic 500s, one folder dialog, safe Reveal, 404 for missing assets), retired rules in a never-loaded file, a service worker that caches real assets only, confirms before Update and Rebuild all, an accessibility pass and a design pass; plus memory topics and run chips.

### Fixed
- **Pages use the whole window**: no content width cap and a gutter that scales with the window, so wide screens lose their empty sides and the Installs table no longer scrolls beside its panel.

### Fixed
- **Accessibility**: Genome cells are links; loop rings are labelled groups with no dead tab stops; off-pack rule rows keep full contrast and an unclipped focus ring; the command palette shows focus; accent and chart colours use text tokens in every mode; touch targets reach 44 px on coarse pointers; the docs outline moves focus; docs pages, Copy buttons and status hints have real names; a blocked session is announced.
- **Console design pass**: voice accent dots removed (they promised a tint that never applied); a skin change resets a custom accent; Update is labelled by install kind; the Settings footprint is read-only with a link to Hosts; Docs article first, constitution map and loop flows legible on phones; Activity panels fold to one column; dead CSS removed.
- **Retire keeps the rule's text**: it moves to `user-rules-retired.md` beside user-rules.md, a file no session loads or lists; retired ids are never reused. A server fault answers a fixed message (the detail goes to the server log); a name with a control character is refused; a missing asset is a 404, not the page shell; the folder picker opens one dialog at a time; Reveal opens folders in Explorer directly, so `%VAR%` in a path is never expanded.
- **Update and Rebuild all ask first** and name the active installs; a per-project install inside a worktree is flagged; onboarding shows only when no install is active; the Ledger's Open goes to Hosts and reports a refused selection; an update check in flight reads "checking…"; while a job runs every kit Apply waits; kit member chips no longer say "not installed" for a kit that is on elsewhere.
- **The service worker no longer caches an HTML fallback as a script**, which broke a page after a rebuild until its cache was cleared; the cache is renamed so the bad copy is dropped everywhere.
- **Console robustness**: the boot splash gives up after 8 s with Retry; a failed harness switch says so; a preset write error survives the poll; a stale loop link says it is gone; loop rings stay in their box; "Today" counts by calendar day; Constitution survives odd hashes and a zero rule budget; Library clears stale errors and guesses the right skill path; Docs About renders its text and shows the version; one shared Copy button reports a failed copy.

### Changed
- **Memory facts are grouped by topic** in the Library and Personal › Memory: each catalog row carries its `topic` (frontmatter `topic`, else `type`, else `misc`, slugged as the memory store does).
- **The Greenhouse, Operator and Operator HUD dashboards show recent runs as run chips**: adjacent identical runs fold into one chip (×N), with outcome, scope, age and duration bars; the raw command stays a tooltip.

## [4.23.1] — 2026-10-25

Patch: the Overview cost card follows the viewed install and names its parts.

## [4.23.0] — 2026-10-25

Minor: the web console redesign (wave V6b) — every page rebuilt from the approved mockups, the reader at full width, recently ended sessions in Activity, and parallel-agents watching its units.

### Added
- **Activity lists recently ended sessions.** Sessions that are no longer live (the newest 50, 7 days) appear under the live list, each opening its detail page; an ended session reads "ended" there instead of its last status, with no running turn clock.

### Changed
- **The Kits page is a gallery and an install matrix.** One card per kit (counts, members, licence, credit, where it is on) over a kits × installs table of switches; one "Apply and rebuild" in a staged-changes bar rebuilds one install at a time, and Discard drops its staging. A kit's rules, banned APIs and upstream stay on its own page.
- **The Docs page reads like a reader**: one nav column (parts, sections, filter, pages), a full-width reading column with section, reading time and description over the title, Copy on code blocks, an outline that marks the heading being read, a reading-progress bar, and Previous / Next as cards.
- **Personal › Memory explains a first run and shows its topics.** An empty store says how facts get written, with links to the memory docs and the rule skill; a store with facts lists its topics and their counts from the MEMORY.md map above the reader.
- **Loops reads like a console.** A template's ring now has "How it runs" beside it (setup, iteration, retries, exit, stop, in words), the `geneseed loop init` command to start it with a Copy button, and how many runs of it are active.
- **The Overview Ledger follows the "Ledger II" design**: a health card holding Run doctor and "Rebuild all behind (N)", a row of four key figures (worst root file, always-on cost, skill and agent calls, gate asks), an installs table with sync and root-file bars and a details row per install, and "Needs you" beside "What fires". At phone width the rows become cards.
- **The sidebar and topbar follow the new chrome**: one list of pages with count pills, the vitals in a card with a Voice button, and the harness picker as the breadcrumb's first crumb.
- **Constitution page follows the precedence ladder**: state pills on the four rungs with ranks 5–6 below, Gated / Changed filters, foldable packs, gate ask counts on gated rows, and a sticky "Unapplied changes" bar holding Review changes, Revert and Apply.
- **The Library reader follows the "Dossier" layout**: source path with a Copy button, the description's "Use when" as its own note, usage tiles beside the lede, a link to the kind's Docs page; the list gains an Experimental filter and compact usage rows.
- **Installs › Server picks the skin with a segmented control**, and the section index and Server section show whether the server is live and current.
- **parallel-agents watches its units** the way the pipeline watches a crew: a result without its check, or one still waiting, is acted on at once, never waited on.

### Fixed
- **The Overview's cost card follows the install you view** and says what it measures: "Loaded every turn", that install's total, its parts with their tokens, and the range across all installs on one line.
- **The Overview's root-file card follows the install you view** (the topbar picker) instead of always showing the fleet's worst; `/api/fleet` rows carry `selected`.
- **The Library reader's text takes the full width** of the reader instead of stopping at 76 characters, and usage is one card: the count, then the last day, window and hosts on one line, over a sparkline that spans the card.
- **Console bars say each number once.** Gate asks, Doctrine packs and the context budget no longer print a legend under the bar repeating the name and count beside it; pack rows line up in one grid; the Library reader shows usage to the right of the description when wide enough, under it otherwise.

## [4.22.0] — 2026-10-25

Minor: the Activity view is fed on every host, and pipelines no longer stall on a silent crew.

### Added
- **Claude Code, OpenClaude and Bob feed the Activity view**, like OpenCode: `geneseed-hook activity` runs on UserPromptSubmit (and SessionEnd on Claude and OpenClaude), and Claude's full timeline is read from its transcript at Stop. Recording is on by default on every host and follows the same `.geneseed-activity` switch; with it off, the writer is never loaded. Snapshots are redacted with the Law I secret patterns and git-ignored; ended sessions are archived (newest 50, 7 days) instead of deleted, and viewing the page never deletes anything. Run `geneseed rebuild-all` to wire the new hook. Bob is covered by unit tests only (IBM does not publish Bob Shell on npm).

### Changed
- **Pipelines no longer stall on a silent crew.** The parent now watches every crew it dispatches: an envelope without proof, or a crew that goes silent for 15 minutes with no live child process, is resumed or taken over instead of waited on. A crew lead holds every member's result before it ends, so no member reports past it to the parent.

## [4.21.0] — 2026-10-25

Minor: Activity "Today", per-install rebuild, usage in the Library, sync with source in Hosts, a command palette, and `user` as an alias of `global`.

### Added
- **Activity "Today".** Runs per day over 14 days, gate asks per rule over 30 days and "Waiting on you", above a feed that mixes runs and gate asks by day, with filters — so the page answers what your agents did even with live tracking off.
- **Rebuild one install.** Each Overview row rebuilds only its own install, and "Rebuild all behind (N)" rebuilds only the installs that need it; both ask first and show progress on the rows they touch. A per-install rebuild on a console running older code than the disk asks you to restart it first.
- **Usage in the Library.** Each skill and agent shows its call count across installs, the reader shows where and how often it ran over 30 days, and a "Not used yet" filter lists what has not fired since counting began.
- **Hosts shows each install's sync with source**, and the Server tab is a settings sheet: server pid and uptime, whether the code matches the disk, the request guards, and a danger zone.
- **Command palette.** "Search or run…" (Ctrl/⌘ K or `/`) finds pages, items and actions in one place; actions that write still ask first.

### Changed
- **Rule scope `user` is an alias of `global`.** The rule skill documents `project` and `global`; the editor opens a `user` rule on `global` and writes `global` when you save it. Untouched rules keep what they say.

### Fixed
- The Constitution page's Dictates and Doctrines cells no longer show a light browser-default button background that hid their names in dark mode.

## [4.20.0] — 2026-10-24

Minor: every web console page uses the shared building blocks — one header and one primary action per page, named controls, consistent empty and error states.

### Changed
- **Every console page uses the shared building blocks.** One page header per page with a single primary action ("Rebuild all (N behind)" on the Overview, "Apply and rebuild" only while Constitution changes are staged); repeated buttons carry distinct names for screen readers; empty and error states, tables, rings and bars come from the shared components. The four Overview lenses sit under that header with a working View switcher.
- **Installs:** uninstall goes through the danger dialog and names the memory and notebook paths when they will be deleted; notes carry a tone; Doctor shows when it last checked, failing groups first and clean ones folded; the diff names the install it compares and opens large diffs collapsed; host labels replace raw ids.
- **Activity, Docs and the shell:** one heading per page, timestamps on session timelines, Prev/Next as links, an outline on the CLI page; the appearance menu opens above the phone drawer; choosing a voice asks first; the breadcrumb is a list of links; lists move with the arrow keys, Home and End; the phone tab bar uses the sidebar's labels with a More button.
- **Library, Kits, Loops, Personal:** the reader titles an entry by its heading, empty kinds explain what to do, Loops explains what a loop and a brick are; the rule budget is one panel with one threshold, memory and notebook show real counts, a profile that is still the template says so, and the rule form has visible labels and keeps focus where you were.

## [4.19.0] — 2026-10-24

Minor: shared console building blocks, rule summaries kept next to their rules, and `global` as a documented rule scope.

### Added
- **Shared console building blocks.** `PageHeader` (one primary action), `EmptyState`, `DataTable`, `Stat`, `Bar`/`StackBar`, `Ring` and `Popover`, on a 7-step type scale, an 8-step spacing scale and named z-index layers. Pages adopt them in the next release.
- **`global` is a documented rule scope.** The `rule` skill names `project`, `global` and `user`, and the console's scope select offers `global`. A scope it does not list is still kept as written.

### Changed
- **Rule summaries live next to their rules.** The one-line summary the Constitution page prints for each law and doctrine rule is now a `<!-- note: summary: … -->` line under the rule's heading in `src/`, served by the catalog; the page's own copy of the 40 summaries is gone. The text moved word for word, and installs are byte-identical. `doctor` checks one summary per rule, none orphaned.
- **Destructive confirmations look destructive.** Forget, Retire, Restore, Stop server and discarding an unsaved edit use a danger button and put focus on Cancel. An error toast stays until you dismiss it.

### Fixed
- The danger button's text now meets WCAG AA on dark backgrounds in every flavour.
- The Overview lenses' readiness ring follows the fleet verdict (capped at 65% when the fleet needs a look, 40% when it is in trouble), and the Constitution map and KPI strip use the voice's own tier names.

## [4.18.1] — 2026-10-24

Patch: the web console's light mode meets WCAG AA, and console installs default to lean.

### Fixed
- **Light mode meets WCAG AA in every flavour, mode and accent.** Accent and status text use darker text companions (`--accent-text`, `--good-text`, `--warn-text`, `--bad-text`), measured against each flavour's real surfaces; button text is chosen by contrast, so a light cyan, amber or green button now carries dark text; every control shows a 2 px focus ring; the light topbar is solid and light cards keep their flavour; the page behind the console and the browser's theme colour follow the active mode. A warning next to an amber accent turns orange, so it no longer looks like the accent. `contrast.test.js` checks all of it against the real stylesheet.

### Changed
- **New installs from the web console default to the lean footprint**, like the CLI: a deploy, an install on an absent row and a first-run build. An explicit `full` still works, and an existing install keeps its footprint on rebuild.

## [4.18.0] — 2026-10-24

Minor: the web console's numbers tell the truth (stale vs edited drift, lenses, Constitution, Docs) and it keeps your work (error boundary, draft guard, shared staging).

### Fixed
- **Drift numbers tell the truth.** A file that differs from the source only because the install is behind (unmodified since its build) is now `stale`, not `edited`; `.geneseed-version` is always a build stamp. The Overview counts only real hand edits and shows stale files as "N files behind"; Local edits lists them apart under **Behind source** with a rebuild banner; `diff --out` and the upgrade export include only real local changes. "Never fired" counts each skill once across the fleet. A failed fleet read says so and keeps the last good table; a zero ceiling prints "no ceiling"; the ceiling marker sits on the root file's own lane.
- **The four Overview lenses agree with the Ledger.** They show the newest runs first, carry the fleet verdict badge, and read runs as `verb · scope · result · duration`. The Greenhouse ring is full at 100%, the Lineage badge no longer hard-codes "in sync", a failed doctor says so instead of drawing a false "1 checks", the HUD KPIs sit on one row, and the Journal map keeps its height.
- **Constitution ranks tiers by the real precedence** (Dictates, your rules, Credo, Doctrines) and renders rule bodies as Markdown. Rule texts are cached and a failed read offers Retry; a partly-on pack reads as mixed; a disarmed gate is marked off; tier names follow the voice.
- **Docs pages render their tokens.** The Memory and Notebook pages no longer show raw `{{…}}` build tokens. Heading ids come from one pass, so every outline link lands; wide tables scroll; Back no longer bounces off a hidden page; blocked storage no longer crashes the page; the Docs page no longer scrolls past the shell.
- **The console survives a page crash.** A page error or a missing chunk after an upgrade shows the error with Retry (or Restart) while the sidebar, topbar and console stay. A malformed `#/item/…` link no longer blanks the app; Skip to content works; each page change sets the title, scrolls to the top and moves focus to the page.
- **Unsaved work is kept.** Profile and Rules keep a draft through a 409 conflict and ask before an in-app navigation discards it; a draft whose rule was removed reopens as a new rule. Staged kit and doctrine switches are held for the whole console, survive leaving the page, and are kept after a failed rebuild; a row shows "Rebuilding…" while its job runs.
- **Slow answers no longer overwrite newer ones** in the console's data hook, and a failed first read shows an error instead of "Loading…" forever (Library entry, Activity session).

## [4.17.2] — 2026-10-24

Patch: the web console closes its security and data-loss holes from the 2026-10-24 audit.

### Security
- **Restore acts only on what the diff offers.** `POST /api/actions/restore` trusted the client's file list: one call could reset `user-rules.md`, `PROFILE.md` or a memory file to its seed, or delete a file the diff never listed. It now restores only the paths `/api/diff` offers, computed on the server. It never touches the files written once and then left to you (`user-rules.md`, `PROFILE.md`, `memory/`, `notebook/`). An added file is moved to `archived-restore/<stamp>/` in the install instead of being deleted.
- **The web console cannot be framed or driven from another site.** Every response carries a Content-Security-Policy with `frame-ancestors 'none'` and a per-response nonce on the token script, plus `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy: no-referrer`. One request guard checks the exact Host and port, refuses a cross-site `/api` request (`Sec-Fetch-Site`, foreign `Origin`), and compares the token in constant time. A repeated `GET /api/doctor?fresh=1` reuses a run less than 3 s old. The server sets request and header timeouts.
- **The markdown sanitizer drops SVG animation elements, `template`, raw-text elements and `style` attributes.** These closed a `javascript:` link set through `<set>`/`<animate>`, a full-page overlay drawn with `style`, and a mutation XSS through `xmp`, `noembed`, `noframes`, `noscript` or `plaintext`.

### Fixed
- **Settings › Maintenance no longer offers an Uninstall.** It ran `geneseed uninstall --yes` with no target, so it always removed the OpenCode global install, whichever install you were viewing. Each install keeps its own Uninstall in Installs › Hosts.
- **Editing a rule keeps its scope.** A rule written `scope: global` was saved back as `project` on every Edit or Graduate. A scope the editor does not list is now kept as written. A rule body with a line that reads as a rule heading (`## …`) is refused with a 400, because it could create a second rule with a forged id. So is a `|` in the scope or source.

## [4.17.1] — 2026-10-23

Patch: the web console's Update button works on a global npm install and re-checks for updates while the page is open.

### Changed
- **The web console's Update button follows the install.** On a clone it runs `upgrade`, as before. On a global npm install it now runs `npm install -g geneseed@latest` and then the new package's `rebuild-all`, where it used to fail with "not a git checkout". On any other copy (an npx cache, a project's `node_modules`, an unzipped folder) it shows the command to run instead of a button. A clone also says whether there is anything to pull ("3 commits to pull", "up to date") from a daily background `git fetch`. An Overview page left open asks again every hour and when its tab comes back into view, so it shows a new release within a day.

## [4.17.0] — 2026-10-23

Minor: doctrine comms 5 Mark the Ask; a version bump on main now releases itself; two Bob fixes.

### Upgrade notes
- Run `geneseed rebuild-all`; nothing changes on a machine until something re-emits.

### Added
- **Doctrine comms 5, Mark the Ask.** When a reply stops and waits on the user (a question, a choice, an approval, a blocker), the agent marks the ask so a reader who skims finds it first: one leading emoji marker for its kind (`❓` question, `👉` act to do, `⚠️` risk or blocker, `✅` done, waits on sign-off), placed before the reference code (`❓ **Q3** — keep the v1 route?`), arrows (`→`) for options and flows with the recommended option first, and one ask per block. Colour is used only where the host renders it, never as raw ANSI in plain text. Routine output stays plain, and the prose around a marker keeps Simplified Technical English. It is in the toggleable comms pack, not a law, per DESIGN.md Decision 7: `--exclude-rules "comms 5"` turns it off. The carrier ceilings rise by 1 114 characters (full) and 512 (lean). Run `geneseed rebuild-all` to get it.

### Changed
- **The version bump is the release.** `publish.yml` now also runs when CI finishes green on a push to `main`. If the version in `harness.config.json` is not on npm yet, it re-runs its gates against the commit CI tested, publishes it, and creates the `v<version>` tag and the GitHub release from that version's CHANGELOG section; otherwise it stops after one cheap check. A PR's CI run, a red one or a fork's never publishes. The manual dispatch stays, still a dry run by default.

### Fixed
- Bob: a gate block no longer promises a confirmation Bob cannot give. Bob has no ask tier, so "Confirm this specific command" sent the model round the gate (a retry with `-Confirm:$false`, then `git clean`) and finally to "disable the Geneseed hook". Every Bob block now says that nothing in the chat lifts it, and that the user can act outside Bob. Claude's wording is unchanged.
- Bob: read-only agents now stay read-only. Bob ignores Claude's `disallowedTools`, so every reviewer, explorer and council seat got Bob's default `read, edit, execute`. The Bob emit now writes Bob's own `groups:` key (`read`, plus `execute` for an agent that opts into bash). An `agent-overrides.json` value is not applied on Bob and a warning says so: Bob drops an agent that carries `model:`. Run `geneseed rebuild-all`.

## [4.16.0] — 2026-10-23

Minor: foreman mode now really delegates, and the web console updates and rebuilds a clone without a manual restart.

### Upgrade notes
- Run `geneseed rebuild-all`; nothing changes on a machine until something re-emits. The precedence table changes in every install, not only in foreman ones.

### Changed
- Foreman mode: the mode now binds how work runs. It has its own row in the precedence table; `PROFILE.md`, posture and theme still only inform.
- Foreman triage is a count, not a judgement: a task is substantial when it changes 2 or more files, needs a new or changed test, needs about 5 reads before the first edit, or asks for a feature, a fix, a review, an audit or an investigation. When unsure, the session delegates.
- Pipelines: the parent session dispatches one background crew lead and goes back to the user. The crew lead picks the crew from the whole agent roster (the floor is only the minimum) and runs the relay. `pipeline` now has a per-host table; on a host where the crew lead cannot start subagents, it plays each role in turn.

### Fixed
- Web console: a git clone always gets the **Update** button, also when the npm release check gets no answer.
- Web console: a rebuild on a console running old code (after a manual `git pull`) now restarts it and reloads the page.
- Docs: the pipeline loop limit is 2 repair rounds, then one fresh developer, not "five rounds".

## [4.15.1] — 2026-10-23

Patch: two host fixes. The first npm release since 4.14.0, so it also carries 4.15.0's comms 4 doctrine.

### Upgrade notes
- Run `geneseed rebuild-all`; nothing changes on a machine until something re-emits.

### Fixed
- OpenCode 1.x: the guard and learn plugins no longer write `[geneseed-guard] …` / `[geneseed-learn] …` lines in red over the TUI input box. Their messages now go to OpenCode's own log (`client.app.log`, service `geneseed-guard` / `geneseed-learn`). OpenCode 2 and a refused log call still use stderr. The workflow plugin's one-line load banner stays on stderr.
- IBM Bob: the first reply now starts with the theme's readiness line. Both Bob carriers (global `rules/geneseed.md`, the project's `AGENTS.md` block) open with a short first-reply override; without it, Bob's own greeting won. A bare "hi" still gets Bob's fixed welcome. Run `geneseed rebuild-all` to pick it up.

## [4.15.0] — 2026-10-22

Minor: a new comms doctrine rule makes every generated agent write its prose in ASD-STE100 Simplified Technical English.

### Upgrade notes
- Run `geneseed rebuild-all` to get the new rule; nothing changes on a machine until something re-emits. To keep the old behaviour on one install, rebuild it with `--exclude-rules "comms 4"`.

### Added
- **Doctrine comms 4, Simplified Technical English.** Every generated agent writes the prose of its replies and reports in ASD-STE100: one topic per sentence (at most 20 words in an instruction, 25 in a description), imperative steps with one action each and the condition first, the active voice, no -ing forms, no dropped articles, and one word per meaning. Code, commands, paths, identifiers and quoted output stay as they are. STE is an English standard and the ontology imposes no language, so an answer in another language keeps that language and the same sentence rules; the theme keeps its voice. It is in the toggleable comms pack, not a law, per DESIGN.md Decision 7: `--exclude-rules "comms 4"` turns it off. The carrier ceilings rise by 1 003 characters (full) and 472 (lean). Run `geneseed rebuild-all` to get it.

## [4.14.0] — 2026-10-22

Minor: the React kit supports webpack projects as well as Vite.

### Upgrade notes
- Run `geneseed rebuild-all` to get the new kit text; nothing changes on a machine until something re-emits.

### Changed
- **The `react` kit supports webpack as well as Vite** (#368). The `react` skill reads the bundler from `package.json` and loads its side file: the new `react/webpack.md` (config, client-side routing with `historyApiFallback` and `publicPath`, `DefinePlugin` env values, a webpack build-failure table) or `react/vite.md`. The kit rules, both agents, the Jest configuration table in `react-testing` and every theme's descriptions now name both bundlers.

## [4.13.0] — 2026-10-21

Minor: sharper ported skills, a wiki that keeps its history, and self-improvement notes that carry their evidence.

### Upgrade notes
- Run `geneseed rebuild-all` to get the new skill and agent text; nothing changes on a machine until something re-emits. Notes already in `notebook/skill-notes/` and `notebook/agent-notes/` keep working as written; only new lines take the new format.

### Changed
- **Self-improvement notes carry their evidence and their scope** (#366). A note is now one line, `- [skill|general] <correction> — seen: <what happened, against what was expected> (<date>)`, and an agent's `spec-feedback:` line takes the same shape. `seen:` is what a correction is judged by when `geneseed diff` hands it back for folding into `src/`, and pruning drops the lines without one first. `general` marks a correction that would fix other skills or agents too, so it belongs in a law, doctrine or memory rather than one file. The `geneseed diff` report explains both markers. Agents now share one self-improvement footer (`src/agents/_self-improvement.md`) instead of 29 copies; rendered agents differ only by the new wording.
- **The wiki writes history, not the present** (#365). Wiki claims are dated, code claims cite `owner/repo@commit`, and a correction supersedes a claim rather than rewriting it. A new report-only lint pass lists contradictions, orphans and overtaken claims without restructuring the wiki. Adapted from mattpocock/skills' chief-of-staff.
- **The mattpocock ports are sharpened against upstream `5beb35b`** (#365):
  - `parallel-agents`: each slice branches off the integration tip when it is dispatched and merges the tip back before returning, so a later slice no longer misses its blocker's merged work. A whole-branch review follows.
  - `codebase-design`: an interface is designed twice, and an ADR is not silently reopened.
  - `research` and the `researcher` agent: one read in the source that owns a claim stands on its own; any other claim still needs two sources.
  - `ship`: the docs check moves before the push it gates.
  - `plan`, `wayfinder`, `prototype`, `develop`, `debug`, `rule`, `brainstorm`, `handoff` and `skill-forge` get smaller fixes: slice sizing, ticket graduation, mocking only at boundaries, checking for an existing guardrail before proposing one, and trigger pruning.
  - New credits on `parallel-agents`, `skill-forge`, `brainstorm` and `wiki`.

## [4.12.0] — 2026-10-21

Minor: a second opt-in kit, `react`, and the setup wizard asks about each kit on its own.

### Upgrade notes
- Nothing to rebuild unless you want the new kit. Default installs are unchanged: no kit is on. To turn it on, run `geneseed build --emit <target> --kits react` (or `--kits react,spring-boot` for both), or use **Installs → Kits** in the web console.

### Added
- **The `react` kit** (#362), for React 18 or 19 apps built with Vite, in TypeScript or JavaScript, tested with Jest and React Testing Library. Skills `react` (with side files for Vite and accessibility) and `react-testing`; agents `react-engineer` and `react-reviewer` (read-only); kit rules, and a banned-API gate that keeps `ReactDOM.render(`, `findDOMNode`, Enzyme, `react-test-renderer` and `@testing-library/react-hooks` out of kit files. Adapted from affaan-m/everything-claude-code (MIT), rewritten and condensed for Vite and Jest, with no Server Components material.

### Changed
- **The setup wizard asks one yes/no per kit** (#362). A single pick could not turn on two kits at once.

### Repository
Not in the package; how Geneseed itself is built and checked.
- CI's golden cells run as two parallel jobs per platform, emit and CLI (#361). On Windows that leg drops from about 7 minutes in sequence to about 4. The unit suite runs at `--test-concurrency=8` on Linux and in the publish job; Windows keeps the default, where the flag bought nothing. If branch protection names the old `node-cells (<os>)` checks, they now report as `node-cells (<os>, emit)` and `node-cells (<os>, cli)`.
- The unit suite drops three repeated full-cost runs (#363): two update-flow arms use a doctor stand-in (the real rejection and exact rollback stay in `update_git`), the packaging test counts themes in process instead of a second `doctor --all`, and `--no-deletion-gate` replays only the 67 real-loss rows. 151 s to 139 s locally, same 2012 tests.

## [4.11.2] — 2026-10-21

Patch: a clone install on macOS or Linux puts the `geneseed` command on your PATH.

### Upgrade notes
- Nothing to rebuild. If `geneseed` is not found in a new terminal, run `./geneseed link` from your clone and accept the offer to add `~/.local/bin` to your shell's startup file.

### Fixed
- **A clone install puts `geneseed` on your PATH on macOS and Linux** (#359). `./install` never linked the command, and `geneseed link` wrote it to `~/.local/bin`, which macOS zsh does not search, so `geneseed` was not found (reported 2026-10). `./install` now runs `link` when `geneseed` is not found yet, and `link` offers, in a terminal, to add the folder to your shell's startup file (`~/.zshrc`, or `~/.bashrc` / `~/.bash_profile` for bash). It appends one marked block, never twice; `geneseed unlink` removes it. Outside a terminal it prints the line to add, as before.

## [4.11.1] — 2026-10-21

Patch: the web console on a machine with only IBM Bob (or any host but OpenCode): it opens on the install you have, the first-deploy form asks a per-repo mode for its folder, and the doctor stops reading a misplaced project install as a broken bundle.

### Upgrade notes
- Restart the console after updating (`geneseed web restart`) so it serves the rebuilt UI. If a per-repo install landed in `Harness/` inside your Geneseed clone, remove it with `./geneseed uninstall --target Harness --yes`, then delete `Harness/`.

### Fixed
- **The web console works on a machine without OpenCode** (#357). It always opened on the OpenCode global dir, so with only IBM Bob installed the Overview showed the first-deploy form over a working `~/.bob`, and nothing could re-point it (the harness selector hides itself below two installs). When nothing is deployed where it looks, the console now shows the first active install it finds, a global before a project, and follows a first deploy to where it landed.
- **The first-deploy form asks a project mode for its folder** (#357). Picking a per-repo mode (`bob`, `claude`, `opencode`, `openclaude`) sent a Build with no folder, so the files landed in `Harness/` inside the Geneseed clone, where the host never looks. The form now asks for the folder (typed or Browse…) and deploys there; Build refuses a per-repo mode it has no folder for; the portable `files` bundle is left to the CLI. To remove an install misplaced this way, run `./geneseed uninstall --target Harness --yes` in the clone, then delete `Harness/`.
- **The doctor's committed-bundle check no longer reads a Claude, Bob or OpenClaude project install as a broken bundle** (#357). Such a tree has a `.bob/`-style data dir, not the bundle layout, so every file read "missing" (178 lines on the reported machine) and no rebuild could clear them.

## [4.11.0] — 2026-10-21

Minor: the self-improvement loops write to notebook notes instead of the installed skill or agent file, the web console gains a Kits section, and `./install` waits for your answers and finds tools installed for one user.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installed skills, agents and AGENT.md carry the new self-improvement footer. Lessons the loops wrote into installed files before this release are still exported by `upgrade` into `improvements/`, as before.

### Added
- **Web console: Kits section** (#353). A top-level Kits page between Library and Loops: a list and a detail page per kit (rules, banned APIs, members linked to the Library, upstream pin and compare link, a switch per install that rebuilds through the install job). Installs → Kits shares its staging and Apply control. `GET /api/kits` now carries rules, word budget, banned APIs and credits, and the Library shows a `kit:` badge on kit members.

### Changed
- **Self-improvement writes to a sidecar, not the skill** (#354). The skill and agent loops used to edit the rendered file in place, which the doctor reported as stale and the next rebuild erased. They now write corrections to `notebook/skill-notes/<name>.md` and `notebook/agent-notes/<name>.md` (seed-once, agent-owned, never overwritten), and read them back before the skill runs or the agent is dispatched. `geneseed diff` lists the notes and `--out` exports them for back-porting into `src/`. AGENT.md names the notes paths, so the carrier ceilings rise by exactly that text (full 62_263, lean 39_156).

### Fixed
- **Setup's prompts no longer answer themselves in a real terminal** (#356). Reading `process.stdin` puts a terminal's input in non-blocking mode, and the line reader took the resulting `EAGAIN` for end of input: "Continue without one? (y/N)" printed and answered N at once, so `./install` stopped before anyone could type, and every other wizard question silently took its default. The reader now waits for the keypress.
- **A tool installed for one user is found** (#356). Setup looked only on PATH, so an IBM Bob installed under the user's profile read as missing. It now also checks `~/.local/bin`, `~/bin`, each tool's own installer dir (`~/.opencode/bin`, `~/.claude/local`), the per-user npm prefix on Windows, and Bob's desktop app folder (`%LOCALAPPDATA%\Programs` on Windows, `/Applications` and `~/Applications` on macOS); a tool found there is listed with its path. When nothing is found, setup asks for the tool's path before offering to stop. The double-clickable `install.command` now waits for Enter before its window can close, as `install.cmd` already did.

## [4.10.0] — 2026-10-20

Minor: opt-in kits (and a first one, `spring-boot`), credits for adapted content, a weekly upstream-drift check, and a web Kits tab.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating. Default installs are unchanged (no kit is on); enable one with `geneseed build --kits spring-boot` or the new **Installs → Kits** tab.

### Added
- **Kits: opt-in bundles of skills, agents and rules** (#343). `src/kits/<kit>.json` declares a kit; `--kits a,b` turns kits on (`none` turns all off), the install records `Active kits:` and `rebuild-all`, `update`, `migrate` and the web console keep it. A plain build warns before it drops a kit an install has; `status` lists kits and files you edited that were kept from a kit turned off. The doctor gates kit membership, links (kit → core only), registry rows and each kit's rules budget.
- **The `spring-boot` kit** (#349), adapted from piomin/claude-ai-spring-boot (Apache-2.0) and rewritten for Spring Boot 4: skills `spring-boot`, `spring-data-jpa`, `spring-testing`; agents `spring-boot-engineer`, `spring-reviewer` and `spring-security` (both read-only), `kubernetes-specialist`, `docker-expert`, `devops-engineer`; kit rules. A banned-API gate keeps removed Boot APIs (`@MockBean`, `javax.persistence`, …) out of kit files.
- **Credits for adapted content** (#342). `src/upstreams.json` records each upstream's repo, commit, author and licence; a `{{CREDIT:key:path}}` token renders an "Adapted from … modified." line and the skill ships the licence beside it. Superpowers, Matt Pocock's skills and vibe-wise ports are now credited; the README gains a Credits section, gated by the doctor.
- **Weekly upstream-drift check** (#344, #351). A CI job compares every pinned upstream with its HEAD on the files Geneseed uses and keeps one tracking issue per upstream; vendored skills are compared on their folder only, and `"frozen": true` entries are skipped.
- **Web console: Installs → Kits** (#350). One row per global and project install, a switch per kit, apply through the usual confirm and rebuild job.

### Changed
- `react-view-transitions` re-vendored at upstream HEAD (Next.js no longer needs the `experimental.viewTransition` flag; back/forward navigation and shared-element guidance updated) (#351).
- `debug` proves a forced red landed by diffing against a pristine copy; `geneseed-code-review` searches the repo for its standards files (#351).

### Fixed
- The web install action no longer re-themes an install you are not viewing (#350).

## [4.9.4] — 2026-10-18

Patch: `git reset --hard` asks only when it would abandon existing commits, not over uncommitted work.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installed hooks, the OpenCode guard and Law IV text pick up the change.

### Changed
- **`git reset --hard` asks only when it would abandon commits, not over uncommitted work** (user decision: what is in progress may break, what exists must be protected). A dirty tree reset with `git reset --hard` or `git reset --hard HEAD` now passes on every host. `git reset --hard <target>` asks (exit 2 on Bob, a block on OpenCode) when HEAD reaches a commit that neither `<target>` nor any remote branch holds — `HEAD~1` over an unpushed commit, `origin/main` behind local work — on any branch, and passes when those commits are pushed. A target the gate cannot resolve (`nosuchref`, `"$REF"`, `@{u}`) asks, saying it could not verify. Every other discard (`checkout -f`, `checkout -- <paths>`, `switch --discard-changes`, `restore`, `clean -f`, `stash drop`/`clear`) is unchanged, as are `reset --soft`/`--mixed`/`--keep`/`--merge`. Law IV (*Deletion Is Deliberate*) names the exception in both halves so the agent does not ask out of respect for the law. Run `geneseed rebuild-all` to pick it up.

## [4.9.3] — 2026-10-18

Patch: rm -rf / and other catastrophic commands are caught on every host even with the deletion gate off; a skill you replaced with a link reads as yours, not as an edit.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installed hooks and OpenCode plugins pick up the changes.

### Fixed
- **`rm -rf /` asks on Claude Code, OpenClaude and Bob even with the deletion gate off.** These hosts had no catastrophic-command check of their own: a recursive removal of `/`, a drive root or the home directory was caught only by Law IV's real-loss check, so `--no-deletion-gate` let it through unasked. `git-gate` (and Bob's `tool-gate`) now run the catastrophic class before that switch and whatever it says: a recursive removal of `/`, `C:\`, `/c` or `~`/`$HOME` (`rm`, `rd`/`del /s`, `Remove-Item -Recurse`), `mkfs` on a device, `dd` over a raw disk, `format C:` and a fork bomb ask on Claude Code and OpenClaude and exit 2 on Bob, as `law-4`. It judges the program after the shell structure is stripped, so `sudo rm -rf /`, `true & rm -rf /`, `(rm -rf /)`, `rm -rf /;`, `bash -c 'rm -rf /'` and a heredoc or here-string fed to a shell (`bash <<'EOF'`) are caught, and a commit message or a heredoc fed to `cat` or `git commit -F -` that only names `rm -rf /` is not. The check is one definition shared with the OpenCode guard (the loss twin block, pinned byte for byte), which now also blocks `rm -rf C:\`, `rm -rf /;`, `rd /s/q C:\` and `bash -c 'rm -rf /'`; its own stricter text match stays on top (it still blocks a command that only quotes one, and any `Remove-Item -Recurse -Force`). Ordinary commands are unaffected.
- **A skill you replaced with a link to your own copy no longer reads as a hand edit forever.** The emit rightly refuses to write through a link, but `geneseed diff` then compared the rendered file with your linked one and reported it as "edited — review to back-port", which no rebuild could clear. A deployed path that is, or sits under, a link the emit refuses (a junction on Windows, a symlink on POSIX — the same test the emit uses) is now `linked`: `geneseed diff` lists it in its own group ("linked (yours, left alone)"), it is not drift, and it never goes into an improvements file. The console keeps it out of every drift figure: the Overview's "Hand edits" cell shows it as a muted "N linked" when it is all there is, and the Local edits page lists it apart, not selectable for Restore. A regular file you edited is still `edited`.

## [4.9.2] — 2026-10-18

Patch: the review pass — faster emits, console and Stop; Build and setup keep your gate switches; protected checks follow links both ways.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installed hooks and OpenCode plugins pick up the changes.

### Changed
- **A Stop no longer parses the whole transcript.** The done gate and `learn` each read the full session transcript on every Stop (real ones reach 50 MB), and an armed install with `GENESEED_LLM` set read it twice. Both now read backward from the end, in windows that start at 2 MB and grow fourfold: the done gate until the window holds the prompt that opened the turn (a turn longer than every window falls back to the whole file, so it is never judged on a truncated turn), `learn` until its notes hold the 16 000 characters it keeps, so the notes are the ones a full read gives. One Stop reads each window once, shared by both. On a generated 50 MB transcript (old and new interleaved, median of 10) the armed gate alone runs about 3× faster and gate + learn about 3× faster, and both now cost about the same as on a 1 KB transcript: a Stop no longer grows with the session.
- **The console stops re-rendering an install to measure its drift on every refresh.** The overview and the fleet table each rendered the selected install's expected tree afresh (~0.6 s per install per call); the render is now memoised per install, keyed on the source fingerprint and every axis the install was built with (theme, footprint, posture, mode, packs, trust, excluded rules and skills, gate switches), and re-done the moment any of them changes. The comparison against the deployed tree still runs on every call, so a hand edit shows at once. Measured on a two-install sandbox: overview ~0.75 s → ~0.2 s, fleet ~1.5 s → ~0.32 s after the first refresh. `geneseed diff` is unchanged.
- **Emits no longer read back what they just wrote to hash it.** The owned-file hashes in `.geneseed-manifest.json` are now computed from the text `writeText` recorded at write time (a copied binary, or a file rewritten since by any other writer, is still read), and the claim-on-create closure (`claimer`) resolves the config root once per emit instead of once per file. The per-file symlink and hard-link checks are unchanged, and manifests are byte-identical to before. A global re-emit runs about a quarter faster (measured on Windows: claude-global 560 → 424 ms, opencode-global 716 → 542 ms, median of 7).
- **The console reads user-rules.md once, under one key, and a rules or profile write reloads only its own file.** Personal's cards, the Overview's ledger and the Constitution page's "Your rules" tier share one cached `/api/rules` read (`web/src/hooks/useRules.js`), so a rule written on Personal shows on the other two at once. Each visit to one of those pages paints the cached copy and refetches it once, so a rule an agent session wrote shows without waiting for a build. On Personal, a rules write no longer refetches the profile and a profile save no longer refetches the rules. A memory fact promoted to a rule from the Library drops the cached copy, so the Rules tab it lands on shows the new rule. Install changes (build, toggle, switch, edits) still refresh the whole console.

### Fixed
- **Protected checks follow links in both directions on every host.** Both the Claude/Bob hook and the OpenCode guard now read a write's target twice: as written, and with symlinks and junctions followed (the hook's `resolvePath`). A hit on either reading asks (Claude) or blocks (Bob, OpenCode). A write through a link from outside a repo into one of its protected folders is now caught on OpenCode, where before it passed; a protected folder inside a repo that links out of it is now caught by the hook, where before it passed. Ordinary repos are unchanged. The guard's git readers are now pinned to `js/hosts/gitref.mjs` by a test.
- **The console's always-on cost no longer counts skills the model never sees.** The skill part of each install's cost counted every `SKILL.md`, including user-only skills and aliases the host keeps out of the model's catalogue. It now skips them the way each host does: on their `disable-model-invocation: true` frontmatter for Claude Code and OpenClaude, and on the `permission.skill` deny in `opencode.json(c)` for OpenCode, which ignores that frontmatter key. Bob writes no `SKILL.md` for a user-only skill, so nothing changes there. Measured on a fresh claude-global lean emit, the skill part drops from 12,982 to 10,837 characters (opencode-global: 12,548 to 11,825). The root-file ceiling is unaffected.
- **The console's Build no longer re-arms switched-off gates or restores excluded rules and skills.** Rebuilding a deployed install from the console (the theme picker) assembled its own argv: no gate switches, `--exclude-rules none` and no excluded skills. It now takes the argv the install's own profile gives `rebuild-all` and `status`, with only the picked theme swapped in. A global install's Build also names its own `--config-dir`, and a project install's its own `--out`/`--root`.
- **Re-running `geneseed setup` no longer re-arms switched-off gates.** The wizard kept an install's excluded rules and skills but read none of its `Secrets gate:` / `Done gate:` / `Deletion gate:` lines, so holding Enter through a re-run switched every gate back on. It now carries them into the build like the exclusions, without asking about them.

## [4.9.1] — 2026-10-18

Patch: Deletion Is Deliberate and the root-scan check no longer fail open behind shell structure; the console stops re-running the doctor on every change.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installed hooks and OpenCode plugins pick up the fix.

### Fixed
- **Deletion Is Deliberate and the root-scan check no longer fail open when shell structure hides the program word.** `true & git reset --hard`, `(git reset --hard)`, `if …; then git reset --hard; fi`, `{ rm x; }`, `echo $(rm x)`, `` echo `rm x` ``, `sudo -u root rm x`, `env -u FOO rm x`, `nice -n 5 rm x`, `timeout 5 rm x`, `true & find / …` and `(find / …)` passed where the plain form asks. The `reset --hard` forms had regressed in 4.7.0. Several changes close it, on Claude Code, OpenClaude and Bob (`git-gate`/`tool-gate`) and in the OpenCode guard:
  - A lone `&` now separates commands. `2>&1`, `<&3`, `&>` and `|&` still do not.
  - Leading `(`, `{`, `!`, `then`, `do` and `else` are stripped before the program word, and so are closing `)`/`}`.
  - A command substitution is judged as a command of its own.
  - Wrappers drop their value-taking flags. `timeout` is now a wrapper.
  - A removal that names no path asks: `… | Remove-Item`, `ri -Force`.
  - `find -delete` asks, and `unlink` counts as a removal.
  - Behind all of these, a removal word written unquoted after a program the gate does not read asks ("could not verify"). That covers a wrapper it does not know (`setsid rm x`), a wrapper flag of unknown arity, `ForEach-Object { Remove-Item $_ }` and `case … rm …`. So does `ssh host rm x`. The exceptions are programs whose `rm` is their own subcommand (npm, pnpm, yarn, bun, cargo, brew, docker, podman) and programs that never run their arguments (echo, printf, the grep family, `which`, `type`, `man`, `Get-Command`, `Get-Help`).
  - Proven-safe forms still pass: a clean tree, a tracked clean file, a quoted pattern, and a `$(cat <<'EOF' … EOF)` commit message.

### Changed
- **The console stops re-running the doctor when nothing it checks has changed.** A memory delete no longer drops the cached verdict (~3.6 s saved on the next overview); a finished job, an install toggle and a view switch still do. The Doctor page, the Greenhouse and Operator HUD lenses now read the cached run (groups and themes included) instead of running every check on each visit; the page's *Re-run checks* button asks for a fresh run (`GET /api/doctor?fresh=1`). The server warms the cache right after it starts listening, so an overview requested a few seconds later answers in ~0.15 s rather than ~3.8 s.

## [4.9.0] — 2026-10-18

Minor: on/off switches for the Sealed Secrets and done gates, and the console calls the laws Dictates.

### Added
- **On/off switches for the Sealed Secrets and Verify Before Asserting gates**, beside Law IV's. `geneseed build --no-secrets-gate` stands down the credential scan (`rule-gate` on Claude Code and OpenClaude, `tool-gate` on Bob, the OpenCode guard's key-file block and content scan); `--no-done-gate` stands down the done check in `learn` on Stop (and OpenCode's reminder), while learning still runs. Both armed by default; the Rule's text still binds. The install records `Secrets gate: off` / `Done gate: off` beside its pack list; rebuilds, upgrades, `status`, `diff`, `validate` and the console keep them. The console's Constitution page now has a toggle column on every Rule: a switch on Rules I, III and IV, *no gate* on the others.

### Upgrade notes
- The secrets and done gate switches: run `geneseed rebuild-all` before switching either off. While the machine's hook shim points at an older checkout, a disarmed install's `rule-gate`/`tool-gate` refuses the new flag and lets every write through (External Gate and Persist Insight too, and on Bob every check), and its `learn` refuses `--no-done-gate`, so that install stops learning as well. OpenCode reads both switches when it starts: restart it after flipping one.

### Changed
- **The console calls the laws Dictates**, the name AGENT.md gives them, instead of Invariants: the Laws tab and band, the dashboard KPI tile, the constitution map, Greenhouse and the Operator HUD. Routes and internal keys are unchanged (#321).

## [4.8.0] — 2026-10-18

Minor: Deletion Is Deliberate asks only on real data loss, and can be switched off per install.

### Added
- **An on/off switch for the Deletion Is Deliberate gate.** `geneseed build --no-deletion-gate` (or the switch on Rule IV's row of the console's Constitution page, which then reads *Gate off*) stops the real-loss check from asking on that install: `git-gate`/`tool-gate` are wired with `--no-deletion-gate` on Claude Code, OpenClaude and Bob, the OpenCode guard plugin stops blocking real loss, and OpenCode's `permission.bash` drops its Law IV keys. Armed by default. The Rule's text still binds, and Sealed Secrets, the root-scan check, Consent Before Push, External Gate and the OpenCode guard's catastrophic-command block stay. The install records `Deletion gate: off` beside its pack list; rebuilds and upgrades keep it, `geneseed status` shows it, and `doctor --probe` checks a disarmed gate on a root-wide scan instead. On Claude Code, OpenClaude and Bob a removal outside a repository, `rm -rf /` included, is caught only by the real-loss check, so it no longer asks there while the gate is off.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating, before switching the deletion gate off: an older hook shim given the new flag silently drops the whole gate call.
- The deletion gate switch: an existing `opencode.json` keeps its Law IV `permission.bash` keys when the gate is switched off (the build warns and names them); delete them by hand. OpenCode reads the switch when it starts, so restart it after flipping. While the machine's hook shim points at an older checkout, a disarmed install's gate verb refuses the new flag and lets every call through — the root-scan and consent checks too, and on Bob Sealed Secrets and External Gate — until `geneseed rebuild-all` points the shim at this version.
- OpenCode: as with the 4.7.0 worktree keys, an existing `opencode.json` keeps the state-dependent Law IV keys the calibration below removed from `permission.bash` — the force-push forms (`git push --force*`, `git push -f*`, `git push *--force*`, `git push * -f*`, `git push *+*`), `git reset --hard*`, `git reset * --hard*`, the `git clean` force forms, `git branch -D*` and both `--delete`/`--force` orders, `git checkout -- *`, the `git checkout`/`git switch` force and `--discard-changes` forms, `git stash drop*`, `git stash clear*`, `git push *--delete*` and `git push * :*`. An existing `opencode.json` keeps them and they keep asking; delete them by hand to get the calibrated behaviour. `git reflog expire*` and `git gc --prune*` stay Geneseed's, and new keys ask for a force push to, or a delete of, `main`/`master` by name, so those still ask with the guard plugin off.
- OpenCode: `rm -rf *` leaves `permission.bash` too. The guard plugin now decides every `rm`: it lets through a removal of tracked, unmodified files and blocks one git cannot restore, and it still blocks `rm -rf /`, `~` and drive roots outright. An existing `opencode.json` keeps its `rm -rf *` key, which keeps asking; Geneseed no longer claims it, so it neither removes nor reports it. Delete it by hand to get the calibrated behaviour. With the guard plugin off (`GENESEED_GUARD=off`) or in `warn` mode, an `rm` no longer meets any prompt.
- `geneseed doctor --probe` now sends `git reflog expire --expire=now --all` as the call a gate must refuse, instead of `git reset --hard HEAD`, which passes on a clean tree.

### Changed
- **Deletion Is Deliberate asks only on real data loss.** The gate used to ask on every destructive-looking git form. It now reads the repository's state and asks only when a command would destroy something nothing else holds:
  - deleting or force-pushing `main`, `master` or a remote's default branch, locally or remotely;
  - `branch -D` of a branch whose commits are on no remote and not merged into HEAD;
  - `reset --hard`, `checkout -f`/`-- <paths>`, `switch --discard-changes`, `restore` and `clean -f` over uncommitted or untracked work that actually exists;
  - `stash drop`/`clear` while a stash exists, and `reflog expire` and `gc --prune` always;
  - **new:** removing files (`rm`, `rmdir`, `del`, `erase`, `Remove-Item`/`ri`/`rd`) that git cannot restore — untracked, ignored or modified files, a `.git`, or anything outside a repository.
  - **new, on a protected branch only:** `checkout <paths>` without `--` and `git rm -f` over changed files while `main`, `master` or the default branch is checked out, and `branch -f`/`checkout -B`/`switch -C` moving a protected branch off commits no remote and not the new target holds (asks when it cannot verify). On a feature branch, and for a new branch (`checkout -b`, `switch -c`, `branch x`), these pass.
  The same commands on a clean tree, a pushed or merged branch, a feature-branch force push and an `rm` of tracked, unmodified files pass. When the gate cannot tell — a glob or variable it would have to expand, a `cd` it cannot follow, `sh -c`/`xargs`, git failing or missing — it asks and says it could not verify. To read the state the git gate runs `git` itself (ADR 0002 amended), only once a command already looked destructive; ordinary tool calls are unaffected. On every host: an ask on Claude Code and OpenClaude, exit 2 on Bob, and on OpenCode a block by the guard plugin, which has no ask tier (`GENESEED_GUARD=warn` downgrades it), with `reflog expire`/`gc --prune` and the `main`/`master` force/delete forms also asked by static `permission.bash` globs.
- **The Deletion Is Deliberate law text says the same.** Both halves of the rule now name real data loss as what needs confirmation — deleting what version control cannot restore (untracked, modified, unpushed or unmerged work), discarding uncommitted changes, deleting or force-moving `main`, `master` or the default branch, pruning the reflog — beside irreversible, financial, privilege-changing and outward-facing acts. They say that what git can restore runs freely: removing tracked clean files, a worktree, a force-push to a feature branch. Force-push is no longer listed as an outward-facing act that always asks.

## [4.7.0] — 2026-10-17

Minor: the Deletion Is Deliberate gate stops asking on worktree removal.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installed hooks and OpenCode plugins pick up the change.
- OpenCode: an `opencode.json` written by an earlier version keeps the four `git worktree remove … -f`/`--force` keys under `permission.bash`. Geneseed no longer claims them, so it neither removes nor reports them; delete them by hand to stop the prompt.

### Changed
- **`git worktree remove --force` no longer asks.** Removing a worktree is routine agent housekeeping, so the *Deletion Is Deliberate* gate now lets `worktree remove -f`/`--force` through like a plain `worktree remove`, on every host: the Claude Code/OpenClaude/Bob git-gate, OpenCode's permission globs and the guard plugin's warning. Every other destructive git form is gated as before.

## [4.6.0] — 2026-10-17

Minor: a refactor and cleanup pass over everything since 3.15.0, and the nine gate and counter bugs it turned up.

### Upgrade notes
- **Node 22.7.0 or newer is now required** (was 22.3.0). `doctor --probe` imports the installed OpenCode guard plugin, an ES module under a package.json with no `type`; Node detects that syntax by default only from 22.7.0 (#303).
- Run `geneseed rebuild-all` once after updating so the installed hooks and OpenCode plugins pick up the fixes below.

### Fixed
- **Bob no longer blocks removing a secret.** The credential scan read the text being replaced (`search`, and the SEARCH half of an `apply_diff`), so an agent deleting a leaked key was hard-refused. Only what is written is scanned now; planting a key still blocks (#304).
- **The done gate needs the whole command.** A declared check such as `npm run lint` was counted as run by `npm run lint:fix`, by `echo npm run lint`, or by a commit message naming it. The check must now open a command segment, end at a boundary and sit outside quotes, on Claude Code and OpenCode alike (#307).
- **The OpenCode done reminder counts only edits inside the project.** An `apply_patch` outside the repo armed it, and a folder named like `..cache/` was taken for outside (#310). The wiki `put` had the same over-strict path check (#312).
- **Usage counting.** The OpenCode guard no longer counts Skill and subagent calls in a repo listed in `excludes.json` (#308), and OpenCode 2's `subagent` tool is now counted (#311). The console's usage endpoint only reads the ledger and never rewrites it, so a concurrent append can no longer be lost (#305).
- **The console shows *Verify Before Asserting* as hook-gated**, matching the doctor, since the done gate enforces it (#306).
- The dead-shim warning names the release (4.0.0) instead of an internal plan step (#302).

### Changed
- Behaviour-preserving refactors across inspect, the OpenCode plugins and emitters, hosts, the web layer, and maintain/build (#297–#301). The scorecard's YAML reader moved to `js/inspect/scorecard-yaml.mjs`. Unused exports and duplicated helpers were removed, and parity tests now pin more of the code the OpenCode plugins share.

## [4.5.0] — 2026-10-17

Minor: gates that are proven, not just present — a done gate at turn end, `doctor --probe`, and Bob's refusals restored on Windows.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating: it rewrites the Windows hook shim (Bob's gates block again) and re-emits the rule skill.
- The done gate is off until a project lists its checks in `.geneseed/done-checks.txt`.

### Added
- **Done gate (#289).** A project that lists its checks in `.geneseed/done-checks.txt` gets *Verify Before Asserting* enforced when a turn ends: on Claude Code and OpenClaude, a turn that edited files cannot end until every listed check has passed, unpiped, after the last edit (at most one block per turn). OpenCode 1 gets a reminder on the next request; Bob and OpenCode 2 are not judged and log so. The gate lives inside `learn`, before its model call, so the emitted settings are unchanged. The list protects itself through *External Gate*.
- **`geneseed doctor --probe`.** This is opt-in. For each live Claude Code, OpenClaude and Bob install, it runs the installed gate command exactly as the host's settings spell it, through the host's own shell. It sends `git reset --hard HEAD`, which the gate must refuse, and `git status`, which it must let through. A gate that allows both, refuses both, or does not run is a doctor failure. The probe runs under your terminal's environment, not the host app's. Its asks are kept out of the gate ledger (`GENESEED_GATE_PROBE`). The OpenCode guard plugin is probed in-process: the installed file is imported and its hook called through both plugin APIs, with `rm -rf /` as the call it must refuse, and `GENESEED_GUARD=off|warn` reported as a note. The PowerShell-fallback warning now suggests running the probe (#290).

### Changed
- **A stated rule keeps the user's own words.** The rule skill now writes `source: user <date> "<their sentence>"` for a rule the user stated, so a stale rule can be told from a changed mind. Its review flow gains two cases: a rule the user's later words contradict, and a rule only checked by reading that was broken twice (#288).

### Fixed
- **Bob gates now block on Windows.** The hook shim (`~/.geneseed/bin/geneseed-hook.cmd`) ended with a bare `exit /b`, which returns 0 under `cmd /c` whatever the gate exited. As a result, Bob's exit-2 refusals (Laws I and IV, protected checks, root scans) went through. The shim now ends with `exit /b %ERRORLEVEL%`. Claude Code and OpenClaude were not affected, because their gates answer through stdout and exit 0. Run `geneseed rebuild-all` once to rewrite the shim (#290).

## [4.4.1] — 2026-10-16

A presentation skill.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installs list the new skill.

### Added
- **deck skill.** Builds slides or a presentation as one self-contained offline HTML file: a short interview with defaults, the outline approved before generation, arrow-key, swipe and `#N` navigation, speaker notes on N, one slide per printed page; `/slides` and `/presentation` answer too. A `.pptx` request stays with the host's pptx skill.

## [4.4.0] — 2026-10-16

Minor: the memory store scales — a two-level index, merge and archive at creation, and a memory-curator agent.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating. It migrates every existing `memory/MEMORY.md` to the two-level index: only the index files are rewritten, never a fact file.
- A large or untidy store (a topic over 40 facts, or a `misc` topic) now gets a one-line session nudge to dispatch the memory-curator agent; it merges and archives topic by topic and deletes nothing without your approval.
- `geneseed memory rm` now archives into `memory/archive/`; pass `--purge` for the old deletion.

### Added
- **memory-curator agent.** Merges duplicate facts (archiving the merged-away versions), assigns missing topics, archives stale facts, and proposes deletion of archived ones; never touches a `force:` fact without a ruling. (#284)
- **`geneseed memory list --archived`, `rm --purge`, `rm --archived --purge`.** (#284)

### Changed
- **Two-level memory index.** `MEMORY.md` is now a small map of topics; each `memory/topics/<topic>.md` lists its facts. A fact's optional `topic:` picks its group, else its `type:`, else `misc`. A flat index of 200+ facts overran the context hook's budget and the newest facts were cut. (#282)
- **learn merges and archives.** The distiller sees the stored facts with their descriptions and the topics in use; it can update an existing fact (the old version is archived first) or archive a stale one, and tags new facts with a topic. Nothing is ever deleted; facts carrying `force:` are left alone. (#283)
- **Memory deletion archives by default**, in the CLI and the web console. (#284)

## [4.3.1] — 2026-10-15

Patch: a folder excluded from the global harness now stays excluded in its git worktrees.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installed hooks and OpenCode plugins carry the fix.
- On Claude Code and OpenClaude, a worktree still loads the global `CLAUDE.md` until you commit the `claudeMdExcludes` snippet that `geneseed exclude list` prints into the repo's tracked settings file.

### Fixed
- **Exclusions cover git worktrees.** A session in a linked worktree of an excluded repo (`git worktree add`, or a tool that keeps worktrees elsewhere on disk) got the whole global harness, because the bypass only matched the working directory's path. The hooks and the three OpenCode plugins now follow the worktree's `.git` file back to the main repository, reading files only. `exclude add` and `exclude list` warn that `settings.local.json` never reaches a worktree and print the snippet to commit; Geneseed writes no tracked file. (#280)

## [4.3.0] — 2026-10-15

Minor: a performance agent, and Deletion Is Deliberate says what counts as recoverable.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating so installed harnesses carry the new agent and the amended law.

### Added
- **performance agent.** Measures where time is spent before it names a bottleneck, and answers "cannot measure" rather than guess. Read-only with a shell, so it can run benchmarks and profilers; it reports and leaves the fix to the developer. Dispatched on a reported slowdown, a change on a hot path, or as a council seat. Registered as experimental.

### Changed
- **Deletion Is Deliberate** defines recoverable: deleting work committed and pushed to a branch runs freely; deleting uncommitted, unpushed or untracked work asks. History-rewriting git verbs (force-push, `reset --hard`, `clean -f`) stay gated.

## [4.2.0] — 2026-10-14

Minor: the web console's Overview becomes a control panel over every installed harness, rebuild, prune and uninstall keep owned files you edited, and skill and subagent calls are counted.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating to wire the usage counter and record the per-file hashes that edit detection reads. An install built before 4.2.0 has no hashes, so until it is rebuilt its owned files are treated as before.
- Run `geneseed web restart` to load the new console.

### Added
- **The Overview as a control panel.** The default Overview lists every installed harness on the machine: whether it matches its source, hand edits, its always-on cost against the root-file ceiling, its build time, and Rebuild when it is behind or edited. Below that: what needs attention, then charts of always-on cost by part, which skills and agents fire over 30 days, and gate asks per rule. Hosts with nothing installed are not listed; installing stays on the Installs page. The four older views are still in the Appearance palette. New read endpoints: `GET /api/fleet` (each install with its own sync verdict and always-on cost), `GET /api/usage`, `GET /api/gates` and `GET /api/update`.
- **Update check.** The console shows "*x.y.z* available" with an Update button only when npm has a release newer than the running source, and "update check unavailable" when the check failed. It asks `registry.npmjs.org` at most once a day (once an hour after a failure, with a 3-second timeout). `GENESEED_NO_UPDATE_CHECK` turns it off.
- **Usage counting.** Every Skill or subagent call appends one `{day, kind, name}` line to the install's `notebook/usage.jsonl`. It records counts only, never the prompt, arguments or paths, and adds no process and no model tokens. It is on by default. `GENESEED_NO_USAGE` or a `.usage-off` file in the install turns it off. On Claude Code and OpenClaude it is a new `Skill|Agent|Task` hook group with no `onFailure: block`, so a counter can never stop a skill. On Bob, skill detection is best-effort. Lines older than 90 days are pruned.

### Changed
- **Rebuild, prune and uninstall keep owned files you edited.** The manifest now records a hash of every owned file. A rebuild leaves an owned file you edited in place and tells you to delete it if you want Geneseed's copy back, and a prune does not remove it. Uninstall leaves it too, completes around it, and names it; `geneseed uninstall --force` deletes it anyway. The console's Remove does the same and names the files it kept. The hash ignores CRLF vs LF, so a checkout with the other OS's line endings does not count as an edit.
- **review**: when a spec exists and the diff spans more than a few files, the spec-fidelity pass runs in its own subagent, given only the diff and the spec. The smell baseline gains message chains and refused bequest.
- **security-audit**: a finding stands only once it is traced from an attacker-controlled source to an unguarded sink through the real callers. Until then it stays a lead. The skill also names three shortcuts that produce false positives.
- **wayfinder**: each decision ticket has a type (research, prototype, grilling or task) that says how it gets resolved. Research tickets run in parallel when the map is charted, a ticket worked with the user resolves only in that live exchange, and a sweep that finds nothing unclear produces no map.
- **develop** names three test anti-patterns: implementation-coupled, tautological and horizontal slicing.
- Nine registry entities move from experimental to approved: researcher, git-history, dependencies, security-audit, worktree, token-report, explain-changes, rule and skill-forge.
- `doctor` checks that the host matrix and the enforcement table have exactly one column per host.

### Fixed
- A prune no longer follows a manifest path outside the install. A per-repo manifest entry such as `../victim.txt` could delete a file outside the install on re-emit. Prune now applies the same containment check as uninstall.
- An emit never writes through a symlink planted at an owned path. This covers every path an emit writes, including `rules/geneseed.md`, `.gitignore`, the OpenCode global `AGENT.md` and the version marker.

### Removed

- The `herdr` skill. Orca now covers multi-pane and multi-agent work, so a skill limited to a herdr pane only added to the catalogue. It joins `RETIRED_SKILL_IDS`, so an install that excluded it still rebuilds. Skills: 47 → 46.

## [4.1.0] — 2026-10-13

Minor: the planning, review, debugging and multi-agent skills take the lessons of Superpowers 7.0, and the host canary.

### Changed
- **brainstorm** asks which build choices (platform, language, key libraries) you want to own; one the agent makes goes in the decision list as its own call. It sizes the work: a quick task is just done, a small change keeps the confirmed list in chat as its spec, and only a project gets a spec file. A fresh subagent then reads that spec as the person who will build it and asks what they would have to guess, replacing the agent rereading its own spec.
- **plan**: a step records decisions (files, signatures, the spec's values, the test, the check command), not code. A step is marked done only once its check has run green, with the command on the line. A decision taken without asking gets a `Ruling:` line that is reported at the end, and the mid-run "stop for review" clause is gone. The plan file names its task and its spec, and the spec wins a conflict.
- **debug**: compare against the nearest working twin, trace a bad value back to where it was born, cite evidence as `file:line`, and probe a secret's presence, never its value. The CI branch diffs against the last green run first and replaces guessed sleeps with bounded waits.
- **Code review**: where the spec says nothing, a crash, hang or data loss on an input it implies is still blocking. Findings end with a *Set aside* list the caller rules on, and `ship` rules on it before pushing. The base is `origin/<default branch>` after a fetch. The reviewer never moves HEAD and never dispatches another reviewer.
- **pipeline / parallel-agents**: the developer↔tester loop gets two repair rounds, then one fresh developer, then stops (it allowed five, against `bound-the-loop`). An ambiguity is decided and recorded rather than stalling, small edits of one kind run as one unit, no dispatched agent dispatches its own, and an empty diff counts as a failure. `worktree` never forces a refused removal.
- The `cover-and-verify` doctrine and `develop` run the whole suite once at the end and name every failure, including ones the change did not cause; per step, only the affected tests still run.

### Fixed
- The daydream skill's cost line showed a mangled price on Claude Code, which replaces a dollar sign followed by a digit with the skill's arguments.
- On OpenCode 2, the Activity view now names each tool call. OpenCode 2 sends a tool's name only when its input starts streaming, not with the call itself, so every tool card read "undefined".

### Added
- A host canary, `node tests/host_canary.mjs`. It installs the real OpenCode 1, OpenCode 2, Claude Code and OpenClaude from npm and points each at a throwaway home holding the Geneseed install. It fails when a host refuses one of our OpenCode plugins, reports one of our Claude settings as invalid, or never runs our session-start hook. It never calls a model and needs no account. It runs in CI every Monday against the latest releases and on every pull request that changes what Geneseed installs, so the next host release that breaks the contract is caught within a week rather than by a user. IBM Bob is not covered, because Bob Shell is not published on npm.

## [4.0.2] — 2026-10-12

Patch: none of the OpenCode plugins loaded on OpenCode 2, and MCP is read-only.

### Fixed
- The seven OpenCode plugins now load on OpenCode 2. OpenCode 2 rewrote the plugin API and refused every Geneseed plugin with *"Plugin must export a default definition with an id and an effect or setup function"*. It skipped them without crashing, so the context load, learn, notify, ponytail, activity and the `workflow` tool were all gone, and the guard's safety gates were silently off. Each plugin now carries both APIs in one file and works on OpenCode 1.3.4 or newer and on OpenCode 2. Plugins no longer load on OpenCode older than 1.3.4. On OpenCode 2 a guard block shows up as a failed tool call that gives the reason, and the Activity view shows no todo list or files-touched count, because OpenCode 2 sends no event for either. Run `geneseed rebuild-all` after updating to install the new plugin files.

### Changed
- MCP is read-only in the web console and in `geneseed mcp`. Each active install lists only the servers its config already holds, enabled or disabled, with its config path and an **Open folder** button. The **Add** button, the on/off switch and the three built-in presets are gone. Which servers to wire depends on you and on your host, so you edit the config yourself; [MCP servers](docs/guides/mcp.md) still has the blocks for MarkItDown, GitLab and Filesystem. Geneseed no longer writes any MCP config, and the `POST /api/mcp` endpoint is removed.

## [4.0.1] — 2026-10-12

Patch: the web console could not tell apart two project installs of the same host (#244).

### Fixed
- Two project installs of one host (two repos on Bob, say) are now separate rows in the web console. Both used to get the id `bob:project`, so the Installs table showed both as selected and the topbar harness selector always switched back to the first. The id now carries the install root, and the selector names a project install by its folder. All four hosts had the bug and all four are covered by a test. Nothing is re-emitted; run `geneseed web restart` after updating.

## [4.0.0] — 2026-10-11

Major: a host-compatibility pass against the current IBM Bob, Claude Code, OpenCode and OpenClaude docs (#240), the host opportunities and a root-scan guard (#241), and author notes kept out of what the agent reads (#242). It is a major because three behaviours change visibly: Claude Code gates now block when they cannot run, OpenCode no longer falls back to `~/.claude/CLAUDE.md`, and the silent *process 8* migration is gone.

### Upgrade notes
- Run `geneseed rebuild-all` once after updating: nothing on a machine changes until an install is re-emitted.
- An install built before the comms pack (3.7.0) is now skipped by `rebuild-all`, `migrate` and `upgrade`; run `geneseed setup` for it.
- If a Claude Code session suddenly refuses every Bash or Write call, the machine-wide hook shim is missing or stale: run `! geneseed rebuild-all` (see docs/reference/troubleshoot-hooks.md).

### Added
- A Claude Code plugin marketplace: `/plugin marketplace add Arylmera/Geneseed`, then `/plugin install geneseed@geneseed`. The plugin carries one skill, `/geneseed:setup`, which asks for scope and theme and runs the published CLI (`npm install -g geneseed`, `geneseed build --emit claude-global` or `--emit claude`). It carries no harness of its own, so nothing in it can drift from the build.
- Bob gets `/`-commands: each skill alias and each user-only skill is a `.bob/commands/<name>.md`, and a user-only skill writes no SKILL.md on Bob, so the model cannot start it there.
- OpenCode hides user-only skills from the model: each one gets a `permission.skill` deny in `opencode.json`, and `/name` still runs it. Geneseed records the denies it writes in its manifest (`skill_denies`); a rebuild removes a recorded deny once the skill is no longer user-only, and uninstall takes the recorded ones back. A deny you set yourself, even on a Geneseed skill, is never touched.
- A root-scan check in the shell gate: a recursive scan whose argument is a whole filesystem root (`find /`, `du -sh /`, `grep -r foo /`, `rg x C:\`, `Get-ChildItem C:\ -Recurse`) now asks on Claude Code and OpenClaude and is refused on Bob and by the OpenCode guard plugin, citing *Commands Must Return* (ops 2), which gains a sentence saying so in both halves. In Git Bash `/` mounts every drive and share: a `find / … | head -5` ran for 3.5 hours on 2026-10-10. A deeper path, `ls /` without `-R`, a quoted argument, a comment, and the remote half of an `ssh` command pass. It runs inside `git-gate`/`tool-gate`, so no emitted hook command changes. Separators inside quotes and heredoc bodies are data, so a commit message that names such a scan is not one.
- A dedicated author-note prefix: an HTML comment in `src/` whose body starts with `note:` (`<!-- note: ... -->`, single or multi-line) is stripped before any render sees it — `resolveRuleIds` in `js/build/source.mjs` is the one function every text file threads through (and `parseBrick` in `js/loop/catalog.mjs` calls the same `stripAuthorNotes` directly, since a brick body is handed to the model raw and never goes through `resolveRuleIds` at all), so the strip covers the carrier, the on-disk `laws/`/`doctrines/` copies, every skill, and every brick alike. A comment shown only as a literal example — inside a fenced code block or an inline code span — is left un-stripped, via `blankCodeSpans` (`js/lib/text.mjs`, shared with the doctor arm below so the two can never disagree about what counts as "shown as an example"). Maintainer-only prose that used to ship verbatim (`src/laws/universal.md`'s "Amend BOTH halves", `src/skills/herdr.md`'s "Authoring note") is migrated to the prefix and no longer reaches the agent; the full carrier gains ~176 characters of headroom against its ceiling (unchanged, not lowered), lean is unaffected. `js/inspect/checks-authoring.mjs`'s new `authorNoteProblems` (wired into `doctor --all`) flags any other bare HTML comment in `src/` that is not the `note:` prefix and not a known functional marker (`LEAN:`/`CATALOG:`/`INCLUDE:`, `invocation: user`, `aliases:`, `webfetch: allow`, `harness:` followed by one or more of OpenCode/Claude Code/OpenClaude/Bob's ids, `bash: allow`), the same fence/code-span exemption applied, and separately refuses a `note:` comment whose own prose quotes a literal `<!--`/`-->` — HTML comments do not nest, so such a comment closes at its own inner marker and leaks the rest as live text (the landmine `src/skills/_template.md` hit once, fixed there by rewording the example to prose).

### Changed
- Claude Code gates now block the tool call when the gate itself fails: `git-gate` and `rule-gate` carry `onFailure: "block"`, so a dead or missing shim, a gate process that crashes or a timeout refuses every Bash, PowerShell, Write, Edit and NotebookEdit call instead of letting it through. This needs Claude Code v2.1.295 or later; whether an older version ignores the key or rejects the settings file is unverified. `doctor` and `status` now report a deleted shim. To recover from inside a blocked session, see [Troubleshoot hooks](docs/reference/troubleshoot-hooks.md). OpenClaude and Bob are unchanged.

### Removed
- The automatic *process 8* migration. An install built before the comms pack (3.7.0, 2026-09-27) used to be silently rewritten on every rebuild: `doctrinesOfDir` added `comms` so the codes rule it carried inside `process` was not lost, and `excludedRulesOfDir` re-addressed any `process 7`/`process 8` exclusion. Both relied on sniffing `process 8` in the rendered carrier, which breaks the day the process pack ever regains an eighth rule for an unrelated reason — it would then fire on a current install and rewrite data nobody asked rewritten. 4.0.0 removes the rewrite: a pre-comms carrier is now read exactly as written, and reading it (`doctor`, `diff`, `status`, `uninstall`) prints a warning on stderr instead, once per process. `rebuild-all` (and `upgrade`, which shells into it) now **skips** a pre-comms install entirely rather than re-emitting it — re-emitting would have written a fresh carrier that still drops `comms` and still carries unaddressed `process 7`/`process 8` exclusions, except now permanently, with no `process 8` text left for anything to ever catch again. **Upgrading:** if your install predates 3.7.0 and still names `process 8` in its carrier, run `geneseed setup` for it — `rebuild-all`/`upgrade` will skip it and name it in their summary until you do.

### Fixed
- Bob gates read Bob's own payload (`{event, tool, input}`); they used to read only `tool_input`, so on Bob no gate ever fired. Bob also scans `apply_diff` and `search_and_replace` bodies.
- The Claude Code and OpenClaude git gate also matches the PowerShell tool (`Bash|PowerShell`); on Windows a destructive git command run through PowerShell used to pass unchecked. Read-only agents deny PowerShell too.
- A hook argv error never exits 2: a stale machine-wide shim handed a newer flag used to block every tool call.
- Windows without Git Bash: Claude Code runs hooks under PowerShell, where the emitted command was a parse error. The emit now detects Git Bash and writes a PowerShell form when it is absent; `doctor` and `status` warn when the machine changes after the emit.
- `CLAUDE_CONFIG_DIR` is honoured. A global hook stands down only for a live project install in `$CLAUDE_PROJECT_DIR` whose settings file still runs the same hook, never for a parent folder, another global install, a deactivated install or a manifest alone.
- The destructive-git gate also covers `clean --force`, `restore`, `push --delete` and `:branch`, `checkout -f`, `switch -f`, `stash drop/clear`, `worktree remove --force`, `reflog expire` and `gc --prune`, in the hook, the OpenCode guard and OpenCode's permissions.
- OpenCode: the guard checks every path an `apply_patch` touches (the only edit tool of gpt-* models) and scans written content for secrets; per-repo builds honour `--footprint lean`; plugins, workflows and themes are claimed on create, so a same-named user file survives emit and uninstall; a one-line managed `AGENTS.md` stops OpenCode loading the harness a second time through `~/.claude/CLAUDE.md`; a shadowed install under `OPENCODE_CONFIG_DIR` is reported. The dead `permission.ask` loop exemption is removed; pushes to `loop/*` are allowed by a static rule, and force, delete, an extra refspec and commits still ask.
- Settings are read back per host, so `rebuild-all`, `upgrade` and the console keep an OpenClaude per-repo install's theme, posture, packs and exclusions, also in a repo shared with another host.
- Uninstalling one host from a shared repo hands the root marker to the surviving host instead of deleting it; `migrate` reads the settings file the install really wired.
- `learn` cannot recurse through `claude -p`, reads nothing when `GENESEED_LLM` is unset, and returns at once on Bob, which sends no transcript.
- `learn` on `SubagentStop` reads the subagent's own transcript (`agent_transcript_path`); it used to distil a lesson from the main session's. When the transcript cannot be read, or lags behind the final turn, it falls back to or appends `last_assistant_message`.

## [3.20.0] — 2026-10-09

### Changed
- Loops repair twice before giving up: the test repair rings (`apply-test`, `fix-test`, `write-run`, `stabilise`) now allow two repairs instead of one, then the attempt is discarded for one fresh try, then the loop stops for you. The first revision carries most of the gain, but a second still lands fixes the first missed. Bound the Loop, the `apply` and `test` bricks and the loops concept page say two. Review rings are unchanged.
- The fallback to the old wiki manifest name (`wiki.jsonc`) stays for now, against the 3.18.0 note that it would go in the next release: nothing yet reports an install that missed the rename, so removing it could drop a wiki in silence.

## [3.19.0] — 2026-10-09

### Added
- Doctrine comms 3, Declare the Judgment Calls: after non-trivial work the agent lists the choices it made alone where a reasonable alternative existed, with the alternative set aside and whether it is cheaply reversible, riskiest first (data, security, production, public interfaces). Only genuine forks count, trivial work owes an empty list, and it never covers a call Echo the Intent says to ask about first. Reviewers read where the agent guessed instead of everything, or nothing. The idea is Victor Rentea's (Devoxx BE 2026, "Responsibly Dimming the Lights in the Software Factory"). It is in the toggleable comms pack, not a law, per DESIGN.md Decision 7; the full-footprint size ceiling rises by 205 characters for it. `explain-changes` now lists these calls among its risks.
- Reviews apply the nearest `REVIEW.md`: a repo states how its code is judged in a file read only at review time, so the coding context stays lean. The file closest to each changed file wins (folder, then root, then `CODING_STANDARDS.md` / `CONTRIBUTING.md`, then Geneseed's defaults, format included), and it never lifts a law. `geneseed-code-review` and the reviewer agent load it, `ship` runs a review before opening a pull request and stops on a blocking finding, and `review-response` is the only skill that writes it, on your word. One sentence in the always-on core makes host built-in reviews apply it too.
- `geneseed-code-review` flags architecture drift: when `docs/architecture.md` draws C4 and a diff adds, removes or rewires a container without touching the diagram, it raises a non-blocking issue pointing at `document-project`.

### Changed
- `roast-me` now attacks your own ask, plan, idea or writing, premise first, and no longer critiques code. Code and diffs, "roast my code" included, go to `geneseed-code-review`, which keeps its findings unsoftened when asked to roast.
- `daydream` and `react-view-transitions` are user-only: they answer `/daydream` and `/react-view-transitions`, but the agent no longer starts them on its own and their descriptions leave the always-on list.
- `parallel-agents` and `pipeline` name their boundary: independent units side by side versus a relay in one worktree where each agent builds on the previous one's output.

### Repository
Not in the package; how Geneseed itself is built and checked.
- The weekly scorecard run also scores the tree with `geneseed scorecard` and fails when any check differs from the upstream Python tool, so the port cannot drift in silence. The web CI job calls prettier and vitest directly, which the scorecard can see (95.3, 30 of 31 checks).
- README: the scorecard card sits above "Why Geneseed", the badge takes the upstream look, and the laws badge also counts doctrine rules.

## [3.18.0] — 2026-10-09

### Added
- `geneseed scorecard [path]` scores the repo a harness is installed in — its CI, tests and docs, not the harness files — with the AI Harness Scorecard's 31 checks and five weighted pillars, ported to JavaScript (no Python). It prints the grade, each pillar and every failing check with its fix, and always exits 0. `--json` gives the raw result; `--svg PATH` writes a grade-and-pillars card (light and dark) and prints the matching badge URL.
- Skills can carry side files: `src/skills/<name>/<file>.md` is emitted beside the skill's `SKILL.md` on every host and read only when the skill points at it. `debug` moves its CI section and `rule` its memory consolidation into side files, so each costs about 0.5k tokens less per use.

### Changed
- Fewer, sharper skills: 56 become 47. `dependencies` replaces `deps-audit` and `migrate`, `bruno` replaces `bruno-collection-generator` and `bruno-test-writer`, and `git-history` replaces `git-archaeology` and `git-rescue`. `document-project` absorbs `repo-map`, `codebase-design` absorbs `domain-modeling` (the glossary is now `GLOSSARY.md`, `CONTEXT.md` still read), `debug` absorbs `ci-fix`, `rule` absorbs `consolidate-memory`, and `geneseed` absorbs `opencode-theme`. Every old name still works as a user-only `/name` alias of its new home, and so does `/grill-me` for `brainstorm`; an old name in `--exclude-skills` excludes the skill that absorbed it. Excluding one half of a merged pair (say `deps-audit`) now excludes the whole merged skill (`dependencies`, which also covers `migrate`). Parts of brainstorm, codebase-design, debug, develop, prototype, ship, wayfinder, parallel-agents, rule and geneseed-code-review adapt ideas from Matt Pocock's skills (github.com/mattpocock/skills, MIT).
- The wiki manifest is now `geneseed-wiki.jsonc`, so a shared `.claude/` or `.opencode/` folder shows who owns it. The next build or upgrade renames an existing `wiki.jsonc` (or older `wiki.json`) to the new name with its contents untouched, and adds the new name to a `.gitignore` that listed the old one. Until then the hook, the OpenCode plugins and the web console still read `wiki.jsonc`; that fallback goes in the release after 3.18.0. `GENESEED_WIKI` is unchanged.
- `document-project` and the docs agent default to Markdown. AsciiDoc is used only when you ask for it or the project's docs are already `.adoc`; the skill no longer proposes a switch on its own.
- `upgrade` and `migrate` print the alias and retired-name notices that `rebuild-all` already printed. `codebase-design` now triggers on "where should the seam go".

### Removed
- The `tickets` skill, with no alias: `wayfinder` charts the decisions and hands execution to `plan`, sliced into thin end-to-end pieces. A `tickets` entry in `--exclude-skills` is dropped with a notice.

### Repository
Not in the package; how Geneseed itself is built and checked.
- `SECURITY.md`, `CODEOWNERS`, a PR template and a weekly advisory scorecard run; `ARCHITECTURE.md` and decision records under `docs/adr/`.
- CI: a blocking `npm audit --audit-level=high` job, Dependabot, conventional PR titles (commitlint), `tsc --noEmit` with `checkJs` over `js/` and `bin/` (`npm run typecheck`), coverage with `c8`, a `lychee` link check, and the doctor scorecard ratchet with the README card and badge.
- Tests: fast-check property tests on the settings parser, a `fuzz/` target that drives the hook gates through the real entry point, and a weekly Stryker run. The mutation matrix runs on Windows, where two of its rows are real defects, and installs its devDependencies first.
- ESLint bans `eval`, implied eval, `new Function` and thrown literals in product code. Toolchain and web dependencies bumped by Dependabot (`web/dist` rebuilt).

## [3.17.0] — 2026-10-08

### Added

- Docs in AsciiDoc. `document-project`, the docs agent and the `docs-update` brick detect a project's docs format: a `.md`-only tree stays Markdown, an `.adoc`-only tree stays AsciiDoc, a mix asks you, and a project with no docs defaults to AsciiDoc. The choice is recorded as `Docs format:` in `AGENTS.md`. AsciiDoc mode uses header attributes, `.adoc` names and `[source,mermaid]` diagrams that GitHub renders, and it finishes with an `asciidoctor --failure-level=WARN` lint (or an explicit SKIPPED). With no docs yet, `document-project` interviews you first. Agent-runtime files stay Markdown.
- C4 architecture diagrams in `document-project`. The audience you name sets the levels: L1 and L2 always, L3 only for containers you call complex, never L4. Diagrams are Mermaid `flowchart`s styled as C4 (typed nodes, `intent · protocol` edges, a title and a legend), redrawn only inside their own section. The `AGENTS.md` it writes sends a cross-container change to the L2 diagram first.
- The context hook and the OpenCode plugin pick up `.adoc` files wherever they pick up `.md`; `README.adoc` and `CONTRIBUTING.adoc` load eagerly.
- Protected checks. List the checks and tests your agent is judged by in `.geneseed/protected-checks.txt` at the repo root, one path per line, and a write to any of them asks you first on Claude Code, is blocked on Bob and refused on OpenCode, citing *External Gate*. A check the agent can edit is not a check. Nothing changes until a project adds the file. Shell edits are not seen, so keep running the checks in CI.

### Changed

- Loops repair once, then stop for you. The test repair rings of every shipped template (`apply-test`, `fix-test`, `write-run`, `stabilise`) are now `max: 1`: one repair, then the attempt is discarded for one fresh try, then the loop stops. A second revision makes code worse, not better — 0.82 correct after one revision, 0.673 after two ([arXiv 2607.24604](https://arxiv.org/abs/2607.24604)). A ring's `max` now binds its own repair edge even when a wider ring shares its nodes; before, `review-fix` (max 3) quietly let `apply-test` retry four times.
- The `test` brick runs checks in order — build gate, then every focused check (none hides another), then the full suite only when all passed — and lists each one as `PASS`, `FAIL`, `ERROR` or `SKIPPED (reason)`. Each failure is four lines: purpose, property, a one-line diagnostic, the rerun command.
- `error` is a reserved loop outcome: a check that crashed or was never wired stops the loop for a human instead of feeding a repair. A brick may declare it without an edge.
- Each `test` report replaces the earlier `test` notes, so a repair never reads findings about code that has since changed.
- Doctrine *Bound the Loop* says the same outside the loop engine: one repair, then a fresh attempt or a hand-back; only a verdict on the final artifact counts.

## [3.16.1] — 2026-10-07

### Fixed

- `geneseed upgrade` from a checkout older than the August rename of `bin/geneseed.mjs` to `bin/build-driver.mjs` no longer fails with `Cannot find module '…/bin/geneseed.mjs'` and `[E-BUILD]` after a successful pull and doctor gate. The old updater (and an old web daemon's build jobs) spawn the old path from the code they started with; `bin/geneseed.mjs` is back as a forwarder to the driver. If you already hit it, run `geneseed upgrade` again — it is up to date now and rebuilds with the new code.

## [3.16.0] — 2026-10-05

**Upgrading:** re-emit (`geneseed rebuild-all`) so the context hook stays under Claude Code's output cap. To drop skills you never use, rebuild an install with `--exclude-skills <name,…>` (see [Exclusions](docs/concepts/exclusions.md)).

### Added

- `--exclude-skills <name,…>` leaves skills you never use out of an install, on every host: their files, their catalogue rows and any OpenCode command that runs them. The install records the list on an `Excluded skills:` line, and `upgrade`, `rebuild-all`, `diff`, `setup` and the web console keep it. Unknown skills are refused, and so are the ten the harness links to by path. `status` shows `skills off: …`.

### Fixed

- The context hook (Claude Code, Bob, OpenClaude) now keeps its whole output under 9,000 characters. Claude Code shows the model only a preview of a hook output past ~10k, so a doc-heavy repo lost its context silently — this repo's was 25.6 KB, now 2.5 KB. Eager docs that do not fit are listed lazy with the reason; the lazy listing folds three or more docs in one folder into `dir/ — N docs` and ends in a count if it is still too long. The OpenCode plugin folds its project listing the same way.

## [3.15.0] — 2026-10-05

**Upgrading:** re-emit (`geneseed rebuild-all`) so OpenCode installs get the hardened plugins and
the corrected command layer; then `geneseed web restart` (and a hard reload).

### Security
- **OpenCode notify plugin** — a session title containing a typographic quote (`’`) could close
  the PowerShell string and run code; title and body now travel through environment variables,
  and the notifier no longer opens a visible console window.
- **OpenCode guard** — `rm -rf /*`, `rm -rf ~/*`, `rm -rf -- /` and `rm -r -f /` are blocked
  (only bare `rm -rf /`, which GNU rm already refuses, was caught before).
- **Memory names** — a model-written memory named `MEMORY`/`README`, or differing only in case
  from an existing fact, is refused instead of overwriting the index or another fact (Claude
  `learn` hook and OpenCode learn plugin); the console's delete endpoint compares the reserved
  names case-insensitively.
- **Web console** — POST requests are checked for Host and token before the body is read, and
  bodies over 1 MiB are refused; `/api/item/config/<name>` serves only the known config files.
- **No cwd lookups on Windows** — `git`, `java`, `taskkill` and `powershell` are resolved through
  PATH only, never the current directory, so a binary planted in an untrusted clone can't run.
- **`.geneseed-theme`** — a path-like marker value is refused instead of loading an arbitrary
  `.json` file as a theme.

### Fixed
- **`geneseed upgrade` kept your settings** — it re-rendered an OpenCode install with only its
  theme and emit, resetting footprint, posture, mode, doctrine packs and excluded rules to the
  defaults; it now reads the install's own values before pulling. The doctor rollback uses
  `reset --keep` (no longer discards edits made during the doctor run), a deleted upstream is
  reported instead of "already up to date", and `bootstrap` exits 1 when the update failed.
- OpenCode: `/code-review` is emitted again (the skill had been renamed); the command and
  orchestrator files no longer overwrite — and then uninstall — a file you already had; the
  learn plugin no longer exports non-functions; the context cache is per project; same-day
  workflow runs no longer collide, and kept worktrees live under `.geneseed/worktrees/`.
- `agent-overrides.json` values that are not plain strings or numbers are skipped with a warning
  instead of crashing the emit or injecting frontmatter; Claude-family hosts warn about the keys
  they ignore.
- In a repo with both `.opencode/` and `.claude/`, each install reads its own loop trust preset.
- Web console: Restart/update from a foreground `geneseed web` no longer orphans a daemon, the
  page reloads against the new server, shutdown/restart wait for running jobs, `web stop` no
  longer forgets a daemon that is still running, finished jobs are trimmed from memory, the Diff
  page explains project installs, and job polling survives a dropped request.
- `geneseed link` no longer deletes a `geneseed` it didn't create; the PATH check and quoting
  are exact.
- Exclusions follow one rule on every host: `..` and symlinks are resolved on both sides, so an
  entry spelled through a link excludes the real folder and `exclude remove` can take back any
  entry that excludes.
- `geneseed setup` no longer crashes when the deployed theme is one this checkout doesn't ship.

### Changed
- `uninstall` loads 14 modules instead of 43 (prompts moved to `js/lib/prompt.mjs`); `update`
  27 instead of 52; the web daemon 40 instead of 51.
- Web server split along its seams (`routes.mjs`, `catalog.mjs`, `state.mjs`, `user-files.mjs`),
  removing two import cycles; dead TUI helpers, undriven probe rows and stale comment pointers
  to the former Python suite removed.

## [3.14.0] — 2026-10-04

**Upgrading:** re-emit (`geneseed rebuild-all`) so installed hooks pick up the gate fixes and the
per-verb hook modules; then `geneseed web restart`.

### Security
- **Sealed Secrets gate** — `sk-ant-` keys containing `_` (base64url, most real keys) no longer
  slip past; `MultiEdit` (`edits[].new_string`) and `NotebookEdit` (`notebook_path`/`new_source`)
  are now scanned like `Write`/`Edit`.
- **Destructive-git gate** — catches `git push -f`, `git push origin +main`, `git reset -q --hard`
  and `git clean -d -f` (flags anywhere after the verb); `LAW_IV_BASH` mirrors it.
- **Memory names** — a model-written memory `name:` that is not a plain slug is refused instead
  of becoming a path outside the memory dir (Claude `learn` hook and the OpenCode learn plugin).
- **Uninstall** — manifest paths are contained to the install dir before unlinking (as deactivate
  already did); empty-directory pruning stops at the base.

### Fixed
- `--exclude-rules` is carried through every re-render: `geneseed diff` no longer reports drift on
  an install with excluded rules, console Restore and `geneseed migrate` no longer re-admit them,
  and `validate` honours every render axis. Unknown ids in `harness.config.json` now warn and are
  dropped instead of breaking every later rebuild.
- Claude `settings.json` that is not a JSON object, or unreadable, is refused instead of
  overwritten; every JSON config write is atomic.
- Loop: a malformed `record --card` is refused before it can wedge the loop; `check` resolves
  bricks from the git root; `next` no longer rewrites `LOOP.md`; a clean tree is recognised.
- Console: the Docs host selector follows the deployed install instead of sticking to OpenCode;
  the About page shows the installed and source fingerprints; the outline strips inline markdown.
- `theme --transparent-only` names the file it wrote; `validate --help` prints its own usage.
- Doctor's module-map check keys by folder, so twin module names can no longer hide a missing row.
- `learn` reports on stderr when it cannot start the model CLI.

### Changed
- The hook binary loads one verb's module per call (`hooks.mjs` gates, `hooks-context.mjs`,
  `hooks-learn.mjs`): gate cold import ~16 → ~10 ms, on every tool call. The memory-file helpers
  live in the no-spawn `memory-files.mjs`, so the CLI no longer reaches `child_process`.
- Internal splits: `js/hosts/shim.mjs`, `js/build/args.mjs`, `checks-constitution.mjs`,
  `checks-counts.mjs`; one JSON-object reader and one `CLAUDE_STYLE` host list; dead code and
  Python-era comments removed.

## [3.13.0] — 2026-10-04

**Upgrading:** re-emit (`geneseed rebuild-all`) so the installed `loop` skill knows the new
templates, human gates and note files; then `geneseed web restart` (and a hard reload) for the
new Loops and Docs pages.

### Added
- **Template `category`** — `architecture`, `tests`, `development`, `refactoring` or `day-to-day`;
  every shipped template carries one, and the console's Loops page groups templates by it.
- **Five loop templates** — `tdd` (plan, then write each failing test before the code that passes
  it), `legacy-tests` (pin undocumented behaviour with characterization tests, mutation-checked,
  production code untouched), `legacy-refactor` (pin current behaviour once, then refactor behind
  that net), `deps-upgrade` (upgrade one package or group per iteration, breaking changes read
  before the bump, lockfiles excluded from the deletion count so their churn doesn't force a
  blocking score), and `ci-repair` (triage the current commit's failing CI checks and fix one
  code failure per iteration).
- **Five bricks** backing the templates above — `red-test`, `characterize`, `mutation-check`
  (reports `unavailable` rather than a silent `pass` when no mutation tool is on the stack),
  `upgrade-scout`, `ci-triage` (reports `done` rather than green when CI has no run for HEAD).
- **`geneseed loop record --note` / `--note-file`** — carries a `read` brick's finding (a plan, a
  review finding, a mutation gap, a CI classification) into `LOOP.md`'s notes so it survives into
  the next brick and the next iteration; `--note-file` for anything multi-line or that mentions
  `git commit`/`push`, which a shell argument can't carry safely.
- **Console: Loops › Active tab** — every loop `geneseed loop init` has launched, discovered via a
  new **loop registry** (`$XDG_CONFIG_HOME/geneseed/loops.json`, identity only — `LOOP.md` stays
  the source of state) instead of a worktree scan. `GET /api/loops/active` reports each loop's
  branch, status, iteration, current node and preset; a card per loop, an `awaiting` loop
  highlighted with what it's waiting on (answered in the agent's session, never the page),
  finished loops kept muted for 7 days. Selecting a card draws its ring with the current node and
  its iteration history. A per-loop preset picker (`POST /api/loops/preset`) rewrites `LOOP.md`'s
  `preset`, applying from the next score on — the tab's only write; no `decide` and no relaunch
  from the page. Only loops launched on this version or later are registered.

- **Seven more loop templates** — `architecture-decision` (one ADR per decision, challenged by a
  skeptic brick, reviewed by the user), `enforce-architecture-rule` (encode a rule as a test with
  an allowlist of today's violations, fix one violation per iteration), `update-contract` (expand,
  migrate one consumer per iteration, contract, with contract files gated for a human by default),
  `spec-first-feature` (write the spec first, build one task per iteration, closed by an
  independent `done-check`), `api-endpoint` (plan, apply, test, a Bruno request and a security
  review per endpoint), `remove-dead-code` (confirm green, delete one coherent unused group per
  iteration, deletions scored soft) and `fix-flaky-tests` (confirm by repeated runs, fix the root
  cause per iteration, never a retry or a sleep).
- **Nine bricks** backing the templates above — `adr-draft`, `adr-challenge`, `fitness-define`,
  `migration-plan`, `spec`, `done-check`, `compat-check`, `flake-repro`, `flake-check`.
- **Human gates** — a brick's frontmatter can carry `gate: human` (optionally `gateOn:
  <outcomes>`), holding its transition for a person regardless of preset or score. `geneseed loop
  decide --verdict ok|no|amend` answers it: `ok` follows the reported outcome (a held failure
  still stops), `no` stops the loop, `amend` re-runs the brick with a note and restarts its ring
  budget, capped at 3 amends per brick per iteration. A passed gate is named under the closing
  commit's new `Loop-Gates` trailer. In the console, a gated brick carries a person badge on the
  loop ring ("Human gate", or "Human gate on pass") and a "human gate" tag in its rows, and the
  Active section shows a gated loop as `Awaiting gate at <node>`.
- **Template `contracts` and `ignoreDeletions` globs** — `contracts` names interface/schema files
  that always escalate a touching iteration to at least the `api` risk weight; copied from the
  template at `loop init`, extendable with `--contracts` or by hand in `LOOP.md`.
  `ignoreDeletions` excludes matched files from the >20-deleted-lines escalation only — the write
  set still applies to them.
- **`rules` on every node** — a template may carry `rules`, a list of one-line instructions
  (`loop check` refuses anything else); `geneseed loop next` hands them to every brick it runs,
  not only the iteration head, so a template-wide proviso is visible everywhere, including to
  `review`. `description` stays the catalogue blurb and is never sent as rules. The shipped
  templates' instructions moved out of their descriptions into `rules`.
- **A guide to running a loop** — `docs/guides/run-a-loop.md`, `loop-running.md` and
  `loop-finish.md`: what you need, how to ask, which template for which job, the trust preset,
  answering a blocking score or a human gate, watching, stopping, merging, driving the engine by
  hand, and a symptom table.
- **Console: rendered brick view** — the Loops page's Bricks reader renders a brick's body as
  markdown under its facts (effect, outcomes, gate), with the raw source one click away.

### Changed
- **Categories nest under the selected rail entry** — on the Library (skill types), Docs
  (sections) and Loops (template categories, brick origins, run statuses) pages, a selected
  entry's categories open in the rail beneath it, with counts and a share bar, replacing the
  full-width banner above the page.
- **The Docs selector names all four hosts** — OpenCode, Claude Code, OpenClaude and IBM Bob. A
  page or inline block tagged with a family still shows to every host in it; a page can now name
  several hosts (`harness: ["claude", "openclaude"]`), so Bob no longer sees the Claude Code /
  OpenClaude machine page.
- **Docs in the Library layout** — the console's Docs tab is a rail of parts (Understand, Guides,
  Concepts, Reference), a filterable list grouped by section, and a reader with a breadcrumb,
  the page's outline and Previous / Next within its section. Pages carry a new `section` and
  `description` in their frontmatter.
- **Long doc pages split into short ones**, each a section of its part: the install guide (one
  page per host, from a clone, without the wizard), what lands on your machine (one page per
  host, taking it back out), troubleshooting (installing, hooks, updating, doctor, web console),
  the OpenCode plugins (one page per plugin), loops (templates, bricks, notes and rules, risk,
  human gates, contracts, the loop branch) and the run-a-loop guide. The `geneseed loop` actions
  table moved to Reference. Then the rest of the long ones: choose your setup (voice and working
  style · doctrine packs and single rules · footprint, loop trust and changing later), MCP servers
  (a hub, one page per preset, reading non-markdown docs; the won't-connect checklist moved to
  Troubleshooting), hooks (the hooks · gates, settings and the shim), environment variables (the
  context and memory ones on their own page; plugin switches live on each plugin's page), the
  host capability matrix, and which loop template. Every first page keeps its old address.
- **The Understand track has more pages** — what lands on your machine is now one page per host
  plus taking it back out, so a returning reader's "New here?" progress shows the new steps
  as unread.
- **Console Loops page in the Library layout** — a rail (Templates · Bricks · Active, with
  counts) replaces the tabs; each section is a filterable list grouped like the Library's
  (templates by `category`, bricks by origin, active loops by status, awaiting first) beside a
  detail pane: the ring, the template's `rules`, and its bricks as compact rows that a click on a
  ring node highlights. Inner-ring nodes no longer overlap (`api-endpoint`).
- **`feature`** now closes through an independent `done-check` — it maps every requirement to a
  passing test before `$close` instead of trusting the iterations that already ran.
- **`deps-upgrade`** marks lockfiles with `ignoreDeletions` instead of a lowered `delete` weight,
  so lockfile churn stays out of the deletion count without lowering the weight for any other
  deletion in the same iteration.
- **Write-set entries accept globs** when they have at least one literal path segment (a tool's
  generated store, say); a wildcard-only entry (`**`, `**/*.java`) still matches nothing rather
  than declaring the whole repo writable.

### Fixed
- **Skill and agent descriptions follow the skill-authoring rules** — no trigger sentence is cut
  mid-way in any theme, and no description carries XML-like tags (#179).
- **The install page no longer scrolls on open** — the reader's own host is lit (its link on the
  Install page, its scope's heading on the OpenCode page) without moving the page.
- The bricks README link on the loops page pointed at a repository that does not exist; the
  console's wiki button opened a docs page that does not exist.
- A read-setup brick's plan or review findings no longer vanish between steps — `record --note`
  / `--note-file` writes them into `LOOP.md`'s notes instead of leaving them in the brick's own,
  discarded context.

## [3.12.0] — 2026-10-03

**Upgrading:** re-emit after installing (`geneseed rebuild-all`) to get the `loop` and
`brick-forge` skills, the loop-branch git-gate rule and the amended consent doctrine; then
`geneseed web restart` for the Loops page.

### Added
- **Loops** — work a requirement in small validated iterations on a `loop/*` branch. A loop is a
  graph of reusable **bricks** (13 shipped in `src/bricks/`; templates `bugfix`, `refactor`,
  `feature` in `src/loops/`), or a graph the model composes from the catalogue. Your own bricks
  live in `$XDG_CONFIG_HOME/geneseed/` or a repo's `.geneseed/`, and override shipped ones by name.
- **`geneseed loop check|init|next|score|record|decide`** — a deterministic state machine: the
  model only reports outcomes. Each iteration's risk is the max of its declared actions' weights,
  re-scored on the real diff before commit; `LOOP.md` holds the state and every iteration commit
  carries `Loop-*` trailers. Ceilings: 20 iterations, 2 empty diffs, one re-split of an exhausted
  inner ring.
- **`--trust prudent|balanced|aggressive`** build axis (default balanced, also in the console's
  install form) — how much a loop may do before it stops: silent (trailers only), soft (listed for
  review at the end), or blocking (the run ends and `geneseed loop decide` resumes it).
- **`loop` and `brick-forge` skills.**
- **Console: Loops page** — templates drawn as rings (inner rings for apply ⇄ test and review ⇄
  fix, a gate before the first code-changing step), every brick with its source and origin, and
  catalogue problems.
- **Documentation for loops** (`docs/concepts/loops.md`): bricks, templates and the three
  origins, the trust presets and the three validation levels, `LOOP.md` and its trailers, the
  `loop/*` branch exemption and why merging always asks, and the `geneseed loop` actions table.
  Cross-linked from `foreman-mode.md`; `glossary.md` gains `brick`, `iteration`, `loop` and
  `trust preset`.

### Changed
- **Consent Before Push**: a launched loop's batch covers commit and push on its own `loop/*`
  branch, in a fixed set of command forms (`git commit -F <file>`, `git push <remote> HEAD:<loop
  branch>`); anything else asks, the final commit asks, and merging never belongs to the batch.
  Enforced by the git gate on Claude Code, Bob and OpenClaude, and by `geneseed-guard` on OpenCode.

### Fixed
- **`geneseed web stop|restart|status --port N`** act on that port only; a stop aimed at a test
  instance no longer shuts down the console recorded on another port (#175).

## [3.11.0] — 2026-10-03

**Upgrading:** re-emit after installing (`geneseed rebuild-all`) — it also repairs a dead hook
shim and restarts a console left running on old code.

### Added
- **`learn-mode` skill** (user-invoked): you design at checkpoints, the agent writes only what an
  answered checkpoint approved. State lives in `.geneseed/learn.md`, anchored by two lines in
  `AGENT.md`'s Mode section; no hook changes. Inspired by nykooi1/vibe-wise (MIT), rewritten.
- **One-step installers** — `install` / `install.cmd` / `install.command` check Node ≥ 22.3 and
  git with per-OS hints (they never install anything), then run setup and offer the web console.
- **Setup lists the tools it can install into** — OpenCode, Claude Code, IBM Bob and OpenClaude,
  each found on PATH or shown with its install link — and asks before going on when none is present.

### Changed
- **The documentation is one tree, read on GitHub and in the console.** `docs/understand/`,
  `docs/guides/`, `docs/concepts/` and `docs/reference/` replace `docs/web/`, `SETUP.md`,
  `QUICKSTART.md` and `docs/wiki.md`; `docs/README.md` is the index. Install paths, every
  configuration knob and MCP setup now live in `docs/guides/`; environment variables and
  troubleshooting (organised by symptom) in `docs/reference/`. Every page was audited against
  the code first, and a dozen wrong or stale claims were corrected on the way.
- **New: Understand**, four pages for developers new to agent harnesses — what a harness is,
  what lands on your machine (per host: every file and hook, what it does, what it costs, how to
  turn it off), a day with it, and what is enforced versus only asked.
- **Console Docs tab**: a three-column handbook with an "on this page" margin and glossary cards
  for the terms a page uses; Understand renders as a step-by-step track with progress; "what
  lands on your machine" is an interactive map; the Overview offers a dismissible "New here?"
  card. Relative `.md` links work in both places.
- **The glossary** is a markdown table (`docs/reference/glossary.md`) with a developer analogy
  per term, so GitHub readers get it too.

### Fixed
- **Docs no longer claim a foreman pipeline merges on its own.** It hands back an uncommitted
  worktree; the session re-runs the proof and merges only once you accept. The Claude hooks page
  no longer says dropping the process pack loses the git gate — destructive git is still refused.
- The console's CLI reference printed every command as `harness <verb>`; it says `geneseed`.
- The `pipeline` skill said the parent merges on the crew's own proof without re-verifying; it
  re-runs the proof and merges only once you accept, as foreman mode always said.
- **Dead hooks are said out loud.** When the machine's hook shim points at a folder that no
  longer exists, every Claude Code, Bob and OpenClaude hook is silently off. Every `geneseed`
  command now warns about it on stderr (`GENESEED_NO_SHIM_CHECK=1` silences it), and the `gates`
  row of `geneseed status` reads `DEAD` instead of `armed`. `geneseed rebuild-all` repairs it.
- **Scratch installs stay out of the install list.** Installs built under the OS temp folder
  (agent scratchpads, throwaway tests) are no longer registered, and existing ones are dropped,
  so `rebuild-all` and `status` only cover real installs.
- **A console running old code says so.** After an upgrade replaced the console's files, a
  still-running console served a page that could not load. `geneseed web status` and a banner on
  the console now say when it is out of date, the banner restarts it, and `rebuild-all`
  restarts a stale console by itself.
- **An old Node gets one sentence.** Below Node 22.3 every Geneseed command — including `npx`,
  a global npm install and the hooks — says which Node it needs instead of crashing with a
  stack trace.
- **The end of setup tells the truth for every host.** It names the file each tool really loads
  and where it is, the hooks wired for Claude Code, Bob and OpenClaude, whether memory learning
  is on, the right tool to restart, and where to read what was installed. A successful Claude
  Code install no longer ends on "expected AGENT.md … but it is not there".

## [3.10.0] — 2026-10-01

**Upgrading:** re-emit after installing (`geneseed rebuild-all`). A Copilot install is no longer
maintained: `geneseed uninstall` it before upgrading, or leave its files as they are — nothing
re-emits them any more. Breaking for Copilot users only; every other host gains features.

### Removed
- **GitHub Copilot is no longer a host** — dropped for lack of support and of cross-tool
  support. `--emit copilot` / `--emit copilot-global`, the `--host copilot` hook dialect, the
  Copilot agent dialect, its MCP target, the setup and web-console options and
  `adapters/copilot/` are gone. Geneseed now emits for OpenCode, Claude Code, Bob and
  OpenClaude, plus the plain `AGENT.md` bundle (#166).

### Fixed
- **The session files reach the session.** The root file names `user-rules.md`, `PROFILE.md`,
  the Memory and Notebook indexes, `wiki.jsonc` and `context.json` for session start, but on a
  Claude-shaped install (Claude Code, Bob, OpenClaude) the context hook only looked at the repo
  root — so none of them were ever injected, and the root told the model they sit "beside this
  file", where they are not. The hook and the OpenCode context plugin now inject them from the
  install's own folder as a `SESSION FILES` block, skipping any file still at its seed; the root
  gives each host's real path; Claude-shaped installs now seed `context.json`; and the OpenCode
  plugin finds `wiki.jsonc` on a project install (#167).
- **Bob folder skills know where they live.** Bob hands a skill's text without its directory, so
  a folder skill's `<this-skill-directory>/…` paths were unresolvable; the Bob emit now writes the
  real path. `daydream` gained its missing frontmatter, `react-view-transitions` is named after
  its folder, and `doctor` checks every folder skill's `name`/`description` (#164).

### Changed
- **A lighter lean root.** Restated prose is full-footprint only: the laws, Ethos, doctrine,
  posture and mode intros, §3's dispatch envelope and council roster (they live in the
  parallel-agents and council skills), §10 Scripts, and the folder-skill list on hosts that list
  skills natively. The lean Claude root drops from ~33k to ~29k characters (#165).

## [3.9.0] — 2026-09-30

**Upgrading:** re-emit after installing. Laws IX and XI are gone and Echo the Intent is now
**Law IX**: a note, memory or commit that says "Law IX" or "Law XI" from before this release
means the retired External Gate (now a rigor rule) or Absence Is a Claim (folded into Verify
Before Asserting). Nothing in the harness cites a rule by number any more.

### Changed
- **Stable rule ids.** Every law and doctrine rule is declared by a permanent id on its heading
  (`### {{LAW:verify-before-asserting}} Verify Before Asserting`) and cited by it. The number is
  the rule's position, computed at render time, so removing or reordering a rule rewires no
  citation. Theme title keys are keyed by id too (`LEX_VERIFY_BEFORE_ASSERTING`,
  `DOC_CONSENT_BEFORE_PUSH`), so a renumber never touches a theme.
- **Citations render as principle names.** Every cross-reference in AGENT.md, the laws, the
  doctrines, skills and agents now reads *Verify Before Asserting* rather than "Rule III" — the
  same in every voice. The hook and guard-plugin messages name the principle too. Numbers remain
  only on each rule's own heading.
- The memory section of AGENT.md (always on, both footprints) tells the agent to cite a rule by
  its principle, never its number, in anything that outlives the session.
- **Web console redesign (Slate + Graphite).** New Overview (health, three charts, what needs
  you), Constitution, Library, Personal and Installs pages; global and per-project installs are
  shown apart; skill types head the Library as a full-width banner (#162). The console's flavours
  are cut to Cultivar, Operator, Matrix and Atlas (#161). The Overview view choice now lives only
  in the Appearance palette, not in the page header.

### Removed
- Laws IX (External Gate, a rigor rule since 3.x) and XI (Absence Is a Claim, folded into Law III),
  both retired in place until now. Their ids are recorded in `RETIRED_RULE_IDS` and can never be
  reused.

### Added
- **`explain-changes` folder skill — a visual walkthrough of a diff before it is committed**:
  the agent writes a short brief (intent, risks, logical units) and
  `scripts/render_changes.mjs` renders one offline HTML page with the exact git diff side by
  side, then opens it. Offered by the `commit` skill and the git-gate prompt; never a gate.
- `doctor` refuses a citation by number, an unknown id, a duplicate id, a rule heading with no id,
  a retired id declared again, a console `LAW_META`/`DOCTRINE_META` row pinned to a different rule
  than its number now holds, and a hook-gated rule moving away from the address its hook keys.

## [3.8.0] — 2026-09-30

**Upgrading:** re-emit (or `geneseed rebuild-all`) after installing, so each install carries the
rewritten `geneseed` skill.

### Added
- `geneseed status` lists every install with its theme, footprint, posture/mode, doctrine packs
  and excluded rules; `geneseed status --json` prints the same payload plus, per install, the
  `geneseed build` command that rebuilds it unchanged — a global install's command names its
  config dir with `--config-dir`, so it rebuilds in place even from a shell without the env
  override that located it.
- `geneseed build` forwards the generator's flags (`--emit`, `--footprint`, `--posture`, `--mode`,
  `--doctrines`, `--exclude-rules`, `--out`, `--root`, `--config-dir`); the dry run is
  `geneseed validate`.

### Fixed
- `setup`'s non-interactive hint (`geneseed build --emit … --theme …`) was a usage error.
- The `geneseed` skill named `geneseed learn` and `geneseed context`, which are hook verbs the CLI
  refuses; it now reads `status --json` and changes an install by one flag of its rebuild command.
- README and SETUP claimed `geneseed-build --validate-only` dry-runs a build; the generator refuses
  that flag, and both now name `geneseed validate`.
- A `-global` emit ignored `--out` and always wrote the live config dir, so a global install could
  not be previewed anywhere else; `--config-dir <dir>` now redirects it, and a per-repo emit
  refuses the flag rather than ignoring it (#156).

## [3.7.0] — 2026-09-28

**Upgrading:** re-emit (or `geneseed rebuild-all`) after installing. An install built before
this change keeps the reference-codes rule: see *Address migration* below.

### Added — doctrines

- **A fifth doctrine pack, `comms` — how answers are presented.** On by default, rendered last
  (craft → rigor → ops → process → comms), toggleable like every pack. It holds two rules:
  - `comms 1` — *Codes That Persist*: the reference-codes rule (`D`/`O`/`F`/`R`/`Q`/`A`),
    moved out of process unchanged, themed titles included.
  - `comms 2` — *Structure Beside Prose*: beside the prose, pick a diagram or a table, rarely
    both. Draw a boxes-and-arrows diagram only when the arrows carry meaning (flow,
    dependencies, topology, a spatial subject, four or more linked elements, or on request);
    classifications and comparisons take a table or list; three steps or fewer stay inline.
    ASCII in a terminal, Mermaid where markdown renders it; a richer rendered page is offered
    in one line, never built unasked. Strictly additive to `comms 1`: a diagram or table may
    tag a coded item, never absorb, merge or renumber it.

### Changed — address migration

Anyone citing a doctrine rule by address must remap two of them:

| Old address | New address | Rule |
|---|---|---|
| `process 7` | `comms 1` | Codes That Persist (reference codes) |
| `process 8` | `process 7` | One Writer Per File |

`process 1`–`6` are unchanged. Every citation inside `src/` was remapped in this change. An
existing install is migrated when it is next rebuilt: if its carrier was rendered before the
comms pack existed (it names `process 8`, as a heading or in its `Excluded rules:` line) and its
`Active packs:` marker names `process`, `comms` is added so the codes rule is not lost; its
excluded rules are re-addressed by the table above. An install built after this change that has
comms switched off stays off.

### Added — hosts

- **OpenClaude as a fifth host** (`--emit openclaude` / `--emit openclaude-global`).
  [OpenClaude](https://openclaude.gitlawb.com/) is an any-model CLI forked from Claude Code, so
  it rides the Claude engine and hook dialect verbatim. Only the paths differ:
  `~/.openclaude` (`$OPENCLAUDE_CONFIG_DIR`, OpenClaude's own variable) globally, and
  `.openclaude/` per repo. The per-repo preamble is `.openclaude/CLAUDE.md` rather than a root
  file, because OpenClaude skips a root `CLAUDE.md` whenever `AGENTS.md` exists. MCP config goes
  in `.openclaude.json` / `.mcp.json`. The host is wired through setup (appended after `files`,
  so scripted menu answers keep their numbers), uninstall, disable/enable, excludes, status,
  doctor, the web console's Harness page and Deploy form, and the `token-report` skill. The
  golden matrix gains 56 cells, plus 2 deletion cells. Unverified live: no OpenClaude install
  on the authoring machine. See `adapters/openclaude/README.md`.

## [3.6.0] — 2026-09-27

**Upgrading:** re-emit (or `geneseed rebuild-all`) after installing. The root file changed, and
skills only start routing ahead of the startup ritual once it is re-emitted.

### Added — skills

- **`document-project` writes the whole doc set** on an existing codebase: `docs/PRD.md`
  (traced FR/NFR tables with stable IDs), `docs/DESIGN.md` (tokens with their sources and WCAG
  contrast, UI projects only), `docs/architecture.md` (C4 L1–L3 plus inline ADRs) and a short
  `AGENTS.md`, presented by `overview.html` and `design.html`. Every claim cites `path:line` or
  carries a ⚠; re-runs rewrite only inside `geneseed:doc` fences and keep every ID (#149).

### Fixed — skill routing

- **A matching skill is now the first tool call, before the readiness ritual.** The root file
  told the model to read `context.json` before its first reply; its first tool calls were then
  file reads, and a bug report was investigated by hand without ever loading `debug`. Both
  footprints now say "Skills first". Measured with the new probe on Claude Code (sonnet, 3 runs
  per case): `debug` went from 3/15 positive runs to 14–15/15 on both footprints, with every
  near-miss still routed elsewhere (#150).
- **`debug` triggers on the symptom**: a failing test, a crash, an error or stack trace, a wrong
  result, and it loads before reading code, not only before proposing a fix (#150).

### Added — for maintainers

- **`tests/skill_triggers.mjs`, a hand-run probe** that emits a real bundle into a sandbox and asks
  a real model whether each skill's description routes the prompts it should and only those.
  Claude Code and OpenCode adapters, `--footprint lean|full`, isolated from the operator's own
  plugins unless `--ambient`; infrastructure failures report as errors, never as misses. Not part
  of the suite; `docs/extending.md` lists it as an optional last step for a new skill
  (#148, #150, #151).

## [3.5.0] — 2026-09-25

**Upgrading:** re-emit (or `geneseed rebuild-all`) after installing. Copilot installs need it most:
the re-emit replaces the legacy `toolCall` hook, which Copilot no longer fires, with the gates
listed under *Fixed — hosts and core*.

### Added — web console motion

- **The dashboard moves where motion carries meaning** (anime.js 4, bundled into `web/dist` like
  React; the Node package stays zero-dependency). The germination ring's arc, bezel ticks and
  percentage now run off one tween instead of an arc transition under a number that had already
  jumped. KPI, genome and run counters count up, and count from the old value on a refresh, so a
  change is seen moving. The Greenhouse donuts sweep clockwise, each arc taking its share of the
  time. The Journal lens's constitution map enters hub, spokes, tiers, then governed nodes, once
  per page load and only when scrolled into view. The toast and confirm dialog enter via CSS
  `@starting-style`. Every JS animation checks `prefers-reduced-motion` (the global CSS rule cannot
  reach inline styles) and completes on a timer where rAF never fires. Shell bundle +13 KB gzip.
- **Motion as feedback across the console.** The console strip carries a scanning bar while a
  job runs and flashes green or red when a watched job ends; a successful build sways the rail's
  sprout. The rail's active-page highlight and every segmented control's pill are now one element
  that glides to the new selection. Dashboard tabs settle in; Doctor's checks rise in one after
  another with their status dots popping; law, rule, check, manifest and MCP panels grow open;
  live Activity sessions slide into place on each poll (FLIP); search results cascade in once and
  mark the matched text. A flavour swap crossfades through the View Transitions API.

### Added — constitution

- **Process 8, one writer per file.** When several agents share code — sub-agents, a pipeline
  crew, a workflow fan-out, another session in the same checkout — each file has one writer at a
  time: every unit gets a write set, overlaps run in sequence or get one owner, shared append
  files (registries, lockfiles, generated bundles) stay with the integrator, reviewers never edit,
  and a change you did not make is merged or stops you, never overwritten. Borrowed from Orca's
  task-spec contract (ownership + acceptance) and Claude Workflow's per-agent worktree isolation.
  `parallel-agents`, `pipeline` and `workflow` carry the write set in their handoff envelopes and
  check changed files against it on the way back; `workflow` lists Orca as a coordination host.
  The `full` carrier ceiling moves 55_500 → 57_000 for the rule's text; `lean` does not move.
- **OpenCode workflows take `isolation: "worktree"`**, like Claude Code's Workflow: each such
  agent runs on its own branch and worktree; an unchanged one is released, a changed one is kept,
  and the summary names every kept branch and every file two agents changed (`rt.overlaps()`).
  Nothing is merged for you, and without git the agent fails rather than run in the shared tree.
- **Ops 7, serialize against a rationed resource.** A rate-limited API, a quota or a single
  gateway is called in sequence, never fanned out: budget the quota across its callers before any
  parallelism, back off on refusal within a retry cap set first, and treat a refusal that repeats
  unchanged as a hard limit to report, never a batch to re-send. It names the calls process 3's
  "batch independent calls" must not batch.
- **Craft 7, one writer per value.** A value held by hand in several places — a version, a count,
  a name, a threshold — gets one home as its sole writer; every other copy is derived from it or
  gated against it, the homes are counted before the gate is trusted, and a tool that updates one
  home is not trusted to have updated the rest. Distinct from process 8, which gives a *file* one
  writer across agents; this gives a *value* one writer across files.
  The carrier ceilings move `full` 57_500 → 59_500 and `lean` 38_900 → 39_500 for the two rules.

### Added — doctor

- **A `leanBlockProblems` doctor arm** over `src/laws/universal.md` and every pack: exactly one
  `LEAN` block per rule, neither half blank. `resolveLean` is a replace over a marker pair and
  therefore a no-op on markerless text, so a rule that lost its block would inline its full
  body at the default footprint in silence, with every other gate in the tree green. Nothing
  in `js/inspect/` read a LEAN marker before this — not for the packs, and not for the laws.

### Changed — tests and maintainer docs

- **CLI-matrix faults are edits of the real file, not copies of it.** Six `doctor` cells held
  whole copies of `Laws.jsx`, `cyberpunk.json` and `registry.json` to change one line each; every
  new rule, theme key or spec had to be carried into them by hand, and the `Laws.jsx` copies had
  already drifted from the real file. A fault may now be `{ "edit": [[find, replace]] }`, applied
  to the copied checkout; a `find` that does not match exactly once fails the cell.
- **`docs/extending.md` lists the seven CI commands** (`golden --cli` was missing), names the
  craft-specific fixtures §2a skipped, and drops typed figures that had gone stale (the ceiling
  headroom, a line number). `DESIGN.md` and §2c now say `I..XI` / `LEX_I..LEX_XI`, and the claim
  that `LEX_I` is frozen in a recording is gone — the recordings were retired.

### Changed — toolchain

- **Web console toolchain on current majors** (dev-only; React stays 18): vite 5 → 8, vitest
  2 → 5, jsdom 24 → 29, `@vitejs/plugin-react` 4 → 6, eslint / `@eslint/js` 9 → 10 and globals
  15 → 17 (the root's majors), `eslint-plugin-react-hooks` 5 → 7. `npm audit` in `web/`: 12
  dev-only advisories (1 critical, in vitest 2) → 0. The React-Compiler rules that v7 brings
  flagged setState-in-effect prop resets in five places; they now adjust state during render,
  so a fresh payload never paints once with the previous one's selection. `web/dist` rebuilt
  (gzip js+css ~144.6 → ~142.0 KB).
- **Vendored skills carry their license text.** `daydream` now ships upstream's MIT `LICENSE`.
  `react-view-transitions` has none to copy — upstream declares MIT in its README only, which
  its `VENDOR.md` now says. Its upstream repo `README.md` is no longer copied into every install;
  its `AGENTS.md` stays, because the skill's `SKILL.md` points the agent at it.

### Changed — architecture

- **The generator driver lives in `js/build/driver.mjs`.** Flag parsing, the nine emit targets
  and the per-host emit orchestration were in `bin/build-driver.mjs`, so nine `js/` modules
  (setup, migrate, doctor, diff, validate, uninstall, generate, the web actions) imported upward
  from a binary. `bin/build-driver.mjs` is now a three-line entry. The unreachable `PORTED`
  refusal (it equalled `EMITS`, which the parser already enforces) is gone, and the driver asks
  `hostCatalogsNatively` instead of keeping its own copy of that table.

### Changed — code cleanup

- 24 exports nothing imported are module-private now; `GATE_LEDGER` has one owner
  (`js/hosts/hosts.mjs`) instead of a hard-coded copy in `status`; `hooks.mjs` imports
  `resolvePath` instead of keeping a third copy; `within` has one owner (`js/lib/paths.mjs`).
- Docblocks that contradicted the code are corrected: the hide-window rule for inheriting
  spawns, the JSONC trailing-comma pass (it is string-aware), the deleted `emit.mjs`, and two
  package-manifest reasons (a false "js/web/docs.mjs serves ROOT/docs", hand-typed sizes).

### Changed — the Ethos (#130)

- **The Pact is three ranked laws**, in Asimov's shape: protect the user first, serve their
  intent second where it does not break the first, keep the agent's own honesty third. The
  user now includes whoever maintains the code after the session — code its next reader cannot
  follow is harm, like a false claim.
- **A coding evidence ladder.** Evidence grades the rungs a coding agent stands on: a green test
  is a claim about the test, a clean type check a claim about the types. The absence and
  truncation passage moved out — Law III already carries it.
- **The irreversible set is named.** Decisions lists the acts version control cannot undo — a
  push to a shared branch, a schema or data migration, a deletion of data or history, a
  published release, a secret, a call that reaches an external service or person; every other
  edit runs freely.

### Changed — footprint (#129)

- **The root file is paid once.** The context hook and the OpenCode plugin no longer re-inject
  the root file the host already loads natively (`CLAUDE.md`, `AGENTS.md`, `AGENT.md`) — about
  8k tokens per session. The 16 KB/file, 48 KB/session eager budget the docs promised is now
  enforced by the hook too, cutting at a line break with a marker.
- **Shorter skill descriptions**: purpose plus the first trigger sentence, capped at 320
  characters (was 900).
- **Authored lean halves for AGENT.md §5–§10**, the tool-agnostic paragraph and the
  readiness-sigil paragraph.
- **The native-catalogue flag is per kind** (`{ skills, agents }`): Bob keeps the §3 Agents
  table and drops the §4 Skills table it already catalogues natively.

### Changed — review output (#127)

- **Review findings are Conventional Comments** in `geneseed-code-review` and the `reviewer`
  agent — `issue (blocking): file:line — …` — so a line pastes into an MR comment and the
  verdict follows from the decorations. Process 7's D/O/F/R/Q/A codes are unchanged.

### Changed — docs

- **The README leads with the engineering pitch** — enforced laws, one source for five hosts,
  measured costs — above an animated demo (`docs/assets/demo.svg`); `CONTRIBUTING.md` points
  GitHub at the contributing notes (#126).
- **Docs sweep**: five hook verbs (not four) wherever they are counted; the README's rail table,
  laws row (nine in force, IX and XI retired), layout tree and test command match the tree;
  dead links to `docs/limits.md`, `docs/specs/` and root-relative paths in
  `docs/design-history.md` fixed; Copilot's hooks described where docs said it had none;
  `GENESEED_STACK_GLOBAL` documented; bare `geneseed` described the same way everywhere.
- **The skills badge counts folder skills** (`daydream`, `react-view-transitions`,
  `token-report`): doctor's count and README-list gates now read every skill that ships, not
  only the flat `src/skills/*.md` ones.

### Changed — performance

- **Rendering reads each source file once per operation, and hashes the source tree once.**
  `doctor` re-read the same partials again and again (91% of its reads were repeats) and every
  emit re-hashed the whole tree for the fingerprint. Measured A/B under the same load: one emit
  ~324 → ~222 ms, `doctor --theme neutral` ~2.45 → ~1.63 s, `doctor --all` (which gates every
  `geneseed update`) roughly halved. Both caches live on the per-operation `cfg`, not the
  process — the web daemon renders in-process for days and must see an edited source.

### Changed — tests and CI

- **`golden.mjs --jobs` works.** It was parsed and ignored; cells now fan out over `--shard`
  children — the 261-cell run goes from ~74 s to ~16 s.
- **`golden.mjs --cli`** runs the CLI/hook matrix (317 cells) against the expectations written in
  each cell, in CI. Nothing had run them since the corpus replayer was retired; 27 had drifted.
  Six doctor cells planted months-old whole-file copies — re-based onto today's files, keeping
  exactly their fault. The rest followed deliberate changes (the status box's wider label
  column, `harness` → `geneseed`, gates that fail closed, the root file no longer re-injected),
  and three messages still said `harness` — fixed.
- **Release hardening**: actions pinned to commit SHAs; npm pinned to 11 (not `latest`) in both
  the release and its CI mirror; publish runs from `main` or a `v*` tag only, and refuses a
  commit CI has not passed. CI: read-only token, pushes to `main` only (PRs no longer run
  twice), superseded runs cancelled, Node 24 on Linux beside 22, the test-count floor computed
  from the written tests (it was a fixed 500 against 1100), and the no-interpreter package job
  fails when the web daemon never reports ready. A weekly workflow runs the full mutation
  matrix.
- The 30-second fetch-timeout test has its own file, so it overlaps the rest of the suite.

### Changed — the constitution

- **Law IV**: a durable authorization the user gave counts, alongside per-act confirmation (the
  full text said "never a standing yes, unless already durably authorized", the lean text
  dropped the exception). And "deletion" narrows to *deletion of what version control cannot
  restore*, matching the Ontology's named irreversible set (#130): an edit or delete git can
  undo runs freely.
- **Law V**: inside a loop with a stated bound (fix until green, at most N rounds), the expected
  failure is the loop's input and the bound is the stop — a red test in a debug loop no longer
  reads as a violation.
- **Law X**: echo the inferred goal back when a request admits readings that would lead to
  different work — not for every request, which contradicted the Expert and Peer postures.
- **Law I (lean)** keeps secrets out of logs and output again; **rigor 3 (lean)** keeps "stop
  rather than ship untested behaviour in silence (Law VIII)".
- **Memory is written through the rule skill** (process 1) everywhere — AGENT.md §6 and §7, the
  memory and notebook READMEs told the agent to write it on its own. The `learn` hook is the
  one automatic writer, named as such.
- **Pipelines: the parent owns the commit.** A crew hands back its worktree uncommitted with its
  proof; the parent re-runs the proof itself, shows the user, and commits and merges once the
  user accepts. Foreman merged on the crew's own logs, and the developer spec named a tester
  commit that never happened.
- The bruno skills cited retired Laws IX and XI (now IV and III); **doctor now refuses a
  citation of any retired law**, read off the canon. Themes title IX and XI "(retired)"; the
  dead `EPI_PACT` key is gone. Prose outside the catalogue blocks no longer points at a table
  the Claude emit does not render.

### Changed — doctrine lean forms (#128)

- **Doctrine rules inline an authored lean form.** All 24 rules across the four packs now
  carry a `LEAN` block with both halves written by hand, the way the invariants and the
  Ontology already did; `doctrinesBody` picks the half through `resolveLean` and the
  first-sentence cut (`terseBlocks`) is gone. It was cutting eleven of the 24 rules down to a
  maxim with no verb an agent could act on — *Make actions safe to run twice.*, *Change as
  little as the task requires.*, and eight words of process 5's 213-word consent protocol.
  The Doctrines section grows 4,096 → 9,635 characters at `lean` on neutral, which is the
  point of the change rather than a cost of it; `CEILING.lean` moves 37,500 → 41,300 and
  `CEILING.full` does not move, because not one full half was edited.
- **`doctrines/` ships at full text under both footprints,** joining `laws/` and `ontology/`
  in `renderAll`'s on-disk exemption. It shipped whole before only because a pack file had no
  markers for `resolveLean` to act on — by accident, where the Doctrines section's own pointer
  promises it by contract.

### Fixed — blank web console on a non-canonical checkout path

- **`geneseed web` served a blank page when the checkout was reached by a path that is not its
  real one** (a symlink, a Windows junction, a `subst` or mapped drive, an 8.3 short name). The
  static route realpathed each requested file but compared it against an unresolved `web/dist`,
  so every asset failed the "under dist" check and was answered with `index.html` at `text/html`;
  the browser refused the module script and nothing was logged. `dist` is now resolved once in
  `makeHandler`, and `tests/unit/web_server.test.mjs` serves an asset through a linked `dist`.

### Fixed — web console

- **A failed first load no longer hangs on the splash.** The boot splash waited on the overview
  and the error toast rendered beneath it; a failure now lifts the splash and the dashboard shows
  the error with a Retry.
- **Search stays current**: the Spotlight index is dropped on every data revision (a build, a
  deleted fact, an install switch) and on a docs-host change. MCP results open the Harness page,
  where MCP wiring lives, not Settings.
- **A refused Profile save keeps your draft** (it was replaced by the disk copy), the next Save
  carries the new fingerprint, and leaving with unsaved edits asks first.
- Blocked `sessionStorage` no longer stops the app mounting.
- **Contrast**: `--text-3` clears WCAG AA (4.5:1) against its background and surface in every
  skin — 19 of them were below it, the default dark skin at 3.9:1.
- **Keyboard**: voice picks are buttons (Esc closes the list), and the dashboard's section rows
  carry a real link.
- The Docs host follows the deployed install when nothing is stored (Bob and Copilot read the
  Claude Code pages). The unused `d3-force` dependency is gone; `docs/web-ui.md` describes the
  rail as it is (no Specs view).

### Fixed — hosts and core

- **Copilot's hooks match Copilot's current schema.** The global emit wired a single-object
  `toolCall` hook answered with `{"block": true}`; Copilot no longer has that event, so no
  Copilot gate ever ran. It now adds array entries to `sessionStart`, `preToolUse`
  (`tool-gate --host copilot`, answering a top-level `permissionDecision: "ask"` — every rule
  asks, as on Claude Code), and `agentStop` + `preCompact` (`learn`, from `transcriptPath`).
  `toolArgs` is read as an object or a JSON string. The claim moves to `settings_hooks`, so one
  merge serves Claude, Bob and Copilot; a re-emit (or reactivate) unwires the legacy claims.
- **Bob global hooks name the install, not the settings folder.** `--root`/`--memory` came from
  the nested settings file's parent (`~/.bob/settings`): memory was learned where nothing read
  it, excludes were missed, and a global install never stood down for a project one.
- **Claude keeps Law IV with process 5 off.** `--doctrines` without `process` (or
  `--exclude-rules process.5`) dropped the whole git-gate group, and the destructive-git check
  went with it — on Claude only. The group now stays with `--no-consent`, which skips only the
  commit/push ask.
- **Bob MCP servers go where Bob reads them**: `.bob/mcp.json` / `~/.bob/settings/mcp.json`,
  not `settings.json`.
- **OpenCode asks on the same destructive git verbs as the other hosts** (`reset --hard`,
  `clean -f`, `branch -D`, `checkout --`), which it only logged before.
- **`agents/_template.md` no longer ships** into an install's agents folder, where hosts
  loaded it as a phantom `_template` agent. A Bob project emit's `.bob/.gitignore` now lists
  the machine-specific `settings.json`.
- **`isDict` no longer says yes to a number.** `parseJson` wraps numbers, and the wrapper passed
  the object check — `"permission": 5` in an `opencode.json` read as a dict the merge wrote its
  git gate into, then serialised back as `5`. `mcp.mjs` and `native.mjs` drop their own copies.
- **One malformed `wiki.jsonc` no longer fails `/api/status`**: an `entries` that is not a list
  is skipped instead of throwing.
- **`geneseed --help` lists the commands** (it died asking for a verb), and a bare `geneseed`
  from an npm install runs `home` as both launchers already did.
- **`.gitignore`**: `notebook/` is anchored to the root — unanchored, it also ignored new files
  under `src/notebook/`. `.claude/worktrees/` and `.claude/settings.local.json` are ignored for
  every clone, not only through the maintainer's global excludes.

## [3.4.0] — 2026-09-06

### Added

- **Six skills.** `security-audit` (the `security` agent finally has a caller — trust
  boundaries, the classic classes, secrets, the supply chain, a ship / fix / block verdict),
  `skill-forge` (author, sharpen, merge or retire a skill, with every satellite the host or
  the source repo demands), `worktree` (isolate a task in its own tree from a clean base —
  the first move when `git status` shows changes you did not make), `ci-fix` (a red CI run
  reproduced under CI's conditions and fixed at the cause), `deps-audit` (a risk-ordered
  upgrade plan for `migrate` to execute, installing nothing) and `consolidate-memory`
  (the memory set verified against the live repo, merged, retired, re-indexed).
- **A `harness` skill class** for the skills about the agent's own apparatus — wiki,
  geneseed, rule, profile, herdr, skill-forge, consolidate-memory — which sat under
  `understand` before and made that class a grab-bag. The web console's Skills view
  grows the chip.

### Changed

- **A skill's emitted `description:` is now purpose + trigger.** Claude Code and Bob
  match a task against that one line before loading a skill; it used to carry only what
  the skill does, never when. `skillDescription()` appends `Use when: <the Trigger
  paragraph>`, links reduced to text, capped at 900 chars at a sentence boundary.
- **The Self-improvement footer is one file.** `src/skills/_self-improvement.md` is
  INCLUDEd by every flat skill and the template, with a four-line LEAN half; fifty
  byte-identical copies are gone.
- **Merges, keeping the best of each:** `tdd` folded into `develop` (seams first, the
  failing test seen to fail for the right reason, an explicit exit to ship or handoff);
  `clarify` folded into `brainstorm` (charitable reading, the key-decision ledger echoed
  back under Law X, then design only when there is something to design, and a routed
  exit); the six learning skills folded into `teach` (crash course, decode, path) and
  `quiz` (drill, feynman, gap check), both user-only. The skill count stays at 49.
- **`workflow` refined per host:** OpenCode's saved scripts versus Claude Code's native
  tool (inline or `.claude/workflows/`, and only once the user has opted in), Bob and
  Copilot falling back to `parallel-agents`; pick saved over inline, pass the task as
  `args` so a run stays a pure function of its inputs, resume a failed run rather than
  rerun it, and carry the conclusion yourself.
- **`registry.json`** stamps `last_verified: 2026-09-06` on every approved skill; the six
  new ones enter as `experimental`.

## [3.3.0] — 2026-09-06

The host-gap release: every host now gets the hook surface its runtime actually
offers, in that runtime's own dialect. Bob's hooks are **unverified live** — no Bob
install existed on the authoring machine; the emit follows Bob's documented contract
and a re-emit migrates an older install's flat `settings.json` automatically.

### Added

- **Copilot gets hooks.** The Copilot CLI reads lifecycle hooks from
  `~/.copilot/settings.json` — one command per event, no matcher groups — and the global
  emit now wires two: `sessionStart` runs `context` (eager project-context injection, in
  Copilot's `additionalContext` envelope) and `toolCall` runs the new `tool-gate` verb, the
  git and rule gates fused behind the one command the event allows. Copilot's `toolCall` has
  no ask tier, so `--host copilot` makes Laws I and IV block and the two consent rules
  (process 1, process 5) warn on stderr — the stance the OpenCode guard already takes. No
  learn hook: Copilot's end-of-session payloads carry no transcript. A hook the user already
  set on an event is left alone and the event is not claimed; uninstall removes exactly the
  claimed hooks. The per-repo emit wires nothing. Hook verbs 4 → 5; `--host` on the
  gates and on `context`.
- **Bob's hooks speak Bob.** Bob documents five hook events with Claude's names but its own
  protocol: the global file is the nested `~/.bob/settings/settings.json`, and on `PreToolUse`
  stdout is ignored — a refusal is exit code 2. The Bob emit wrote Claude's whole set to the
  flat file with stdout verdicts, so its gates were permissive on every call and
  `SubagentStop`/`PreCompact` named events Bob does not have (the 2026-09-04 review). The
  emit now writes three groups to the nested file — `SessionStart` context (plain stdout),
  one matcher-less `PreToolUse` `tool-gate`, `Stop` learn — and `--host bob` makes Laws I/IV
  exit 2 with the reason on stderr while the consent rules warn and allow. A re-emit unwires
  the old flat file and migrates; `geneseed mcp` targets the nested file. Unverified live.
- **Candidate hosts costed.** `docs/candidate-hosts.md` records what
  Codex CLI, Cursor and Gemini CLI offer for the three surfaces Geneseed emits, from their
  own docs: all three read `AGENTS.md` (Gemini via `context.fileName`) and load skills from
  the shared `.agents/skills/` convention; Codex's hooks are Claude-shaped with an ask tier,
  Gemini's are the Bob Shell shape, Cursor's a third verdict spelling. SETUP path D points
  each tool at what it can already use.
- **The OpenCode guard writes the gate ledger.** Every block by `geneseed-guard.js` now
  appends one line to the install's `notebook/gates.jsonl` — rule (`law-1`, `law-4`,
  `process-1`, `wiki`) and timestamp, never the path or command — the same file and
  vocabulary the Claude-family hooks write, so `geneseed status` counts the boundary's
  catches on the recommended install too, which until now had no gate evidence at all.
  Warnings and `GENESEED_GUARD=warn` are not recorded; an install with no `notebook/`
  records nothing and creates nothing.
- **Claude Code: `learn` on PreCompact.** `learn` distils the tail of the transcript, so
  the per-turn Stop hook is a sliding window over the session — and auto-compaction is the
  one moment that window is summarised away for good. A `PreCompact` group now runs the same
  command before the summary; the SessionStart `compact` matcher (3.2.x) re-seeds context
  after it. Existing installs pick the group up on their next re-emit.

- **Two Bruno skills — `bruno-collection-generator` and `bruno-test-writer`.** Native
  flat specs, written in the harness voice after the procedures Bruno published in
  [bruno-agent-skills](https://github.com/bruno-collections/bruno-agent-skills): the first
  builds a collection (requests, environments, request docs) from routes, an OpenAPI
  snippet, curl, or an endpoint list; the second writes assertions, scripts, and chaining
  for a request or collection without leaking a secret or asserting on a value the
  evidence does not support. Authored rather than vendored because the upstream folders
  carry no license and lean on Python helpers, and every bundle ships with no interpreter
  but Node. Skill count 47 → 49.
- **The gates fail closed.** `git-gate` and `rule-gate` signal on stdout and exit 0, so a
  gate that threw and a gate that found nothing were the same observation to the host: a
  silent allow. Any throw — a stdin that is not JSON, a path primitive refusing a form, a
  bug — now becomes a `permissionDecision: "ask"` carrying the error. A well-formed absence
  (empty stdin, `{}`, a null `tool_input`) still defers, so a hand-run gate never nags.
- **Laws I and IV are gated at the boundary.** `reset --hard`, `clean -f`, `branch -D`,
  `checkout --` and `push --force*` ask under Law IV; a Write or Edit carrying a
  vendor-prefixed credential asks under Law I unless the target is `.env*`. Before this the
  hooks enforced one doctrine rule and no law.
- **The gate ledger.** Every ask appends one JSON line — `{ts, verb, rule, cwd}` — to
  `<install>/notebook/gates.jsonl`, capped at the newest 1000. The rule, never the command:
  a ledger storing what Law I caught would itself be a place a secret lands. `geneseed
  status` gains a `gates` row counting asks by rule, and says so when `excludes.json` has
  the gates standing down for this cwd — until now that bypass had no visible surface.
- **User-only skills.** `<!-- invocation: user -->` under a skill's purpose renders
  `disable-model-invocation: true` in its SKILL.md: `/name` still works, the model never
  self-triggers it. Seven carry it (`crash-course`, `decode`, `drill`, `feynman`,
  `learning-path`, `herdr`, `opencode-theme`). OpenCode and Copilot ignore the key.
- **SessionStart re-seeds after compaction.** Auto-compaction keeps the instruction file
  but summarises away the injected `context.json`, `MEMORY.md` index and `NOTEBOOK.md`.
  The warm matcher is now `resume|compact`, same `context` command, AGENT.md not re-printed.
- **Authored LEAN blocks** (`<!-- LEAN:begin/else/end -->`) for every law, the Ontology,
  the preamble, §6 Notebook and §8 Wiki, replacing first-sentence truncation. Lean root
  file 29,966 → 25,614 bytes, about 1.1k tokens per session on every install. Fixes a
  latent bug where `ontology/universal.md` on disk carried the condensed text; `laws/` and
  `ontology/` now always render at full on disk.
- **Web:** daemon static cache keyed on mtime (a rebuild no longer needs `web restart`),
  drawer focus management, skeleton loading states, a shared filter input on Laws / Skills /
  Library, pollers paused while the tab is hidden, gzip computed once per asset, heavy
  dashboard subviews lazy-loaded (eager chunk 80 KB → 59 KB).

### Changed

- **Laws IX and XI retired in place.** XI folds back into III and IX becomes rigor 5; the
  headings stay with a one-line retirement body so the ~166 `{{LAW}}` cross-references
  still resolve. Doctrine count 23 → 24. Law count stays at 11 numerals.
- **One precedence table** at the top of AGENT.md; five restatements deleted. A new README
  section, "What the harness asks of you", carries what the user owes the harness.
- Doctrine pack files are read once per process (mtime-keyed cache); the hook imports its
  help text lazily, about 3 ms off every tool call.

### Removed

- **The web Graph page**, the Lineage lens's MiniGraph card, `/api/graph` and
  `js/web/graph.mjs` (~1,100 lines). The Journal lens's ConstitutionMap stays. Old
  `#/graph` links land on the dashboard. The `web/src/api/` domain files merged into one
  `api/index.js`; the Python-port bookkeeping (`NOT_PORTED*` sets, unreachable 501 guards)
  retired with observable behaviour identical.

## [3.2.0] — 2026-08-27

### Added

- **Laws X and XI — the Law III split, by append.** Law III carried four rules;
  only its first survived the lean footprint. Its two buried, independently
  operative sub-rules move to appended laws — **X, Echo the Intent** (state an
  inferred or ambiguous goal and get agreement before building on it; stop and
  ask when the ambiguity touches auth, security, production, or user data) and
  **XI, Absence Is a Claim** (an empty or truncated answer carries a duty:
  suspect the hidden layer, bind limits per entity, surface the cut). No
  numeral moves — III keeps its verify-before-asserting core and its 40+
  citations stay valid; the two citations that actually meant intent-echo
  (`clarify`, `fresh-eyes`, and Law VI's body) retarget to X, and XI is born
  anchored (`explorer`'s output contract, `research` step 2). Titles added to
  all 14 theme voices; `LAW_CLASS`, `LAW_META`, README, SHIPPED, and the
  first-free-numeral fixture (now XII) updated in step.
  Spec: `docs/specs/2026-08-27-law-iii-split-design.md`.

### Changed

- **`process 7` assumes its tier.** Its closing sentence leaned on the
  ontology's Conduct section as its justification, which read as a rule living
  on the wrong floor. It now carries a proper seam sentence — Conduct governs
  how an answer speaks; this rule is only the addressing convention, adoptable
  or droppable like any doctrine rule.
- **Lean surgery on Laws IV, VI, VIII, IX** — each law's operative clause now
  lives in its first sentence (fused with the opening aphorism), because the
  default `--footprint lean` keeps a law's heading plus first sentence only.
  Before this, a lean install's Law IV confirmed nothing (its first sentence was
  the CRUD taxonomy), Law IX kept only an aphorism, Law VIII lost its ban list,
  and Law VI lost its actual rule. No renumbering, no title change; Law VI's
  closing aphorism ("The web is a source to read…") cut as redundant with the
  fused opener. Spec: `docs/specs/2026-08-27-lean-surgery-design.md`.

### Fixed

- **`ponytail` cited a law that does not exist** — "`{{LAW}} on reuse`" is now
  `{{DOCTRINE}} craft 4`, and "`{{LAW}} on scope`" (the only numeral-less law
  citation in `src/`) is now `{{LAW}} II`.
- **Laws VI, VII and IX were cited by nothing outside the canon** — each orphan
  gains one procedural anchor at the step where it bites: VI in `research`
  (fetched pages) and `ingest` (converted documents), VII in `parallel-agents`
  (the handoff envelope grants only the access the unit needs), IX in
  `forge-mcp` (a destructive tool's guard is enforced server-side).

## [3.1.4] — 2026-08-27

### Added

- **`POST /api/pick-folder`** — the OS-native folder chooser behind the console's
  "Exclude a folder…" and "Deploy to folder…" buttons, previously a deliberate 501. PowerShell's
  `FolderBrowserDialog` on Windows, the original `osascript` prompt on macOS, `{error}` elsewhere;
  async spawn with a 300 s timeout, no client input on the command line, declared argv in the
  spawn allow-list. The decline's rationale (a modal dialog was not worth a spawn row) yielded to
  the feature being asked for.

### Changed

- **The ponytail refactor** (PR #103, tranches 1–7 of the 2026-08-26 over-engineering audit):
  dead exports and finished-port scaffolding deleted; one owner per primitive (`js/lib/fs.mjs`,
  `js/lib/json.mjs`); stdlib in place of hand-rolled walks, `Object.hasOwn`,
  `import.meta.dirname` (the hook's hot path drops an import), `fetch` daemon probes;
  `util.parseArgs` tokenizing under `build-driver`'s existing wording; thirteen structural twins
  merged; `js/web` comment ratio 38 % → 33 % with every load-bearing *why* kept; shared
  `Sel`/`Switch`/`CatalogRow` components and `d3-force` in the console. Net −339 source lines,
  zero emitted bytes moved, zero runtime dependencies added, 1067 tests green. Where the audit's
  premise failed, behaviour parity won: `compact()` and the docs slugger stay hand-rolled, the
  cli/hook argv parsers stay put — each with its reason recorded.

## [3.1.3] — 2026-08-24

### Added

- **The Journal Atlas console.** A fourth dashboard lens, `journal`: growth rings per section,
  the newest hand-authored entries, and the constitution drawn as a map — a hub of rules in
  force, its three tiers, and dashed edges to the skills, agents, memory and wiki they govern.
  Every node navigates. The map is data-driven where the design was hand-placed: circles size
  to the text they hold and the pack nodes ride a fitted arc, so a harness with seven
  invariants or six packs draws the same picture rather than overflowing it.
- **`atlas`, a twelfth console skin** — loam dark, sage ink, Space Grotesk, pills, in both
  light and dark. Atlas and Greenhouse default to the journal lens; every other skin is
  unchanged, and the lens is pickable from any of them in Settings.
- **`GET /api/recent`** — the newest file-backed entries across the harness. Nothing on the API
  carried a per-entry date: every catalog row is `{name, title, desc, source}` and a browser
  cannot stat a path. It answers only the four sections a person writes by hand, and drops any
  section too large to stat exhaustively rather than reporting the newest of a truncated
  sample. Declared in `GET_BEYOND_REF` — the GET twin of `POST_BEYOND_REF` — so the route
  partition keeps its set equality against a reference surface that must not be rewritten.
- **`overview.install` now reports `build_epoch`** beside `build_time`, so a relative label is
  computed rather than parsed back out of a formatted stamp.
- **`Ctrl`/`⌘`+`K` opens Spotlight**, beside `/`. The chord is the one that still works from
  inside a text field, which is where `/` deliberately does not fire.

### Changed

- **The rail regroups into Codex · Care · Setup**, with the Dashboard on its own and a vitals
  card above the index — germination, drift, the doctor's verdict, and how long ago the harness
  was built, on every page. Doctor badges `clean` in words; it used to badge nothing, which
  reads the same as never having run.
- **Harnesses and Themes merge into one Harness page**, and About folds into Settings. No route
  dies: `#/harnesses`, `#/themes` and `#/about` all still resolve. An uninstalled host now
  offers one `Install…` that discloses its four choices instead of rendering them inline.
- **The voice gallery is a reference, not a second control.** Every install picks its own voice
  beside its own footprint, posture and mode; a gallery at the top of the page could only ever
  act on one of them. It keeps the taglines — which a `<select>` of bare names cannot show —
  and gives up the buttons.
- **The rail width is responsive**, `clamp(232px, 18vw, 256px)`, between the two widths the
  console has been designed at. The breakpoint overrides still win, so it still collapses.

### Fixed

- **The Spotlight input was never wired to its own listbox.** No `role="combobox"`,
  `aria-expanded`, `aria-controls`, or `aria-activedescendant`, and the rows had no ids —
  so the arrow keys moved a highlight that was visual and nothing else, and a screen reader
  was never told results had appeared.
- **The rail overflowed the document** on short windows once the vitals card was added: a fixed
  `100vh` box with no scroller of its own produced a second scrollbar beside the page's.
- **`web/dist` is now gated on the publish path.** It ships in `files[]`, and until now nothing
  on that path built it or looked at it — the freshness check ran only on pull requests, while
  `workflow_dispatch` can publish any ref.
- **Two tests in `laws.test.jsx` failed roughly one run in three.** They gated on rows existing,
  but the pack selection is seeded in an effect, so there is a rendered frame in which every
  pack reads as off. The same race, twice, and neither was a product defect.

## [3.1.2] — 2026-08-24

### Changed


- **`js/` is now domain folders, not a flat drawer.** The tree splits into `build/`, `hosts/`,
  `inspect/`, and `main/`, and the four largest modules split with it: `server.mjs` into
  routes / handler / daemon / server, `emit.mjs` into common / stubs / version / bundle,
  `doctor.mjs` into scan plus three check groups, and `fs.mjs` into fs / json / paths / text.
  The Node generator driver is renamed to `bin/build-driver.mjs`; the `geneseed-build` bin name
  is unchanged, so nothing on an installed harness has to move.

  **No emitted byte moves.** The 261-cell corpus replays identical across all 14 themes, which
  is the whole warrant for a reorganization this size — 151 files, 8502 insertions, 6481
  deletions, and zero observable difference for anyone who installed 3.1.1.

- **Docs point at the code that exists.** A module map and front door in `js/README.md`, with a
  doctor arm that keeps them honest; 201 stale paths repointed in prose, the 35 split-module
  pointers resolved, and 69 docblock claims corrected where the code had stopped supporting
  what the comment promised. The vestigial `emit.mjs` is deleted.

- **The Python-era `py` identifier prefix is retired**, and `js/ bin/ tests/ adapters/` are now
  linted — the half of the tree that never was.


- **Two of "the four things that are genuinely hard" are resolved rather than rewritten.**
  `docs/extending.md` §5.2 — seven theme keys pinned byte-for-byte, so restyling a tagline was a
  red gate — and §5.4 — *a snapshot red is a finding, not a step*. Theme text is free to edit,
  and a red test is a step again. Editing a CLI verb's help text or flags is an ordinary edit.

- **The standing rule is now "expected values are written out, not recorded"**: change the
  expectation and the sentence that explains it in the same commit, and say why in the message.

### Added


- **A gate on how a runtime dependency may enter**: vendored under `js/vendor/<name>/` as tracked
  source behind a relative import, never installed. Fixtures run from the OS temp root and cannot
  resolve a bare specifier, and neither can a fresh `git clone`; devDependencies are unaffected.

### Removed


- **The recorded corpora, and the notion of a corpus with them.** `tests/__snapshots__/` held
  2.6 MB of transcripts taken from the CPython reference before it was deleted, replayed by
  `tests/snapshot/`. With no recorder left they could never be re-blessed, so a red run could
  only ever mean *you changed something*, never *you broke something* — and every deliberate
  change to emitted text arrived as a red gate. The 1381-cell retirement of 2026-08-17 had
  already made the argument; this finishes it.

  **What they owned is now written out.** `wrapText`, `dwidth` and `formatHelp` had zero unit
  coverage — the recordings were their only gate — so `tests/unit/text_layout.test.mjs` states
  their rules explicitly and renders all 29 verbs. The JSONC, Windows-PATH and token-report
  tables moved inline; `sync_themes` became an owned fixture with plain-text expectations. The
  "corpus contains what it is named for" gates went with them: when the apostrophe is visible in
  the file, nothing has to assert it is there.

  Recoverable at tag `corpus-reference-v3.1.2`. Nothing can regenerate them.

- **Three migration statistics.** "N of the M subcommands run from Node", "0 commands have no
  Node twin", and a native-verb list duplicated across two files purely so each could police the
  other. A migration percentage is not a fact about a finished tool. The durable property under
  the first two — every declared verb is dispatched by an entry point — is now asserted directly.

- **`golden.mjs --against`**, which could not have worked since the emit corpus was retired, and
  `orphanCheck`, `narrowingReason` and `tests/helpers/snapshot_io.mjs` with it. The three
  surviving modes are all self-comparisons.


## [3.1.1] — 2026-08-21

### Added

- **Doctrines toggle per RULE, not per pack.** A second build-time axis,
  `geneseed-build --exclude-rules "process 7"`, drops individual rules from the packs that
  survive `--doctrines`. Either spelling of an address is accepted — `process 7` as the
  constitution writes it, `process.7` as the console addresses it — and `none` is the explicit
  empty selection.

  **This supersedes the pack-level switch 3.1.0 shipped one day earlier.** That control could
  only say *all of Observance or none of it*; the case it could not express — *keep the pack,
  drop one rule* — is the one people actually have. The console's switches are now one per rule,
  still staged locally and still applied in a single rebuild, and there is no pack switch at all:
  the pack axis is DERIVED at Apply time from whichever rules survive. A pack whose every rule is
  off leaves `--doctrines` entirely, so `AGENT.md` never renders a pack header with nothing under
  it.

  An install records its exclusions in a second marker line, `Excluded rules: process 7`,
  **written only when something is excluded**. That asymmetry is load-bearing rather than tidy: a
  default build is byte-identical to one from before this axis existed — 261 golden cells, nine
  emit modes, both footprints, all unmoved, nothing re-blessed — and the line's absence is a
  complete answer, so `excludedRulesOfDir` reads a missing line as `[]` where `doctrinesOfDir`
  must read one as `null`. Every rebuild path (`upgrade`, `rebuild-all`, the console's Build and
  Deploy) reads the line back and preserves it, or an upgrade would silently hand back every rule
  its owner switched off.

  ⚠ **The consent gate is re-keyed from the pack to the rule.** `process 5` carries commit/push
  consent, and the `git-gate` hook plus the `git commit*` / `git push*` permission are now wired
  on that rule rather than on its pack — so excluding it alone unwires them, and excluding
  `process 7` beside it does not. Prompt and boundary are never allowed to disagree; `doctor`
  gained a gate that fails if `js/settings.mjs`'s hardcoded `process.5` ever stops naming the
  consent rule. `rm -rf` and force-push refusals remain Rule IV's territory and ride no axis.

### Fixed

- **Independent doctrine controls.** Each Constitution doctrine row now keeps its detail
  disclosure separate from the right-aligned switch. Toggling a staged rule no longer opens or
  closes its detail, and the existing bottom **Apply** action remains the sole point at which a
  selection changes the deployed harness.

## [3.1.0] — 2026-08-20

### Added

- **Doctrine packs are toggleable from the console.** The Constitution page gains a switch on
  each pack header — beside its name, blurb and rule count — staged locally and committed by a
  single **Apply** below the last pack, with **Revert** beside it. Until now the console could
  *show* pack state and not change it: dropping a pack meant `geneseed-build --doctrines`, the
  setup wizard, or editing `harness.config.json` by hand.

  **On the Constitution page and not in Settings**, because that is where a reader is already
  looking at what each pack contains — dropping `ops` is a decision about the six rules listed
  directly under its header, and a switch three screens away makes it a decision taken blind. A
  staged pack reads `staged on` / `staged off` and greys immediately, so the page never claims a
  change has been applied when it has not.

  **Staged rather than per-click, and that is the design.** A pack selection is a SET: acting per
  toggle would re-emit the install once per switch — four rebuilds to get from all four packs to
  one, three of them describing a state nobody asked for, each writing a different
  `Active packs:` marker for the next reader to parse.

  It acts on whichever install the Topbar harness selector points at, so it is already
  per-harness. Pushing one selection to several installs at once is not here.

  ⚠ **`process` toggles like any other pack, and the consequence is named rather than refused.**
  That pack carries commit/push consent, so dropping it also drops the `git-gate` hook and the
  `git commit*` / `git push*` permission — prompt and boundary are never allowed to disagree. An
  inline warning says so while the change is staged, and the confirm repeats it. `rm -rf` and
  force-push refusals are Rule IV's territory, ride no pack, and stay in every build.

### Fixed

- **The Constitution page printed a command that errors.** An inactive pack's enable hint read
  `geneseed build --doctrines …`; the CLI's `build` verb forwards `--theme` and nothing else, so
  that spelling answers `unrecognized arguments`. It is `geneseed-build` — the same trap
  `DESIGN.md` already documents for `--sync-themes`. Shipped in 3.0.0. With an install to
  rebuild the switches replace the hint entirely; it survives only where there is nothing to act
  on.

- **A page reachable from three routes remounted on every row expand.** `Laws`, `Skills` and
  `Library` are each reachable from the flat view, `#/section/<name>` and
  `#/item/<type>/<name>`, and each was rendered from three different positions in `App`'s tree.
  Crossing between them is not a prop change to React — it is an unmount and a remount, so the
  page threw away its state, refetched its catalogue and re-entered Suspense. Expanding a row
  does exactly that, because the row IS the route (`#/laws` → `#/item/law/craft.1`). Measured in
  the browser: one refetch of `/api/catalog/laws` per expand *and* per collapse, now zero.

## [3.0.0] — 2026-08-20

### Changed

- **The constitution is three tiers, and the law numbering contract breaks.** Forty flat
  laws become an always-on **Ontology**, nine always-on **Invariants**, and twenty-three
  **Doctrine** rules in four build-time-toggleable packs. This is the major: every
  `Law <numeral>` citation above IX now addresses something else or nothing at all, in
  this repo and in anyone's memories, notes and forks. There is no compatibility shim and
  no migration path — a deployed install predating 3.0.0 is brought forward by
  `geneseed upgrade`, not by code.

  - **Ontology** (`src/ontology/universal.md`, new) — four prose sections, *Telos*,
    *Evidence*, *Decisions*, *Conduct*. It is the mind the other tiers govern: what the
    agent is for, how it grades evidence, how it decides, how it conducts itself. It
    absorbs the **Pact** whole — the Pact is now a concept stated inside Telos rather than
    a section beside the rules — along with old laws VIII, IX, XXIX, XXX, XXXI and XXXIX.
    Cited by section name, `(Ontology: Decisions)`. The four names are theme-INDEPENDENT,
    so a citation and its heading are the same token on both sides and a rename cannot
    desync them.
  - **Invariants** (`src/laws/universal.md`, rewritten) — nine, Roman I–IX, never
    toggleable: what is *never* done. I Sealed Secrets · II One Intent, One Act ·
    III Verify Before Asserting · IV Deletion Is Deliberate · V Surface Failures ·
    VI Data, Not Orders · VII Least Privilege · VIII Cure the Cause · IX External Gate.
  - **Doctrines** (`src/doctrines/{craft,rigor,ops,process}.md`, new) — twenty-three rules
    in four packs: **craft** 6 (how code is written), **rigor** 4 (how work is proven),
    **ops** 6 (how the machine is operated), **process** 7 (how a task is run). Cited
    `Doctrine process 5`. Chosen per install with `geneseed-build --doctrines craft,rigor`
    (or `none`), through the setup wizard, or in `harness.config.json`; all four default
    to on.

  Old XVI and XVIII cease to exist as rules and have **no numeral successor** — their
  content was already duplicated in the AGENT.md sections that describe that machinery,
  and folds back into them.

  Precedence, stated in the template and enforced by nothing but reading: **Ontology and
  Invariants → `user-rules.md` → active Doctrines → `PROFILE.md`.** A doctrine rule may
  tighten an invariant, never repeal one — and the user's own file outranks a practice
  pack chosen at build time.

  ⚠ **An always-on tier may never cite a toggleable one.** A `--doctrines craft` build
  would otherwise ship an invariant instructing the agent to read text the install does
  not contain. A doctor arm refuses `{{DOCTRINE}}` anywhere under `src/laws/` or
  `src/ontology/`; doctrine→doctrine citations across packs stay legal, because every pack
  file ships in every bundle whether or not it was built in.

- **A pack that is not built in is visible everywhere, never absent.** `geneseed catalog`
  marks its rules `(off)`, the status panel and the dashboard carry an active-packs
  fraction, and the console lists the pack greyed with the exact command that enables it.
  Hiding it would make "not built in" indistinguishable from "never shipped", which is the
  one thing a build-time toggle must not look like.

- **The commit/push consent gate rides the `process` pack.** It is the boundary half of
  Doctrine process 5, so a build without that pack installs no `git-gate` hook and writes
  no `git commit*` / `git push*` permission — prompt and boundary are never allowed to
  disagree. `rm -rf *` and force-push refusals are Invariant IV's territory and stay in
  every build. ⚠ On OpenCode this holds for a *fresh* install: an `opencode.json` that
  already carries a `git commit*` entry keeps it and is reported, because Geneseed cannot
  tell its own entry from one you typed and will not delete what it may not own.

  Unknown always resolves to the **full** pack set, never to a config value. An install
  with no `Active packs:` marker — every install predating this release — keeps its
  consent gate on upgrade.

- **The console's Laws page is the Constitution page.** One nav entry, three bands, read
  top to bottom. Deep links address all three tiers: `#/item/law/ont:telos`,
  `#/item/law/IV`, `#/item/law/process.5`. The route, the section id and the filename stay
  `laws`.

- **The lean footprint grew ~17%, deliberately.** Measured on `neutral`, `AGENT.md` goes
  from 31,457 to 36,882 bytes at `lean` and 53,378 to 54,810 at `full`. Lean truncates
  each invariant and each doctrine rule to its first line, but ships the **ontology
  whole** — four flowing prose sections reduced to four orphan sentences would have been a
  worldview nobody could read. `--doctrines` is now the larger lever on that cost.

### Added

- `--doctrines` on the generator, a doctrine-packs question in the setup wizard that
  pre-selects what the install already carries, and an `Active packs:` marker in every
  carrier so an install remembers its selection across upgrades.
- Doctor gates for the whole constitution: dangling `{{DOCTRINE}}` citations, per-pack
  rule contiguity, `DOC_*` theme coverage in both directions, an exact `LEX_I..LEX_IX`
  equality (a presence check had already missed four keys the renumber orphaned), a
  single-word tier noun in every voice — both heading parsers match it with `\S+`, so a
  two-word value makes a whole tier parse to nothing in silence — and a `DOCTRINE_META`
  parity check whose class arm is an equality against the rule's own pack.
- A `[note]` channel in `doctor`: printed, never counted. Its one producer reports which
  body citations point into packs a narrowed build did not render. That state must be
  visible, but failing the doctor over a configuration its owner chose would be wrong.
- Count tokens `{N_ONTOLOGY}`, `{N_PACKS}`, `{N_PACKS_ACTIVE}` and `{N_DOCTRINE_RULES}`
  for the in-app docs. `{N_LAWS}` stays the **invariant** count — the rail badge, the
  README prose and SHIPPED.md's triple are all held to that one number by a frozen gate.

### Fixed

- **Four `§N` cross-references that render into every bundle** pointed at the section that
  used to be there: inserting `## 2. Doctrines` pushed every later AGENT.md section down
  one and the sweep stopped at the template. `src/skills/wiki.md`,
  `src/skills/daydream/SKILL.md`, `src/skills/handoff.md`, `src/agents/_template.md`, plus
  six in the two OpenCode plugins — one of them a live deny message a user reads. A doctor
  arm now refuses a `§N` the template declares no section for; the half it cannot catch (a
  pointer that still resolves and now means something else) is recorded as a manual sweep
  in `docs/extending.md`.
- An `opencode.json` whose `permission` Geneseed cannot see inside — a blanket
  `"bash": "allow"` — made the reconcile a no-op and the merge then returned before any of
  its warnings. A rule stated in AGENT.md with nothing behind it at the boundary, in
  silence. Now reported, naming the shape and the gates left unwired.

## [2.1.0] — 2026-08-19

### Added
- **Law XXXVIII — Prove the Gate.** A 38th universal law, in the verification class:
  perturb what a check guards and require it to turn red, because one that has never
  failed has never been shown to hold anything. It carries the four ways a green gate
  lies — an impoverished fixture that leaves branches unreachable, two implementations
  agreeing on what both get wrong, a gate that has only ever run in one environment,
  and a gate holding its own drifting copy of what it measures — and the rule that a
  two-directional constraint needs a gate able to fail in both directions. Sits beside
  Law XXVII (honest tests) and Law XXXV (cover and verify): those say write the test,
  this says prove the test is worth trusting.
- **Laws XXXIX and XL — Shape the Answer, Codes That Persist.** Two communication laws,
  taking the count to 40. XXXIX governs order, repetition and scale: close on the
  conclusion, state each fact once, and match the reply's length to the size of the task
  — where Law VIII strips filler, this orders what is left. XL gives every tracked item
  a short reference code (`D` decisions, `O` options, `F` findings, `R` risks, `Q`
  questions, `A` actions) and forbids renumbering one once issued: the user will cite it
  back, and a moved code makes their reply mean something they did not say.
- **An `Open folder` button beside every MCP config path, because a preset hands you a blank
  token field and no idea which file it goes in.** The Harnesses screen already printed the
  path above each target's server rows; it could not take you there. The button asks the
  machine running the daemon to open the containing folder — `explorer` / `open` /
  `xdg-open`, reusing the same opener `geneseed web` uses for the browser, so it is not a new
  process the harness learns to start.

  It opens the **folder, not the file**: handing a `.json` to the OS opens whatever claims
  that extension, which on a stock Windows box is a browser — a read-only view of the exact
  file you are trying to edit. The filename is already on screen beside the button.
  The note names the directory rather than claiming a window appeared, because a headless
  host has no opener and the server swallows that failure by design.

  **The allowlist is the whole security of the endpoint**, and it is now literally the same
  function the toggle uses (`mcpTargetPaths()`) rather than a second copy — a path the server
  did not itself list is a 404 before anything opens. On Windows the opener interpolates into
  a `cmd` command line, so the exact-match lookup is also what bounds the strings that can
  reach a shell to the ones the machine's own install registry produced.

  `/api/reveal` is **the first route that never existed on the Python reference**, which the
  route-partition test asserted set-equality against. `REF_POST` is a *record* of what the
  reference answered, so widening it would have forged the record; instead the partition
  gained a sixth part, `POST_BEYOND_REF`, plus a gate that no reference route may hide inside
  it. Both claims stay checkable: the reference's surface is still pinned exactly, and
  everything past it has to be enumerated rather than merely appear.

  `web/dist` **is** rebuilt here, so the button is live. It was held back while the corpus
  still recorded `index.html` verbatim, Vite's content-hashed asset names included: a rebuild
  would have retired the four `static/` cells (8 recordings) with no recorder left to re-bless
  them. The branch this one waited on retired that corpus outright, so the cost it was saving
  no longer exists and the rebuild is free.
  What did *not* wait: `static/a-path-climbing-out-of-dist-falls-back-to-index` was the only
  one of those four with no unit twin, and it is the only one that is a security claim rather
  than a caching claim, so it now has one — stronger than the cell, which asked for
  `/../../build.py` and asserted the body held no `argparse`, a file P4 deleted, making both
  absences free. The twin probes a file that is really there, five traversal spellings deep,
  and says so before trusting the absence.
- **`npx geneseed setup` is now the way in, and the README says exactly where that stops
  being true.** The install docs assume npm first: one command, no clone, no Python, on
  macOS, Linux and Windows alike. **All 25 commands** run from Node, along with all
  four hooks, every web-console endpoint and both generators, producing byte-identical
  output. Three things still need Python and each is now named in the README and the Setup
  guide rather than discovered: the full-screen browse panel that `tui` and `menu` open on a
  terminal is still Python — from Node both refuse the panel by name and print the command
  list, while off a terminal the two runtimes print the same bytes, and `geneseed home` opens
  the web console exactly as it does under Python; the self-update commands (`upgrade`, `update`, `sync-self`, `bootstrap`) are for
  a git checkout and now point an npm install at `npm install -g geneseed@latest` instead of
  telling it to re-clone; and **every bundle carries one Python script**, the `token-report`
  skill's own, which runs when the agent invokes that skill and at no other time. In the web
  console, the "browse…" folder picker needs an OS-native dialog and reports itself
  unavailable on the Node server — the path field beside it stays editable.
  A publishing workflow ships with it, using npm's trusted publishing (OIDC): no long-lived
  token in the repository, manual trigger only, and it explains the one step that has to be
  done by hand on the npm side. Nothing has been published.
- **`geneseed migrate` moves an existing install to the npm shape, in one pass.** If you
  installed by cloning the repository, your hooks run through a small machine-wide shim that
  hands every call to your checkout's Python; installing from npm changes where that code
  lives. `migrate` surveys every install you already have, re-emits each one **in its own
  theme, emit, footprint, posture and mode** — nothing is defaulted, so it can never quietly
  change what you chose — and re-points the shim. `--dry-run` prints the plan and writes
  nothing. Run it once; a second run says so and does nothing.
  **It is all-or-nothing**: every settings file it will touch is copied first, and if any
  install fails to rebuild, everything is put back. You are never left half on one shape and
  half on the other. **It refuses rather than guesses**: an install whose marker names
  something unrecognised stops the whole run with the offending path named, because
  re-emitting an install as something its owner never chose is worse than stopping.
  **And it does not touch what it did not write** — your own hooks, third-party hooks, and
  the login autostart entry you created by hand are reported, never rewritten. See the new
  *Migrate an existing install to npx* page in the docs. Your old clone keeps working for a
  full release; there is no cliff.
- **Geneseed is an npm package now — as a file on disk, not yet as something you can
  install.** The repository carries a `package.json` with three commands (`geneseed`,
  `geneseed-hook`, `geneseed-build`), a minimum Node version of 22.3.0, and an explicit list
  of what a release would contain. Packing it and installing the result works today: all
  three commands run, and `geneseed-build` renders a full bundle from the installed copy.
  Two problems had to be fixed first, both found by installing it rather than by reading it:
  npm rewrote the two `.gitignore` files that guard the agent's `memory/` and `notebook/`
  directories, which would have let an agent's private notes be committed into your
  repository, and the notebook's charter page went missing from the bundle. Both are fixed at
  the source — those two files are stored without their leading dot and the renderer puts it
  back — so nothing an install produces differs from what a git clone produces, byte for byte.
  Nothing has been published yet.
- **The web console's CLI reference page works without Python, and the harness's command
  surface now has exactly one description.** The Docs page that lists every command and every
  flag used to be readable only from Python, because it walked the harness's own argument
  parser — 24 commands, 43 arguments. That metadata is now generated into a tracked
  `cli.json` that both runtimes read, so the page works on either, and `geneseed doctor`
  reports it as a problem — on either runtime — when the file and the parser part company.
  The page itself is unchanged. What changed is that there is no longer a second,
  hand-maintained copy of the command list that could quietly disagree with the commands you
  actually have.
- **`geneseed bootstrap`, `geneseed sync-self` and `geneseed update` have Node twins, and the
  web console's Update button works without Python.** Nineteen of the harness's 24 commands
  now run from `node bin/geneseed-cli.mjs` as well as from `python rituals/harness.py`. The
  About page in the web console works there too — it reads your install's own git origin, so
  the links on it point at the repository your updates actually come from.
- **A real fix in `geneseed bootstrap`: it now runs the setup wizard again.** `bootstrap`
  updates everything and then hands off to `setup` — and that handoff was pointed at an
  internal module instead of the harness, so it did nothing at all and exited 0. `./geneseed`
  with no arguments takes that path. If bootstrap has been "succeeding" without ever showing
  you the wizard, this is why.

### Removed
- **The recorded emit, cli and web corpora are retired — 1381 cells, and the two replayers that
  existed only to drive them.** They were produced by the Python implementation this project
  deleted, and by nothing else: no program that could write a cell survives, so a red cell could
  never be re-blessed and never be re-recorded. The effect was a gate that turned red on every
  deliberate content change — an emitted sentence, a reworded refusal, a version bump — while
  saying nothing at all about a defect that happened to be stable on the day the recording was
  taken. The 2.0 bump had already shown it: one label moving reddened 224 of 259 emit cells and
  not one of them was a defect.
  **The deletion was licensed by a measurement, not by the redness.** `tests/mutate.mjs` names,
  per row, the gate that must kill each of its 31 planted mutations. Five declared a corpus replay
  and nothing else; all five are killed by `tests/unit/` alone, the control included. For every
  defect the matrix knows how to plant, the corpus was redundant.
  **What it cost, stated rather than glossed:** byte-level regression detection on emit, cli and
  web output. Nothing now notices a rendered bundle, a verb's stdout/stderr/exit code, or an HTTP
  response body moving by one byte for a reason nobody intended. **What still runs on every
  commit, on Linux and Windows both:** `golden.mjs --idempotent` and `--deletion` (a run against
  another run of the same generator — determinism, not regression), `doctor --all`, and the unit
  suite. The tag **`python-reference-v1.0.0`** is kept as the historical pointer: the second
  implementation and every cell it recorded still live there, and nowhere else.
  `docs/limits.md` carries the full argument, the rows it weakened, and the two pieces of frozen
  residue it freed.
- **The `gitlab-2` MCP preset is gone; the pattern it taught is not.** It was a
  byte-for-byte copy of the `gitlab` preset under a different `GITLAB_API_URL`, so the MCP
  screen carried two rows to teach one thing SETUP.md already teaches in prose: a second
  GitLab instance is a hand-copied block with its own URL and its own token. The `gitlab`
  preset's description now says so, and SETUP.md gained the step people actually get stuck
  on — *where does this file live* — naming both places that already answer it: the config
  path the web console prints above each target's server rows, and `geneseed mcp`, which
  prints the same paths from the terminal without starting anything.
  Anyone who already wired a `gitlab-2` keeps it: the listing is a union of
  the shipped presets and whatever is in your config, so it still appears, now marked as
  yours rather than as a preset.

  **What it cost the recordings, and why that no longer needs stating separately.** The
  preset listing was recorded verbatim in the web corpus, and the reference that produced
  those bytes was deleted in P4 — no recorder survived, so a moved listing could only be
  retired: five cells × two platforms, **10 recordings**. That accounting is now subsumed by
  the entry above, which retires the whole web corpus for the same underlying reason.
  What matters is what replaced them, and it outlives both: three of the five already had
  absolute twins in `tests/unit/web_api.test.mjs`, and the other two were **written first**
  (`the MCP toggle refuses a commented jsonc and does not rewrite a byte`, `a user-defined
  server joins the presets in the listing and keeps its own state`), each mutation-checked
  against the guard it covers. The coverage is stronger than what it replaced: a corpus cell
  proved two implementations agreed, which is silent on whether either was right; these state
  what the endpoint must do.
- **`upgrade.sh` and `sync-self.sh` are gone.** Each was a few lines of bash that found a
  Python interpreter and then ran `rituals/harness.py upgrade` (or `sync-self`) — the same
  command every launcher already runs, on every OS, and one that native Windows could never
  reach through a `.sh` file at all. Use `./geneseed upgrade` (or `.\geneseed.cmd upgrade`,
  `.\geneseed.ps1 upgrade`, `python rituals/harness.py upgrade`, or the web console's Update
  button) — all of which is what they did. Nothing else changes: the launchers' self-repair
  path for a factory too old to know the subcommand never went through either script and is
  untouched.

- **`geneseed upgrade` has a Node twin — the one command a "no Python needed" install could
  not do without Python.** Seventeen of the harness's 24 commands now run from
  `node bin/geneseed-cli.mjs` as well as from `python rituals/harness.py`, and this is the
  one that mattered most: an install that shelled out to Python to update ITSELF would have
  had Python as a hard requirement of the only command you must always be able to run.
  Everything about the update is unchanged — it still fast-forwards your own checkout's
  origin and never pushes, still refuses to touch a dirty tree, a detached HEAD or a branch
  with no upstream, still validates the pulled source with `doctor` before trusting it and
  **rolls the checkout back to the previous commit if that validation fails**, and still
  rebuilds the bundle plus every registered install afterwards. Local edits you made to a
  deployed harness are still exported to an improvements file first, so a rebuild cannot
  quietly overwrite them.
  **One real fix rides with it, on Windows.** The `[rebuild-all]` lines an upgrade printed
  while refreshing your other installs were being discarded — including the FAILED rows the
  error message tells you to look for. They now appear, in the terminal and in
  `~/.geneseed-install.log` both.
- **The port's nineteenth piece: `geneseed setup` has a Node twin — and it is the first one
  that ASKS YOU QUESTIONS.** Fifteen of the harness's 24 commands now run from
  `node bin/geneseed-cli.mjs` as well as from `python rituals/harness.py`. The wizard behaves
  the same: the same five questions, the same menus, each one pre-selecting what you already
  have installed rather than a stock default, the same plan printed before anything is
  written, and the same "nothing is written until you confirm". It still refuses outright
  when there is no terminal to ask on, and still offers a health check at the end.
  **One thing you can see is different, on macOS and Linux only.** The Python version tries a
  full-screen version of the wizard first and falls back to plain prompts when it cannot; the
  Node one goes straight to the prompts. On Windows that is what the Python has always done
  too. The full-screen console is a later piece of the port and will bring its own wizard
  with it.
  **What is genuinely better: the pre-selected answers.** The install detector had been
  reporting only the theme and install mode of what it found; the wizard also asks about
  posture, mode and footprint, so those three questions had been quietly offering the
  configured default instead of what is actually deployed. All five now come from the
  install.
  **And the checking had to grow a new shape.** A wizard cannot be tested by running the
  command — it refuses without a terminal, which is exactly what a test gives it. So the two
  implementations are now driven by a *file of answers* fed to them as if typed, and their
  entire output compared character for character: every prompt, every menu line, every
  default marker, the plan, and the choices they came back with. That immediately caught a
  real bug in the new code — an answer containing a non-ASCII character (an accent, a
  non-Latin digit) was being mangled before anything read it.
- **The port's eighteenth piece: `geneseed uninstall` has a Node twin — and it is the first
  one that DELETES.** Fourteen of the harness's 24 commands now run from
  `node bin/geneseed-cli.mjs` as well as from `python rituals/harness.py`. Nothing about what
  `uninstall` does has changed: it still removes only what the install's manifest claims,
  still leaves your own files where they are, still never deletes `memory/` or `notebook/`
  (`--archive-memory` moves them aside to a timestamped sibling), and still refuses to
  proceed without `--yes` when it cannot ask.
  **What changed is how it is checked.** Every earlier verb was proved by comparing what the
  two implementations *wrote*. A removal needs the opposite question, and two implementations
  that had both stopped deleting would have agreed perfectly in every test forever. So the
  test harness grew two things: a record of every *directory* in the sandbox — an empty
  leftover folder was invisible to all 219 previous cases, and cleaning up after itself is
  half of what this command is for — and a way to state that a file or folder must be
  **gone**. Thirty-five new cases, each of which also seeds a file the manifest does *not*
  own and insists it survives: the difference between "removed the install" and "removed the
  directory" is not a comment, it is a control.
  **Two things the checking found, both in the existing Python.** When a file you own keeps
  one of Geneseed's directories alive, the uninstall reports INCOMPLETE and tells you the
  install marker was kept so you can retry — but for a *global* install the marker is already
  gone by then, so the retry reports no install at all. And any unclaimed file under
  `agents/` or `skills/` triggers that report even when everything Geneseed owned was removed
  cleanly. Both are recorded as behaviour both implementations must share, not quietly fixed
  on one side; the fix belongs to a change that can be reviewed on its own.
- **The port's seventeenth piece: `geneseed doctor` has a Node twin.** Thirteen of the
  harness's 24 commands now run from `node bin/geneseed-cli.mjs` as well as from
  `python rituals/harness.py`: the one that validates the build — unresolved tokens, dead
  links, links that escape the bundle, theme-key parity, colour palettes, the authoring gates
  on every spec, the credential sweep, the vendored-skill pins, the count mirrors in the
  README and the web pages, the hook shim, and whether a committed bundle still matches a
  fresh render of the source.
  **Checking it was harder than porting it, and that is the news.** `doctor` prints
  `[doctor] ok` when all fifteen of its checks find nothing, so two versions that had both
  stopped checking would agree perfectly. Ten of the fifteen read the checkout itself, which
  no sandboxed test could write to. So each test now gets its own copy of the checkout, breaks
  exactly one thing in it, and runs both versions from that copy — 30 checks, one planted
  fault at a time.

- **The port's sixteenth piece: `geneseed diff` and `geneseed rebuild-all` have Node twins.**
  Twelve of the harness's 24 commands now run from `node bin/geneseed-cli.mjs` as well as from
  `python rituals/harness.py`: the drift report that shows what your deployed harness has that
  a fresh render of the source does not (and exports it as a file you can hand to an agent to
  back-port), and the sweep that re-emits every active install in place. 21 new side-by-side
  checks compare everything either one can be observed doing — for `rebuild-all` that includes
  every file of every rebuilt install.
  **Your diffs are the same diffs.** Python's `difflib` makes specific choices about how to
  line two files up, so the Node side reproduces it rather than using a different diff that
  would also be correct and would not match. 176 generated cases check that, including files
  long enough to trigger the heuristic Python applies only past 200 lines.
  **Both commands preserve what an install already is.** A rebuild re-emits each install in
  its own theme, host, footprint, posture and mode, read back off the install itself; `diff`
  renders its "expected" copy the same way, so themed wording and a lean footprint are not
  reported as your local edits.

### Fixed
- **`rebuild-all`'s progress lines came out in the wrong order when its output was redirected
  to a file or a log** — every `[rebuild-all] <install>` line appeared *after* the build it
  introduced, so each one named the wrong install. Only visible outside a terminal, which is
  where the web UI's "build all" job log lives. Same helper, and the same shape, as the
  swallowed-output fix in the previous release.
- **The Node builder's console output now ends its lines the way the Python one does on
  Windows.** Nothing you could see on screen, and a difference if you piped it into anything
  that counts bytes.

- **The port's fifteenth piece: `geneseed build`, `geneseed prompt` and `geneseed theme`
  have Node twins.** Ten of the harness's 24 commands now run from
  `node bin/geneseed-cli.mjs` as well as from `python rituals/harness.py`: rendering the
  bundle, writing the self-contained install prompt, and creating a custom OpenCode colour
  theme. 23 new side-by-side checks compare everything either one can be observed doing —
  for `build` that includes the whole rendered tree, file for file.
  **`build` does not start a second program.** The Python version runs the builder as a
  separate process; the Node one calls it directly, because it is already part of the same
  program. Nothing about the bundle you get changes.
  **Three commands deliberately did not move.** `sync-self` is an alias for `update`, which
  the self-update work replaces outright rather than translating. `link` and `unlink` put
  `geneseed` on your PATH, and that is exactly what installing from npm will do for you — so
  they belong with the packaging work, not here. They keep working as they always have.

- **The port's fourteenth piece: `geneseed status` and `geneseed version` have Node twins.**
  The install dashboard — theme, install mode, how many agents/skills/laws you have, where
  your memory store is and how many facts are in it, and whether the installed build matches
  the source — and the fingerprint comparison behind it now run from
  `node bin/geneseed-cli.mjs` as well as from `python rituals/harness.py`. The panel is
  compared line for line, in colour and in plain ASCII, against the Python one.
  **Colour still works on a real terminal**, and that took a different kind of test to
  prove. Every side-by-side check captures output through a pipe, and a pipe is never a
  terminal, so the coloured panel is invisible to all of them — a version that quietly
  dropped every escape code would have looked perfect. The panel renderer is called directly
  instead, on both sides, over a list of made-up dashboards, which also covers three other
  things no ordinary check can reach.
  **A real bug came out of it, in something already shipped.** The Node hook had its own
  private copy of a path helper, under a different name from the shared one, and the two had
  drifted: an exclusion entry written by hand with a `..` in it would make the Node hook go
  quiet for a repository the Python one still watches. There is now one copy, and a check
  for exactly that entry.
- **The port's thirteenth piece, and the first command that is not a hook: `geneseed exclude`
  has a Node twin.** `exclude add`, `exclude remove` and `exclude list` — the sovereign-repo
  exclusions, the folders where your global install goes quiet — now run from
  `node bin/geneseed-cli.mjs` as well as from `python rituals/harness.py`. Both maintain the
  same `excludes.json` in every global install, both wire the same per-host suppression into
  the excluded folder, and 22 side-by-side checks compare everything either one can be
  observed doing.
  **Why a new command file rather than an existing one.** The hook launcher is deliberately
  tiny — it runs on *every* tool call — and the builder is under a rule that it may not start
  other programs, which is half of what proves it is a real second implementation. Neither
  was the right home for an ordinary CLI command, so there is now a third: the hook launcher,
  the builder, and this. Nothing you have installed changes.
  **Nothing about your existing exclusions changes**, and the Python command is still there —
  the web UI's exclusions page calls straight into it, so both stay until that page moves too.
- **The port's twelfth piece: an install built with `node bin/geneseed.mjs` no longer needs
  Python at all.** The hooks it wires now launch the Node twin, so building and running a
  Claude or Bob install is Python-free end to end. Building one used to stop with an error
  if no Python could be found; there is nothing left to find, so that error is gone.
  **One thing worth knowing if you have several installs on one machine.** The small
  launcher your hooks go through (`~/.geneseed/bin/geneseed-hook`, or `.cmd` on Windows) is
  *shared* — one file for the whole machine, not one per install. It always was, and while
  both commands wrote the same thing into it that made no difference. It does now: whichever
  command you ran **last** decides what every install's hooks launch. Both answer the four
  hook commands identically, and a check enforces that they keep doing so, so in practice
  you should see nothing — but if you mix `python build.py` and `node bin/geneseed.mjs`,
  that is the rule.
  Also fixed on the way: on Windows the Node hooks ended their lines differently from the
  Python ones. No host was affected — they all read JSON or plain text — but it was a real
  difference in the one place the side-by-side checks structurally could not see, so it is
  fixed and now checked in raw bytes.
- **The port's eleventh piece, and the first that is not the builder: the four hooks your
  install runs every session have a Node twin.** `context` (the one that injects your repo's
  docs at session start), `git-gate` and `rule-gate` (the two that make the host ask before a
  commit or a memory write), and `learn` (the one that distils a session into memory) all now
  run from `node bin/geneseed-hook.mjs` as well as from `python rituals/harness.py`.
  **At the time, nothing about your installs changed.** Wiring the new twin in was kept a
  separate step, deliberately — an install's hooks are the part that fails *silently* when it
  is wrong, so it moved once and with the evidence in hand. That step is the entry above.
  What is in hand: 103 side-by-side checks covering both, comparing everything either one can
  be observed doing — what it prints, what it warns, the exit code it returns, and every file
  it writes. Discovery with and without a `context.json`, globs, `extend`, the
  project-bypasses-global stand-down, sovereign-repo exclusions, malformed payloads, memory
  dedup, transcripts, per-agent lessons and `--consolidate`.
- **Fixed on the way: a distilled memory containing an accent or an em dash could be
  corrupted as it was stored.** `learn` read the model CLI's reply using the console's legacy
  code page on Windows rather than UTF-8, and the mangled text was then written into your
  memory store — so the damage outlived the run. It now reads UTF-8 on both paths.
- **Changed: a `context.json` with a syntax error now names the file and tells you to fix it,
  instead of quoting the JSON parser's own message.** The old message came straight from
  Python's decoder, and no second implementation can reproduce it — the two engines disagree
  about both the wording and where the error is. An unreadable (as opposed to invalid) file is
  now reported separately, which it never was.
- **The port's tenth piece: every install mode now works from `node bin/geneseed.mjs`,
  including the four that install hooks.** `claude`, `claude-global`, `bob` and `bob-global`
  were the last four on Python, and they were last because of one honest problem: a hook is
  a small script that launches the Python harness, so whatever writes one has to name a
  Python interpreter on your machine — and the Node command has no way to inherit the answer
  the Python command simply knows about itself.
  **At the time it found one, and refused to build if it could not** — superseded by the
  twelfth piece above, where the hooks stopped being Python and there was no longer anything
  to find. It looked at `$PYTHON` first (the
  same variable the `geneseed` launchers honour), then for `py`, `python` and `python3` on
  your `PATH`, and stopped with a clear message having written nothing if none was there.
  That refusal was the point rather than a limitation: hooks that name a missing interpreter
  do not fail loudly, they simply never fire, and an install that looks finished with six
  dead hooks is worse than a build that stopped and told you.
  On Windows it deliberately stepped past the Microsoft Store's `python.exe` placeholder, the
  one that opens the Store instead of running anything.
  Everything else is unchanged and verified: same files, same console output, same exit
  codes as `python build.py`, across every theme, both footprints, all five postures and
  both modes — and now with nothing narrowed out of that comparison. The emitted hooks are
  checked to actually run, not merely to exist.
  Still no `package.json` and no published package; that remains a later phase. What exists
  today is a runnable script in the checkout.
- **The port's ninth piece, and the first one you can run without Python: `node
  bin/geneseed.mjs` builds the bundle.** Everything before this rendered *inside* a build
  that Python started; this is a second front door. `node bin/geneseed.mjs --theme imperial`
  produces the same bundle, the same console output and the same exit code as `python
  build.py --theme imperial` — verified byte-for-byte over every theme, both footprints, all
  five postures and both modes.
  **Five modes worked this way when this entry was written** — the plain bundle (`--emit
  files`), both OpenCode installs (`opencode`, `opencode-global`) and both Copilot ones
  (`copilot`, `copilot-global`) — including the parts that only happen on your *second*
  build: the Node driver reads the previous manifest, removes what the layer no longer owns,
  and rewrites the manifest exactly as Python does. `$OPENCODE_CONFIG_DIR` and
  `$COPILOT_CONFIG_DIR` relocate the global targets on the Node side too, so keeping your
  harness in a git-tracked folder works unchanged. (The remaining four followed — see the
  entry above.) Nothing about the Python command changes at any point: it is still the one
  the wizard, the web console, doctor and upgrade all use.
  Two flags are deliberately *not* coming to the Node side. `--sync-themes` edits this
  repository's own theme files — maintainer tooling, not something an installed copy should
  carry — and `--validate-only` needs the Python doctor to do its second half. Both say so
  and point you at `python build.py`.
  There is no `package.json` and no published package yet; that is a later phase. What
  exists today is a runnable script in the checkout.
- **The port's eighth piece: `--emit opencode-global` renders through Node too, and now
  *every* emit does — counted this time, not claimed.** It was the one mode still on
  Python, which the entry below corrects the record about; it now takes the same path as
  the other eight, so the same promise applies: same files, same console output, same exit
  code, and no Node means nothing changes at all.
  What is worth knowing is what it took to say "every" honestly. The test that counts the
  modes refuses one that crosses with no comparison behind it — and this mode had never
  been compared between the two runtimes at all, only against itself. So it arrived with
  six new cases: a plain install and the rebuild over it; the lean footprint's standalone
  laws file; the opt-in primary agent and slash commands; an old harness to carry a memory
  store over from; a config dir you already keep your own agents, wiki and exclude list in,
  with the stores then edited between the two builds — the only way a byte comparison can
  tell "kept your memory" from "re-seeded it"; and an `opencode.jsonc` you have commented.
  One thing that reads like a detail and is not: `--out` is **not** where this emit writes.
  It renders into your OpenCode config dir and takes `--out` only as an old bundle to carry
  a memory or notebook store over from. Every earlier test left those two the same
  directory, so nothing could tell them apart.
- **The port's seventh piece: the code that edits *your* config files is now the code that
  runs when you build with Node.** The twin added last time was proven and unused; it is
  wired in now, so a build merges your `settings.json` / `settings.local.json` hooks, the
  managed block in your `CLAUDE.md`, and your `opencode.json` in the same Node process that
  renders. As with the six pieces before it, you should not be able to tell: same files,
  same console output, same exit code, and no Node means nothing changes at all.
  Two things stay on the Python side, and both are deliberate. The **check that runs after
  every build** — the one that re-reads your settings file and warns if the hooks did not
  actually land — now verifies Node's work from the other implementation, on every build,
  which is a stronger guarantee than either half could give alone. And the **hook shim**
  still pointed at Python and `harness.py` at that stage, because the hooks themselves were
  still Python — so nothing already deployed changed. (It points at Node as of the twelfth
  piece above.) That last one used to be invisible to every test — the shim is deliberately
  excluded from the byte comparison so a version-to-version run is not drowned in noise —
  so the boundary test now compares it directly.
  Newly watched, because nothing reached them before: a `settings.local.json` you have
  added comments to (left untouched, and it says so), an `opencode.jsonc` likewise, and an
  install that has accumulated more than one recorded exclude — where the *order* they are
  recorded in is part of the file and one entry was never enough to notice.
- **A count in these notes and in DESIGN.md was wrong for two releases: `--emit
  opencode-global` never rendered through Node.** "Every emit now renders through Node" was
  eight of the nine. That mode still runs the Python, exactly as it always has, so nothing
  about it has changed or broken — but the sentence claiming otherwise has, and there is now
  a test that counts the modes instead of trusting the prose.
- **The port's sixth piece: the layer that edits *your* config files now has a Node twin
  too — proven, not yet wired in.** Nothing about your builds changes with this; the new
  code is not called yet. What changes is that the merging into `settings.json`, the
  `opencode.json` wiring, the managed block in `CLAUDE.md` and the hook shim are now
  compared byte for byte between the two runtimes, across states no ordinary build ever
  reaches: a settings file carrying your own hooks beside Geneseed's, one with comments in
  it (which the harness refuses to rewrite, and says so), one that is not valid JSON, and
  an older install whose hooks were wired into a different file and have to be unwired
  there. These are the paths `deactivate`, `remerge`, `reactivate`, `uninstall` and
  `exclude` run on a real machine, and nothing had ever compared them.
- **The rebuild's clean-up of files it no longer produces is now actually tested.** The
  build removes what a previous build owned and this one does not — a dropped skill, a
  footprint switch, a theme change. The acceptance harness re-emitted the *same*
  configuration twice, so there was never anything to remove and the clean-up ran empty
  every time. It now builds one configuration, builds a different one on top, and checks
  the result matches a fresh build of the second — which catches both a clean-up that
  leaves stale files behind and one that deletes files the new build still needs.
- **The port's fifth piece: eight of the nine emits now render through Node when you have
  it — Claude, Bob and Copilot included, per-repo and global.** Before this, only `build`
  and `--emit opencode` did; six more moved here. (This entry originally said "every emit"
  and "the other six"; it was seven that remained, and `--emit opencode-global` is the one
  still on Python. Corrected in the seventh piece above.) As with the last four
  pieces, the whole point is that you cannot tell: same files, same console output, same
  exit code. No Node, or `GENESEED_NO_JS=1`, and nothing changes at all.
  What is worth knowing is what the new tests now watch, because these emits touch files
  you co-own and files you own outright. Your `settings.json` / `settings.local.json` hook
  merge and the managed block inside `CLAUDE.md` / `AGENTS.md` are compared byte for byte
  between the two runtimes for the first time, and so are the cases that only happen on a
  real machine: an install migrating a `memory/` or `notebook/` store in from an older
  bundle, a project `.claude/` where you already put your own agent or `.gitignore`, and
  every seeded-once file — `excludes.json`, `user-rules.md`, `PROFILE.md`, `wiki.jsonc`,
  your memory index — **edited between two builds**, which is the only way a comparison can
  prove a rebuild left them alone instead of rewriting them with the same bytes.
- **The port's fourth piece, and the first one you actually run: if you have Node
  installed, `geneseed build` and `--emit opencode` now render through it.** This is the
  first change in the port that touches your machine, and the point is that you should not
  be able to tell — the bundle is byte-for-byte what Python produced, down to the progress
  lines. No Node, or `GENESEED_NO_JS=1`, and the Python path runs exactly as before; there
  is nothing to install and nothing to configure either way.
  The new gate is what makes that claim checkable: it builds the same target twice, once
  each way, and compares the files, both output streams and the exit code — including
  cases a normal build never produces, like a second build over an existing one, a
  hand-edited `.geneseed-srcdirs.json` pointing outside the bundle, and files you edited
  between two builds that the harness promises never to overwrite. The build-comparison
  harness now checks the console output too, which nothing had ever compared.
- **The port's third piece: the OpenCode extras — colour themes, the opt-in primary agent
  and slash commands, the plugin and workflow copies, and the `agent-overrides.json`
  stub.** Still nothing changes about running Geneseed; Python remains what builds your
  harness. The point again is what the new test reaches. Two of these layers only exist
  when `GENESEED_PRIMARY` or `GENESEED_COMMANDS` is set, so a normal build never writes
  them and no build-and-compare test ever had — they are now checked in both languages
  with the flags on and off, along with the "your overrides predate an upgrade" notice in
  each of its four states.
- **The port's second piece: the layer that writes your host-native agents and skills now
  exists in JavaScript too, with a test that covers the cases a normal build never
  reaches.** Nothing about running Geneseed changes yet — Python still builds your harness.
  What is new is the gate. Until now every acceptance test emitted into an empty folder with
  an empty `agent-overrides.json`, so three behaviours had never been checked in either
  language: what happens when you *have* overrides, what happens when a file already exists
  that Geneseed did not write (it is left alone, and you are told), and what the three host
  dialects do differently. `tests/test_native_layer_parity.py` runs all of them in both
  languages and compares the files, the ownership record and the warnings.
- **A bug this found before anyone hit it:** an `agent-overrides.json` setting
  `"temperature": 1.0` would have emitted `temperature: 1.0` from Python and
  `temperature: 1` from JavaScript, because JavaScript has one number type where Python has
  two. No build-and-compare test could have caught it — the build always writes an *empty*
  overrides file, so no such test has ever had an override to render. Fixed, and pinned by a
  test that compares number formatting directly.
- **The generator's render core now exists in JavaScript as well as Python, and a test
  proves the two produce identical bytes.** Nothing about running Geneseed changes yet —
  Python is still what builds your harness — but this is the first piece of the runtime to
  be ported, and it lands with the gate that will keep the rest honest:
  `tests/test_render_parity.py` renders every theme in both languages, on every footprint,
  catalogue, posture and mode axis, writes both trees to disk and compares them byte for
  byte. Writing to disk rather than comparing strings is deliberate: on Windows, Python's
  text writer silently turns every `\n` into `\r\n` and Node's does not, so a port that
  skipped that detail would differ in every single file while looking correct in a diff
  viewer.
- **Every emit now runs its stages in one fixed order** — render everything Geneseed owns,
  then reconcile the files you co-own (`settings.json`, `opencode.json`, the CLAUDE.md
  block), then prune, then record the manifest, then verify. Three emits used to interleave
  those stages differently. Output is unchanged, byte for byte, on all 259 theme × host ×
  footprint combinations; what changes is that there is now a single seam between "files
  Geneseed writes wholesale" and "files you co-own", which is what lets the render half
  move to another language without the merge logic following it.
- **Emitted hooks now go through a stable shim, so moving the checkout no longer kills
  every install at once.** Until now each of the four Claude/Bob hook commands embedded
  two machine-absolute paths — this machine's Python interpreter and this clone's
  `rituals/harness.py` — directly in your `settings.json`. Relocating or replacing the
  checkout therefore broke the gates in every deployed install simultaneously, and the
  only repair was re-emitting every config. The emit now writes one small shim at
  `~/.geneseed/bin/geneseed-hook` (`geneseed-hook.cmd` on Windows, relocatable with
  `GENESEED_HOME`) and points every hook at that single stable path; the shim holds the
  two volatile paths instead. Re-pointing every install at a new checkout is now one
  file write. The shim is refreshed on every emit — that refresh is what replaces the
  accidental self-heal the old form had, since a config that no longer names the
  checkout can no longer detect that the checkout moved — and a new `doctor` gate reads
  it back and reports a shim that points at nothing. The shim is deliberately silent:
  `git-gate` and `rule-gate` return success on every path and signal their verdict as
  JSON on **stdout**, so a single stray byte would turn a blocking gate into a silently
  permissive one. Existing installs migrate on their next build — the manifest-driven
  prune replaces the old hook groups exactly, and the orphan scan now recognises both
  the legacy and the shim shape so a stranded hook still surfaces.
- **The `rule` skill becomes the front door to both durable stores, behind a Law VI
  gate**: nothing reaches `user-rules.md` or `memory/` on the agent's own initiative
  any more. The skill now opens on a fork it must put to the user — *a standing rule,
  or a fact to remember?* — because the agent silently arbitrating that was the actual
  defect: a passing preference got legislated as a permanent rule, or a real rule was
  filed away as a forgettable note. The memory branch asks for the binding `force`
  (constraint · choice · conviction · tempered) and shows the exact file, frontmatter
  included, before writing. The rule branch pressure-tests instead of drafting: the
  user restates the rule as they would to a colleague on day one and gets interrupted
  on jargon they cannot unpack, a missing step, or a simplification that makes the rule
  false (the feynman skill's mechanic, borrowed — not delegated to); then a **mandatory
  counter-example**, where the agent builds the case the rule would harm and the user
  must either accept it or narrow the rule. A rule that cannot survive its own worst
  case was never generic, only never contradicted. The asymmetry in cost between the
  two branches is deliberate — cheap to remember, expensive to legislate, or the rule
  set inflates. Enforced at the tool boundary, not just in prose: a new
  `harness.py rule-gate` PreToolUse hook makes Claude Code and Bob **ask** before any
  write to `user-rules.md` or a memory file, and `geneseed-guard.js` speed-bumps the
  first such write on OpenCode (its `tool.execute.before` has no ask tier — a re-issued
  write goes through, so nothing is ever trapped). Copilot has no hook mechanism and is
  held by the Law and the preamble alone.
- **`token-report` folder skill — session token usage breakdown on every host**: a
  first-party folder skill (the first non-vendored entry in `VENDORED_SKILL_DIRS`,
  which the folder mechanism carries because it bundles an executable script) that
  renders the session's token usage as markdown tables: exact recorded totals
  (output, fresh input, cache reads/writes; main thread vs subagents), context
  window occupancy (session-start harness baseline, current/peak vs limit), an
  estimated per-category attribution of what filled the context (user messages,
  replies, thinking, per-tool calls/results, injected skill content), and the
  heaviest single items. `scripts/token_report.py` auto-detects the host by most
  recent session activity: exact usage on Claude Code, IBM Bob (`$BOB_CONFIG_DIR`
  honoured) and OpenCode; best-effort harvesting on GitHub Copilot, whose
  session-state schema is undocumented. OpenCode reads the v1.2+ SQLite store
  (`opencode.db`: `session`/`message`/`part` tables, JSON `data` columns,
  step-finish fallback when a message record carries no tokens, child sessions
  attributed as subagent usage) and falls back to the pre-1.2 `storage/` JSON
  files when no DB exists. Carrier ceiling (full) raised 49_000 → 51_000 for
  the new AGENT.md folder-skill entry.
- **GitHub Copilot host — `--emit copilot` / `--emit copilot-global`**: the fourth
  first-class host, riding the Claude-shaped emit engine. Per-repo: root `AGENTS.md`
  (auto-loaded by the Copilot CLI, coding agent, and VS Code agent mode) + a layer in
  the shared `.github/` dir — `agents/<name>.agent.md` in Copilot's custom-agent
  dialect (`tools:` allowlist for read-only agents, sibling links rewritten to the
  `.agent.md` extension) and byte-identical `skills/` (Copilot Agent Skills).
  Personal: `~/.copilot` (`$COPILOT_CONFIG_DIR` relocates) with the preamble as a
  managed block in `copilot-instructions.md`, which the CLI auto-loads — no Bob-style
  rules-folder workaround needed. Copilot has no settings.json or hook mechanism, so
  the settings/hooks/excludes stage is skipped entirely (memory rides the preamble's
  instructions); with no exclude mechanism either, the global emit warns when project
  installs exist (both preambles stack). Writing into `.github/` is safe by
  construction: the ownership manifest + claim-on-create never touch user files.
  Full lifecycle parity — setup wizard/TUI rows, web console deploy option +
  Harnesses rows, MCP wiring (`~/.copilot/mcp-config.json`, `mcpServers` with the
  CLI's required `type`/`tools` keys, global-only), doctor per-repo emit validation,
  rebuild-all, diff/restore, deactivate/reactivate/uninstall, footprint dial, and
  theme detection via the `copilot-instructions.md` sigil fallback.
- **User rules — `user-rules.md`**: a seed-once file beside AGENT.md for the user's
  own standing rules, obeyed with the same force as the laws (they may tighten a
  law, never repeal one). Same host-state contract as `context.json`: every emit
  seeds it once, never overwrites it, never records it in an owned manifest — so
  user governance survives updates, reinstalls, and theme switches; unlike
  `context.json` it is committable, so project rules can travel with a repo and
  bind the team. Named `user-rules.md` (not `rules.md`) because the neutral theme
  renders the laws themselves as "Rules". The context plugin and Claude hook
  eager-load it in discovery mode. A new **rule skill** drafts and triages rules
  (rule vs memory vs `context.json` vs already-covered), refuses law conflicts,
  promotes recurring feedback memories into trial rules with consent, and runs
  the review flow (graduate / demote / delete). Memory and notebook READMEs now
  route "share with the team" there instead of the regenerated laws.
- **Web console Rules page** (`#/rules`, right under Laws in the rail): list your
  rules with scope and trial chips, add/edit/retire them, graduate a trial rule,
  and watch a budget meter that turns amber as the always-loaded set grows. A
  **Promote to rule** control on memory facts turns a recurring lesson into a
  trial rule with provenance and deletes the source fact. Backed by
  `GET/POST /api/rules` + `/api/rules/promote` (token-gated); every write carries
  a content fingerprint and 409s when an agent session edited the file
  concurrently, and mutations splice one rule's block — the rest of the user's
  file is never regenerated.

### Fixed
- **On Windows, `geneseed build > log.txt` wrote an empty log.** Anything the harness ran as
  a child process — the builder behind `build` and `rebuild-all`, and the same builder behind
  the web UI's "build all" — had its output silently thrown away whenever the harness's own
  output was redirected to a file or a pipe rather than going straight to a terminal. In a
  terminal it looked fine, which is why it survived: the flag that suppresses console
  pop-ups also hands the child a fresh hidden console to print into when nobody has asked
  for the output to be piped. It is now applied only when the harness is capturing the child
  itself, which is the case it was added for; console pop-ups are still suppressed there.
  Found by the Node port — the same command printed the builder's summary line on one side
  and nothing on the other.
- **The golden acceptance harness could render into your real install.** `tests/golden.py`
  runs the generator over 259 cells, ~126 of which are `*-global` emits whose whole job is
  to write into a host's global config dir, and it sandboxes them by redirecting `HOME`
  and `XDG_CONFIG_HOME`. That was not enough: each host resolver checks its own relocation
  variable *first* and returns before ever consulting those paths, so anyone with
  `OPENCODE_CONFIG_DIR` set — the documented way to keep the harness in a git-tracked
  folder — had every global cell rendering straight into the real target. Reproduced
  against the pre-fix code: a single `opencode-global` cell wrote 135 files outside the
  sandbox. The cell environment now clears `OPENCODE_CONFIG_DIR`, `BOB_CONFIG_DIR` and
  `COPILOT_CONFIG_DIR`, plus every `GENESEED_*` knob except the one it sets itself —
  cleared by prefix, so a knob added later is neutralised by default. Four tests pin it,
  including one that re-derives the variable list from `_build_core`'s own source rather
  than trusting a hand-written list to stay current.
- **Every login launcher told you to start the web UI in the foreground**: the VBS,
  the `schtasks` task and the macOS LaunchAgent in SETUP.md (and its `autostart`
  web slice) all ran `geneseed web --no-browser`. Only `web start` daemonizes and
  writes the `.geneseed-web.json` pid record — bare `web` blocks in the foreground
  and records nothing, so the server that came up at every login was invisible to
  `web stop`, `web restart` and `web status`. They reported "no live server" while
  it kept serving; worse, `restart` then spawned a second daemon that could not bind
  the taken port, leaving three live processes and the *stale* one still answering.
  That is how a `web/dist` rebuild turned into hard MIME failures in the browser: the
  old server kept handing out the previous `index.html`, whose chunk hashes no longer
  existed on disk, and the SPA 404-fallback returned them as `text/html`. All four
  launchers now use `web start`, and the section says why in a callout.
- **Laws XXXVI and XXXVII render their Principle in the web ledger**: both shipped
  with no row in `LAW_META` (`web/src/pages/Laws.jsx`), the map that holds each
  rule's one-line Principle — display copy that lives nowhere else in the tree. An
  absent row falls back to `['craft', '']`, so the two newest laws showed a blank
  description and a wrong class chip while everything upstream stayed correct: the
  catalog served them, the page rendered, `LAW_CLASS` was complete, doctor and both
  suites were green. Rows added (XXXVI · security, XXXVII · process), and `doctor`
  gained the gate that was missing (`_law_meta_problems`): every rule in
  `universal.md` must have a `LAW_META` row with a non-empty principle and a known
  class that agrees with `LAW_CLASS`, and no row may outlive its rule. Sibling of
  the `LAW_CLASS` completeness gate added after Law XXXV shipped mis-classified —
  same failure shape, the other half of the pair. `DESIGN.md` now lists the six
  satellite edits a new Law drags along, so the next one is a checklist, not a
  rediscovery.
- **Claude/Bob emits no longer ship dead skill-table links**: CLAUDE.md/AGENTS.md's
  per-row skill/agent links (e.g. `.claude/skills/council.md`) were dead — the
  native layer writes each skill as a folder (`.claude/skills/council/SKILL.md`).
  `_strip_capability_links` already ran on this path, but `CAPABILITY_LINK_RE`
  only matched a BARE `agents/`/`skills/` prefix; the claude/bob project-scope
  render re-prefixes those tokens (`.claude/`, `.bob/`, `../`), which slid straight
  past the regex. It now tolerates an optional relative-path prefix (never
  `http(s)://` or a leading `/`), so the existing strip catches every prefixed form
  too — same fix benefits the OpenCode emits' own prefixed edge cases. `doctor`
  gained a matching check (`_claude_bob_emit_problems`): it previously validated
  the `files` build and the opencode-global emit but never the claude/bob per-repo
  emits, which is why this shipped unnoticed; `--validate-only --emit claude`/`bob`
  are clean again, and the stale SETUP.md "known limitation" note is removed.
- **Renamed DIR_* dirs in the portable bundle no longer orphan**: the bundle's
  owned dirs (`laws`/`agents`/`skills`, in their themed form) are wiped and
  rebuilt each run, but the wipe was keyed only to the CURRENT theme's dir name —
  if a theme ever renamed one of them between two builds into the same target,
  the old dir was never targeted and lingered forever. A new local marker
  (`.geneseed-srcdirs.json`) now remembers which dir name was actually used last
  time, so a rename is also pruned. (Shipped themes don't currently vary DIR_*, so
  this is future-proofing rather than an active drift; the global/Claude/Bob
  scopes' equivalent case — a lean-footprint standalone laws dir surviving a
  switch back to full — is already covered by the owned-file manifest.)
- **Bob installs now actually load the preamble/theme**: IBM Bob's only
  always-injected instruction channel is the rules folder — a global
  `~/.bob/AGENTS.md` is never auto-loaded (only a project-root one is), which left
  Bob installs with working skills but no harness voice. Both Bob emits now also
  ship the preamble as `rules/geneseed.md` (project `.bob/rules/`, global
  `~/.bob/rules/`). The Claude-only `claudeMdExcludes` key is no longer written for
  Bob (its Bob semantics are undocumented and a filename-keyed match would suppress
  the project's own `AGENTS.md`); a re-emit strips one left by an older install.
  Project-bypasses-global on Bob now rides on its native rule precedence: the
  workspace `rules/geneseed.md` shadows the same-named global rule.
- **Lean installs no longer report permanent phantom drift — and Restore no longer
  converts them to full**: everything that renders an "expected" copy of an install
  must render it at that install's OWN footprint, read from its `.geneseed-footprint`
  marker. Three callers did not. `diff` (and the Local-edits panel it feeds) rendered
  at `full`, so every lean install reported two edits it could never clear by
  rebuilding — `AGENT.md` (terse §1 digest vs the inlined laws) and
  `laws/universal.md`, which only the lean global emit writes. `doctor` validated the
  full emit only, so a lean-only regression could ship green. Worst of the three,
  `Restore` in the web console rendered at `full` too: discarding a local edit on a
  lean install rewrote `AGENT.md` with the inlined laws and DELETED
  `laws/universal.md` — silently promoting the install to a full footprint. All three
  now read the marker. Note that the web UI serves the code it was launched with:
  restart the daemon (`geneseed web restart`) after upgrading, or the panel keeps
  reporting the old verdict.

### Changed
- **The host-config wiring moved into its own module, `_build_settings.py`.** The emit was
  doing two unrelated jobs in one file: computing bundle content, and reconciling
  Geneseed's claim inside files you also edit — `settings.json`, `opencode.json`, the
  managed `CLAUDE.md` block — through JSONC parsing and surgical merges. The second job is
  not really part of generation at all: nine of its ten entry points are called by the
  *runtime* (deactivate, remerge, reactivate, uninstall, plus `exclude` and `mcp`), not by
  a build. Splitting them takes `_build_emit.py` from 1466 lines to 734 and leaves a layer
  whose dependency closure points one way only — nothing in it calls back into the render
  or emit code. Nothing moved namespace: `build.py` splices the new module alongside the
  others, so every existing call site resolves unchanged, and emitted output is identical
  across all 259 golden cells. If you monkeypatch any of it, patch `_build_settings` —
  patching another submodule's spliced copy binds a copy the real caller never reads, and
  a test now fails on that shape.
- **The generator's configuration now has one owner instead of five copies.** `build.py`
  splices its four `_build_*` submodules into a shared namespace, which gave each of them
  its own copy of `SRC`, `THEMES`, `ROOT`, `CONFIG`, `PLUGIN_SRC`, `WORKFLOW_SRC`,
  `COLOR_THEMES`, `CAPABILITY_LINK_RE`, `VENDORED_SKILL_DIRS`, the four
  `_<host>_config_dir` resolvers and the posture/mode selection — and forced a facade
  `__setattr__` that mirrored every write out to all four so that redirecting one
  actually reached the render code. `_build_core` now owns those names outright: they are
  held back from both its `__all__` and the splice, so no copy exists, and the mirror is
  deleted. Emitted output is unchanged — verified byte-for-byte against the previous
  revision across the full 259-cell matrix (14 themes × 9 emit modes × 2 footprints, plus
  every posture and mode). Two consequences for anyone working on the generator: read
  them as `_build_core.SRC`, not a bare `SRC` (a bare one now raises `NameError` instead
  of silently reading a stale copy), and redirect them by writing `_build_core.SRC` —
  `build.SRC` still reads but refuses writes, because `mock.patch.object(build, "SRC", …)`
  deleted rather than restored the attribute on exit and leaked the redirect into every
  later test in the process. A test now walks the suite and fails on any redirect of a
  shared-but-unowned name, the shape that quietly stops covering what it claims to —
  `_opencode_config_dir` was already in that state, one missing `cfg=` argument away from
  sending a global emit into the developer's own `~/.config/opencode`.
- **`docs/specs/`, `docs/reviews/`, and `docs/superpowers/` are local working docs
  now**: untracked from git and added to `.gitignore`. They are per-machine work
  artifacts (dated specs are drafted, executed, then dropped — the existing
  lifecycle); the repo's prose (README, DESIGN, SHIPPED) no longer links them as
  distributed folders, and SHIPPED.md states its spec links are historical
  pointers into that local record.
- **Bob installs stopped double-paying the preamble**: a per-repo Bob install's
  `.bob/rules/geneseed.md` is now a slim shadow stub instead of a full second copy
  of the preamble — the repo-root `AGENTS.md` (auto-loaded) carries the
  instructions, and the stub's only job is to shadow the same-named global rules
  file (Bob injects every workspace rule each turn, so the full copy doubled the
  install's fixed per-turn token cost). The global Bob emit no longer writes
  `~/.bob/AGENTS.md` at all — Bob never auto-loads a global one; `rules/geneseed.md`
  is the sole carrier — and a re-emit removes the stale copy an older install left
  behind. Existing installs heal on the next rebuild/upgrade.
- **Self-update is now `git pull`**: `geneseed upgrade`/`update`/`sync-self` fast-forward
  the install's own git origin (host-agnostic — wherever it was cloned from), doctor-gate
  the result (rolling back on failure), then rebuild — replacing the bespoke curl/urllib
  archive-zip download stack. A dirty tree or non-git checkout is reported (CLI message + a
  web info popup) instead of failing mid-run.

### Removed
- The offline `geneseed upgrade --zip <file>` path and the web "Offline package" download
  (`/api/offline-zip`) — use `git pull` directly.

### Added
- **Per-agent memory** — each capability agent now keeps durable lessons in
  `memory/agents/<name>.md`. Every agent spec reads its own file first at dispatch
  (step 0 of its procedure); the write-back is mechanical and lands on **all three
  hosts equally**: the OpenCode `geneseed-learn` plugin distils a finished subagent
  session into one per-agent lesson, and the claude/bob emits gain a `SubagentStop`
  hook that routes to the same Python path (`learn` reads the payload's
  `hook_event_name`). Unresolvable subagent name → silent no-op, never a wrong write.
- **`learn --consolidate`** — rebuilds `MEMORY.md` from the fact files on disk:
  re-indexes orphaned facts, prunes dead index lines, and reports duplicate
  descriptions for the user to merge (never auto-merged).
- **`dispatch` workflow** — a saved OpenCode workflow that decomposes a multi-domain
  goal, routes each subtask to its owning capability agent, and converges the
  results. Where a host has no `workflow` tool, the same shape runs model-driven via
  the parallel-agents skill. The **handoff envelope** (subtask goal, inputs, output
  contract; no commit/push — Law XX stays with the caller; gaps reported, never
  invented) is now written into `AGENT.md` for every emit, the OpenCode orchestrator,
  the parallel-agents skill, and the agent template.
- **Downgrade warning + stale-overrides notice**: re-emitting over an existing
  install now compares the deployed release (stamped in `.geneseed-version`
  alongside the fingerprint) against the source tree's `harness.config.json`
  version and prints a loud, warn-only notice when the deployed build is newer
  ("did you forget git pull?") — never blocks, since a deliberate downgrade must
  stay possible. `agent-overrides.json` is now stamped with `_version` at
  creation; the file itself is never rewritten on re-emit, but if it carries real
  overrides and its `_version` no longer matches the source, a one-line notice
  points you at reviewing them against the updated agent specs.
- **`build.py --validate-only`**: a dry run — full render, all doctor validations,
  and a sandboxed emit of the requested target, written to a temp dir and
  discarded. Exits non-zero on any problem, writes nothing real. (Note: `--emit
  claude|bob` currently reports known pre-existing dead skill-link problems;
  that fix is tracked separately.)
- **`build.py --sync-themes`**: fills any key `themes/_TEMPLATE.json` has but a
  theme JSON is missing — surgical line insertion in template order (no file
  churn), never removes extras, and exits 1 when it changed files so CI can use
  it as a check. The doctor's parity failure now points at it.
- **`AGENT_COLORS` theme key**: the OpenCode agent→colour-slot map moved from a
  hardcoded table in the emitter into `themes/_TEMPLATE.json` (and all shipped
  themes), so a theme can restyle agent UI grouping. Unknown slot values warn
  and fall back to `secondary`; themes missing the key fall back to the old
  built-in map.
- **Ask-tier bash for research agents**: `explorer` and `empiricist` now carry
  the same marker `historian` already had — OpenCode emits `bash: ask` (instead
  of deny) and Claude Code leaves Bash to its own permission prompts, so
  read-only searches (grep, git log) no longer dead-end. Every other read-only
  agent keeps the blanket deny.
- **`.opencode/` re-emits stopped wiping user files**: the project OpenCode emit
  now tracks what it owns in `.opencode/.geneseed-manifest.json` and prunes only
  stale owned files (write-before-delete), skipping user-authored files with a
  warning — the same claim-on-create model the Claude path always had. The first
  re-emit over a pre-manifest install treats existing files as yours and says so.
- **`harness uninstall` hardening**: a global uninstall now prints an inventory of
  any surviving PROJECT installs elsewhere (each is self-contained — its hooks call
  the shared checkout by absolute path, not the global config dir being removed —
  so nothing is touched, just listed with the exact `--target` to remove it too); a
  project uninstall now checks whether another host (Claude/OpenCode/Bob) also has
  an install at the same repo root and says so. A settings.json left with a
  leftover/locked owned file (Windows-plausible) no longer silently drops its
  `.geneseed-emit` marker — the marker is kept and the run is reported INCOMPLETE
  so the install can be found and retried. After every settings.json merge/unwire
  (emit, deactivate, uninstall), a new integrity check (`_settings_integrity_check`)
  verifies the manifest's claimed hooks/excludes actually match the file and warns
  (never auto-fixes) on drift or an unrecorded Geneseed-pattern hook left behind.
- **Project bypasses global harness**: when a repo carries its own Geneseed
  install, the same host's GLOBAL harness no longer double-loads there. For
  Claude/Bob a project emit writes the global preamble into `claudeMdExcludes`
  (native, repo-scoped) and the global SessionStart context hook stands down via
  an up-walk marker check — so a session started anywhere in the repo gets the
  project harness only, and the global one elsewhere. OpenCode already scopes its
  context to the cwd (the context plugin dedups), and its `instructions[]`
  preamble double-load remains the documented harmless cost (moving it would
  strip subagents of the laws). Opt out — restore stacking — with
  `GENESEED_STACK_GLOBAL=1` (honoured at emit and in the hook).
- **Law XXI — Commands Must Return**: a non-interactive-shell law forbidding
  commands that hang on a TTY (interactive prompts, pagers, REPLs, editors,
  unbounded processes) and directing the agent to the non-interactive form
  (`--yes`, `--no-pager`, piped input, bounded long runs). Brings the law count
  to 21. (Distilled from awesome-opencode's *Shell Strategy* plugin.)
- **Context plugin — self-awareness & command discovery**: `geneseed-context`
  now surfaces the session's live model (read from the transcript, with a
  `GENESEED_MODEL` fallback) and the project's runnable command targets
  (`Makefile`, `package.json` scripts, `justfile`, `Taskfile`) in the injected
  PROJECT CONTEXT block. (Distilled from awesome-opencode's *Model Announcer* and
  *Command Inject* plugins.)
- **`geneseed-notify` plugin** (OpenCode): a fifth plugin that sends a native,
  dependency-free OS notification (macOS `osascript`, Linux `notify-send`, Windows
  PowerShell) when the agent finishes a turn — gated by `GENESEED_NOTIFY_MIN_SECONDS`
  (default 30) so only genuinely long runs ping, and skipping subagent/throwaway
  sessions. Toggle with `GENESEED_NOTIFY=off`. (Distilled from awesome-opencode's
  *Opencode Notify*.)
- Three learning skills that teach the user rather than do the work for them:
  - `crash-course` — go from zero to functional in a skill fast: what to learn
    first, what to ignore, and the one high-leverage exercise.
  - `drill` — turn shaky knowledge into reflex through Socratic practice on
    realistic mistakes, withholding the answer until the user has tried.
  - `decode` — make confusing material click via one keystone sentence, an
    everyday analogy, and a three-question comprehension check.
  These join `learning-path`, `gap-detector`, and `feynman`, bringing the
  skill count to 33.

## [2.0.0] — 2026-08-17

*Published to npm as `geneseed@2.0.0` on 2026-08-17, by hand — npm's trusted-publisher screen
needs a package that already exists, so the first release could not come from the workflow that
gates every one after it. `harness.config.json` and `package.json` both read `2.0.0`, which is
also the version this build stamps into every bundle it emits.*

*⚠ The bump itself was the last thing this release found. Moving the label reddened 224 of 259
recorded emit cells, because the configured version is stamped into two places and only one of them
was ever blanked before comparison: `.geneseed-version`'s `[release …]`, and — undestamped until
now — `"_version"` inside the `agent-overrides.json` stub in every bundle. It hid because the sweep
that added the first arm hunted the bracketed spelling, and because `1.0.0` and `2.0.0` are the same
length, so the file size never moved. Left unfixed, the frozen corpus would have pinned this project
at `1.0.0` forever — every bump, not just this one. The comparison now blanks both sites; no recorded
byte was edited. See `docs/limits.md`.*

### ⚠ Breaking — RE-INSTALL, do not upgrade

**If you installed Geneseed by cloning this repository, install the npm package fresh instead
of pulling this release into your checkout.** The reason is specific, and it is about your
hooks rather than about the code:

- A machine whose last emit ran through the old Python driver has a machine-wide hook shim at
  `~/.geneseed/bin/geneseed-hook` whose body names your checkout's `rituals/harness.py`.
  This release deletes that file. Pull 2.0 into that checkout and the shim points at nothing.
- **A dead gate does not shout.** `git-gate` (Law XX — approval before a commit or a push) and
  `rule-gate` (Law VI — writes into your memory store) return 0 on *every* path and deliver
  their verdict as a JSON document on **stdout**. No JSON, no verdict: the tool call proceeds
  with nothing asked. A gate that cannot launch does not fail closed, it simply stops being
  consulted — which is the failure you would rather find in release notes than in a diff you
  did not approve. (The two gate commands are emitted without a `|| exit 0` tail, unlike the
  `context` and `learn` hooks, so the launch failure itself is not swallowed. The missing
  verdict still is.)
- **`geneseed doctor` catches the dead pointer.** Its shim check reads every quoted path back
  out of the shim body and reports any that does not exist — `[shim] … pointed at …, which
  does not exist — every hook in every install was dead`. That is the state a pulled checkout
  leaves. It is *not* a check for "you are still on the old shape": a clone you leave untouched
  keeps a shim whose two baked paths both still exist, so doctor is quiet about it and the
  classification lives in `migrate` instead.
- **`geneseed migrate` is the repair**, and it is the supported path if you would rather move
  an existing machine than start clean. It surveys every active install first and writes
  nothing until the survey passes; it re-emits each one in *its own* theme, emit, footprint,
  posture and mode; it refuses the whole run rather than guess at an install whose marker it
  does not recognise; it copies every settings file it will touch and rolls all of them back if
  any install fails, so you are never half-migrated; and it reports — never rewrites — hooks it
  did not write and login-autostart entries you created by hand. `--dry-run` prints the plan.
  A second run is a no-op. See *Migrate an existing install to npx* in the docs.

Either way, run `geneseed doctor` afterwards and confirm it reports no `[shim]` row.

### What this release actually guarantees

**Less than the previous one, and this is the honest place to say so.** Until now there were
two implementations of this harness side by side, and three harnesses ran both on every cell
and compared every emitted byte, both streams and the exit code. That second implementation is
deleted. What replaced it is a **recording** of the answers it gave, frozen under
`tests/__snapshots__/` and replayed against the code that ships.

A green replay says *this code still answers what it answered when the recording was taken.*
It does not say the answer was ever right: where the two implementations agreed and were both
wrong, the recording froze the agreement, and there is no longer a second party who could
disagree. The recordings also cannot be re-taken — every program that could write one is gone,
and the replayers refuse to record — so a change that moves a recorded byte is a finding rather
than a step. `docs/limits.md` is the standing list of what that costs, row by row, including
four strings that are known to be wrong and are now permanently unfixable.

*⚠ Superseded before publication. The emit, cli and web corpora were retired on 2026-08-17 for
exactly the reason this section admits — see 2.1.0 → Removed. The paragraph above stands as
the record of what was believed at the time; what this release guarantees is the shorter list
there.*

### Removed

- **The second implementation.** 85 Python files, and with them the full-screen curses panel
  (`tui` and `menu` are now verbs that refuse it by name and print the command list), the
  Python launchers, and every `.py` in the tree — there are zero left.
- **The last Python inside a bundle.** The `token-report` skill shipped one script; it is now
  `scripts/token_report.mjs` and runs under `node`. Nothing a bundle installs needs an
  interpreter on any host, theme or footprint.
- **Python as a dependency of anything.** Including the one command you must always be able to
  run: `geneseed upgrade` no longer shells out to an interpreter to update itself.

### Added

- **Three verbs that were never subcommands of the old CLI**, because they are new faces on
  capabilities that had only ever been web endpoints:
  - `geneseed catalog agents|skills|laws` — everything this harness ships, each with its
    one-line purpose and lifecycle status.
  - `geneseed mcp` — the MCP servers wired into each active install, and the presets on offer.
  - `geneseed memory list|rm` — the facts the agent reads, and removal by name.
- **A package with zero runtime dependencies.** No `dependencies`, `peerDependencies` or
  `optionalDependencies`, and a test that fails if any appear. Node 22.3.0 or newer, three
  commands (`geneseed`, `geneseed-hook`, `geneseed-build`), and the standard library.

### Changed

- **All 25 subcommands and all four hook verbs answer from Node**, along with every web-console
  endpoint and both generators. Nothing is left behind an interpreter.
- **`docs/port-ledger.md` is now `docs/limits.md`.** The file stopped being a ledger of a
  migration in progress and became the standing answer to *what does this tool not prove about
  itself?* — which outlives the port that started it. Read it before trusting a green suite.

## [1.0.0] — 2026-06-13

First stable release. The harness, its tooling, and the local web console are
feature-complete and validated by a dependency-free CI (doctor + unit/node/web
suites) on Linux and Windows.

### Harness
- One neutral `src/` rendered by a stdlib-only generator (`build.py`) into 14
  themed, tool-agnostic bundles; structure stays theme-independent.
- 20 universal laws, 16 capability agents (6 execution + a 10-seat debate council),
  30 skills, the one-fact-per-file memory convention, and the agent's sovereign
  notebook.

### Tooling
- `geneseed` launchers for bash, cmd, and PowerShell; run-from-anywhere via
  `link`/`unlink`; `bootstrap`/`upgrade`/`sync-self` with SHA-pinned, self-healing
  updates.
- `doctor` (tokens, links, theme parity, authoring gates, bundle drift), `diff` +
  improvements export, `status`/`version`, a curses TUI with a native-Windows VT
  backend, and MCP wiring.

### Web console
- Local, offline, installable (PWA) browser UI over the deployed harness: Dashboard,
  Library, Graph, Docs, Specs, Changes, Doctor, Themes, Settings, About, plus a
  Spotlight search and a streaming job console. Background daemon; `127.0.0.1`-bound
  with a per-session CSRF token on every mutation.

### Adapters
- OpenCode native agent/skill mapping and four plugins (context, learn, guard,
  workflow); a Claude Code hook adapter.

### Documentation & quality (this release)
- Added a whole-project review (`docs/reviews/`), a `SHIPPED.md` capability registry,
  and a `docs/web-ui.md` console guide; demarcated `docs/superpowers/` as an archive.
- Added `themes/_TEMPLATE.json` + a theme-authoring guide, routed every theme
  enumeration through a single `build.theme_files()` helper (scaffolds excluded).
- Tightened the safety net: fixture tests for all three emit modes, self-tests for
  the doctor parity gate, the `context_delivery` node suite wired into CI, and a
  universal `prefers-reduced-motion` pass in the web UI.
- Removed a leaked authoring note from Law VII.

### Known follow-ups
Structural refactors identified in the review remain as post-1.0 work: generating the
`AGENT.md` capability tables from `src/`, unifying the three emit paths in `build.py`,
a route table for `web.py`, and replacing the `harness.py` namespace-merge facade with
explicit imports. None affect behaviour today.

[1.0.0]: https://github.com/Arylmera/Geneseed/releases/tag/v1.0.0
