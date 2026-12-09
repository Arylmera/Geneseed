---
group: concepts
order: 16
title: "Foreman mode"
kind: "concept"
section: "Working together"
description: "Direct or foreman: whether the session does the work or hands it to a task worker."
link: {"hash": "#/installs/hosts", "label": "Set the mode on Installs →"}
---
**Mode** decides how work gets executed in a session. Two modes ship: **direct**, the default, where the agent does every task itself, and **foreman**, where the session hands each task that would block it to a background [agent](agents.md) and keeps talking to you while it works.

> **You already know this:** a tech lead with a team. Quick questions get answered on the spot; a real feature becomes a ticket that someone builds on a branch, and the lead reviews the result before it is merged.

Mode is chosen at build time, so it does not drift mid-session, and kept across every rebuild and re-theme. It is separate from [posture](collaboration.md) (the relationship register), the doctrine packs ([Rules](rules.md)) and [footprint](footprint.md). It is also separate from a [loop](loops.md) — a task worker or a pipeline is a one-shot run for a single task, committed only on its own branch and merged by the session once you accept; a loop is a long-running state machine that commits each validated iteration on its own branch.

### direct — the default

The agent works every task itself, turn by turn, and you talk to it from start to finish. Keep it unless you want the session to manage work for you.

Before an edit, it scores the change's risk on the scale a [loop](loop-risk.md) uses: the highest weight among the kinds of action the change holds, checked against the install's trust preset (`--trust`, `balanced` by default). A silent change goes ahead; a soft one goes ahead and is listed under "to review" in its final summary; a blocking one waits for a plan you approve. So does an ambiguous ask, or one with several steps it could delegate. Otherwise, a clear change confined to one area of the code, a hotfix for one, goes straight through whatever its length.

The session scores in its head and writes nothing down, so a silent change costs no extra tool call. When the turn ends, the real diff of the files it wrote is scored against HEAD: more than 20 deleted lines makes it blocking under `balanced`, and the session is sent back to ask your approval, once per commit and kind of reason. A session may still write a declaration to `.geneseed/risk-card.json` at the repo root (ignored by git): the kinds of action, the files it means to write (globs allowed), the commit it starts from and the preset. Then the diff since that commit is scored against it; it can only raise the score — a file outside the write set, more than 20 deleted lines, a file the card lists under `contracts` — and a rise that makes the change blocking while the declaration was not sends the session back, once per card. Claude Code and OpenClaude do it in the `Stop` hook ([Hooks](hooks.md)); OpenCode says it on the next request, because a plugin cannot block a turn's end. Bob and Antigravity have the scoring in the mode's text only. Foreman is not judged, and a repo with a `LOOP.md` is skipped.

It may hand one piece of a task to an [agent](agents.md), case by case: a piece a few lines can describe, that needs none of the conversation's history, and that either means reading much the session will not need again or matches that agent's expertise. It keeps a piece whose context it has already read, or one that needs back-and-forth with you. A `light` or `standard` agent also saves model cost when the install routes [tiers](agents.md#model-tiers) (`--tiers auto`); a `strong` one runs on your session's model, so it gets only work that needs much reading or its expertise. One writing agent runs at a time, in your tree, and never commits; read-only ones may run side by side. There is no systematic review: a reviewer runs when you ask or when the risk is blocking. Every brief, a single one too, follows the handoff envelope of the `parallel-agents` skill, which passes `file:line` pointers and short excerpts rather than whole files. Without a dispatch tool (Bob Shell), the session does the piece itself.

Foreman differs in kind: it triages every task and delegates systematically, with a blind review.

### foreman — a session that triages

The session sorts every request:

- **Delegated** — handed to one **task worker** running in the background. The session tells you it is running and stays free to answer you. A task is delegated when any one of these holds: it will run a command longer than about a minute (a test suite, a build, a canary), it can run beside work already in flight while you keep talking, or it will change five or more files.
- **Inline** — none of those holds: a question, a read-and-explain, an edit to up to four files with a quick check, a short investigation. Done directly, as in direct mode.

When the session is unsure, it does the task inline. A worker is not free. It starts with its own instructions and tool list (about 80k tokens on Claude Code, measured in November 2026), reads them again on every turn, and its diff gets a blind review. Over a month of sessions, a commit made in foreman mode cost about 55 % more tokens than one made in direct mode. So the session delegates only what pays that back: a task that would block it, work that runs beside other work, or a change large enough to fill a context of its own. The test is still a count, not a feeling, so the host's own habits cannot move it. The session always starts a worker as the `developer` agent, never as a general-purpose one, because only that agent's spec carries the task-worker bounds.

### No dispatch tool, no foreman

Foreman needs a tool that can start a writing (`developer`) worker: `Agent` on Claude Code and OpenClaude, `subagent` (V1: `task`) on OpenCode, `spawn_subagent` on Bob, `invoke_subagent` on Antigravity. For what was checked on Antigravity, see [What is verified](host-matrix.md#what-is-verified). When the session holds no such tool, it works as in direct mode: it does each task itself, one at a time, in one tree, and tells you so once.

The check is on the tool the session holds, not on the host, because the same install can run with and without that tool. Bob IDE and Bob Shell (the terminal CLI) read the same `~/.bob` install, so a build cannot tell them apart. Bob IDE 2.2.3 gives `spawn_subagent` only when the `session.subagents` setting is on (the default) and only to a mode whose groups hold `subagent`: the built-in `agent` and `plan` modes can start every subagent. The `ask` mode holds `spawn_subagent` too, but it may start only `explore`, so it cannot start a worker and Foreman runs as direct there. Bob Shell has no subagents, no worktrees and no parallel dispatch; this is reported by Bob Shell itself, not read in code, because IBM does not publish Bob Shell on npm.

Bob's `start_subtask` (the `subtask` group, held by the `agent` mode) does not count as a Foreman dispatch tool: it appears to make the parent wait until the subtask ends, which blocks the session. That is inferred from the bundle, not observed live.

### The task worker

A task worker is one `developer` agent in its own git worktree. It explores, implements and tests in a single context, loading skills as it needs them, so nothing it read is lost in a hand-off. While it iterates, it runs the targeted test file with output to a file. It reads only the count line and the failing test names. It waits for a background run's completion notice and never polls it. Two countable bounds stop it, and the task-worker section of the `developer` spec sets their numbers. When the same test stays red run after run, the worker returns `STATUS: ERROR` with its findings. When its context or its count of proof runs gets too large, it commits its work in progress. It then returns `STATUS: RELAY` with a handoff note: the failing tests, what it tried, the next step. A model cannot see its own context, so on Claude Code, OpenClaude and OpenCode the gates measure it (Antigravity's payload names no agent type, so no gate measures a worker there): past the ceiling they refuse the worker everything but committing ([Hooks](hooks.md)), and the done gate does not judge a report that opens with `STATUS: RELAY`, because the next worker owes the checks. The ceiling follows the install's `--context-window`: 300k tokens on `1m`, 150k on `250k`, 120k on `200k`. Over a month of measured workers on 1M windows, the old 150k bound was never acted on, and one relay at 300k would have saved 20 to 40 % of worker cost. On a smaller window the host compacts long before 300k, so the ceiling there is 60 % of the window: past a worker's own start, before the compaction. That 60 % is reasoned, not measured. Set `--context-window` to the window of the model you run. The session hands the task off to a fresh worker on the same worktree and branch, with that note. A hand-off is no failure. After a first worker's `STATUS: ERROR`, the session hands off once, with the findings. The mode caps the hand-offs per task, and the ledger line counts them. Past the cap, or on an error from a worker that took a hand-off, the session takes the task to you.

A worker can lead a small team inside its own worktree. It can start read-only helpers (`explorer`, `researcher`) at any time. It can also start writing **sub-workers**, each in its own worktree branched from the worker's branch. The worker commits and merges their branches into its own branch, locally, and re-runs the proof after each merge. *Consent Before Push* names this as a batch. The git gate lets a commit or merge through without a prompt only when all of these hold: the host marks the call as a sub-agent's (Claude Code's `agent_id`), the directory is a linked worktree, and its branch is not shared (`main`, `master`, `develop`, `development`, `release/*`, `hotfix/*`, a remote's default, or the branch the main checkout has, in any letter case). The command may hold only adds, read-only git commands, a plain `git fetch` (no `a:b` refspec, no option that names a program) and plain commit or merge arguments with one quoted message, after at most one `cd`; anything that can run a second command (`(`, `@`, `$`, `{`, a backtick) asks. A session that only runs in a worktree, as the desktop app's do, is judged by the own-branch pass instead ([Hooks](hooks.md)). A push still asks everywhere. Bob sends no sub-agent field, so Bob still logs its warning. Antigravity sends none either: a worker's commit there is judged like any session's, and every push asks. On OpenCode the static `git commit*` permission still asks, because a permission glob sees only the command, not the worktree. The gate reads the command, not git's own hooks: a `post-commit` hook or a `core.hooksPath` can push on commit, on any branch, as it always could. Nesting stops at two levels below the session: session → worker → sub-worker. A sub-worker starts nothing. A lead holds every member's result before it ends. The blind reviewer is still the session's, never the worker's.

| Host | What caps the depth |
| --- | --- |
| Claude Code | the install writes `env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH = "2"` into its settings file, only when the key is absent (Claude Code allows three levels by default) |
| OpenCode | the install writes a top-level `"subagent_depth": 2` into `opencode.json`, only when the key is absent |
| OpenClaude | nothing in the host: its source has no such cap (checked on 0.31). The rule text is the only bound |
| Bob | Bob itself: a subagent cannot spawn another (`spawn_subagent` is forbidden to subagents, read in Bob IDE 2.2.3), so one level only, session → worker, and no sub-workers. A Bob worker does the work itself. Bob Shell has no subagents at all (reported by Bob Shell itself, not read in code) |
| Antigravity | nothing the install writes; for what the host does, see [What is verified](host-matrix.md#what-is-verified) |

A value you set yourself is kept. On Claude Code and OpenCode, the value 2 is read as session → worker → sub-worker; that reading is the design's, not yet observed live on either host.

When a worker returns green with a diff that touches two or more files or changes logic, the session sends a `reviewer` only your request and the diff — never the worker's reasoning — for a blind check. A failing verdict goes back to the same worker, with all its findings in one message and without delay: a worker that waits more than a few minutes loses its prompt cache and pays its whole context again when it resumes. A task gets one full review and at most one delta review, which sees only the diff since the last review. Non-blocking findings are fixed by the worker and proven by the session's re-run, with no new review. A task that still fails the delta review comes to you. One task once went through six reviews before this bound.

The session keeps a ledger in its notebook (`notebook/foreman-ledger.md`), one line per task: the task, the agent id, the worktree and the state. A correction, a follow-up or a reviewer finding goes back to **the same worker**, which resumes with everything it already knows. Each host resumes a worker its own way:

| Host | How the session resumes a worker |
| --- | --- |
| Claude Code | `SendMessage` with the worker's id or name |
| OpenCode | the `subagent` tool with the worker's `sessionID` (V1: the `task` tool with `task_id`); the TUI shows `↳` on such a call. The same call without `sessionID` (V1: `task_id`) starts a fresh worker |
| OpenClaude | `SendMessage`, only in its agent-teams mode (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS` or `--agent-teams`); otherwise no resume |
| Bob | no resume: each `spawn_subagent` call starts a fresh subagent |
| Antigravity | no resume tool known: `invoke_subagent` starts a subagent |

A new worker starts only when the old one cannot be resumed, and it receives a note of the ask, the diff so far and what was tried.

A worker that the official superpowers plugin supplies (`dispatching-parallel-agents`, `subagent-driven-development`, `executing-plans`) is bound by the same brief: the session writes it by the Brief checklist, and the Workflow provider block of the instructions file says so when the [superpowers kit](superpowers-kit.md) is off.

A new task gets a new worker by default. The session may give it to an idle worker whose own task is already merged or dropped, when the new task works in the same files and that worker's context is still under the size the mode sets. The worker then starts the new task on a new branch from the current BASE. It gets the full brief that any new worker gets (BASE, write set, proof commands, the Brief checklist), and the session checks its write set against every task in flight. The session writes its reason (same files, context size) in the new task's ledger line. Otherwise it starts a new worker. A worker never holds two live tasks at once. A worker past that size, or whose last task touched other code, retires.

### Status lines

A worker reports one line at start and on each change: `T<n> · <task> · files: <write set> · <state>`. On Claude Code it sends that line to the session with `SendMessage`; OpenClaude can do the same only in its agent-teams mode. OpenCode and Bob have no channel back to the session, and on Antigravity none is wired, so there the worker writes the line to its own file, `notebook/foreman/<task>.status`, which no other agent writes. The session reads all status files with one command, and only at two moments: before it starts a worker near the same files, and when a worker returns. When two write sets overlap, the session decides: one worker waits, or one worker owns the file. It records that decision in the ledger.

> **Why not a crew by default?** Splitting a task by role — one agent reads, the next builds, the next tests — passes each result on as a summary, and the next agent reads the code again. Anthropic's guide [When to fold subagents into your main agent loop](https://claude.com/resources/articles/building-agents-when-to-fold-subagents-into-your-main-agent-loop) found one loop with skills usually beats that, and keeps separate agents for verification, parallel work and context that would overflow. The blind reviewer is that kind of split.

### What a pipeline is

A **pipeline** is the opt-in alternative: a small crew of agents working one task in isolation. The session runs one when you ask for a pipeline or a crew, or when a large task needs several specialists. The minimum crew depends on the task:

| Task | Minimum crew |
| --- | --- |
| development | `explorer` (analyses the request) → `developer` → `tester`, plus a lint check |
| documentation | `explorer` → `docs` |
| research | `explorer`; add `researcher` when the question leaves the repository |
| review or audit | `reviewer` + `skeptic` |

The session does not run the crew itself. It starts one **crew lead** in the background, the `crew-lead` agent, and goes back to you. The crew lead picks the crew from the whole agent roster — `security`, `architect`, `performance`, `reviewer` and so on, as the task needs, never fewer than the minimum — and passes the work from one agent to the next. On Claude Code each crew member is its own subagent. On a host where the crew lead cannot start subagents, it plays each role in turn. The pipeline page of the `parallel-agents` skill has the table per host.

The crew works in its own git worktree and branch. When worktrees are unavailable it falls back to the main tree, one pipeline at a time, and says so. Two pipelines whose sets of files overlap do not run at once.

Inside the crew, the developer implements and the tester runs the tests and lint. Failures go back to the developer for at most two repair rounds, then to one fresh developer carrying the tester's findings; if that fails too, the crew stops and reports the failure, leaving the branch for you to inspect.

### Nothing lands beyond the worker's branch

A worker or crew commits only in its own worktree, never pushes, and never merges outside its own branch. When it is done, it hands back that branch: its local commits (its own, and its sub-workers' merges) and any uncommitted work. Each comes with the raw test and lint output and the list of files it changed. Then the session:

1. re-runs the tests and lint itself — its log is its own account, not proof;
2. shows you the diff from the base it recorded, and the green output;
3. commits and merges **only once you accept**.

Push, and every merge beyond a worker's own branch, belong to the session alone, under *Consent Before Push*: the session pushes the worker's branch and lands it on the main branch through a pull request with green checks ([Rules](rules.md)). A worker or crew that cannot get to green reports back instead of landing broken work.

You can also start a pipeline without foreman mode: ask the agent to "run a pipeline" for a task, and the `parallel-agents` [skill](skills.md) takes it from there, through its pipeline page. `/pipeline` still works until 6.9.0.

### How to set it

- **Setup wizard** — asks for mode alongside voice, posture, doctrine packs and footprint:

  ```bash
  geneseed setup
  ```

- **Web console** — the per-install **Mode** dropdown on the Installs page, then **Apply**.
- **Command line** — with the emit target of the install you are changing; switch back with `--mode direct`:

  ```bash
  geneseed build --emit claude-global --mode foreman
  ```
