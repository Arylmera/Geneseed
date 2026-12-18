---
group: understand
order: 8
title: "Enforced vs. asked"
kind: "concept"
section: "Day to day"
description: "What is guaranteed by code, and what the model is only asked to do."
---
Geneseed gives your agent two kinds of instruction, and it matters which kind you are relying on.

- **Enforced.** A hook (Claude Code, Bob, OpenClaude, Antigravity) or a plugin (OpenCode) runs *before* the action, looks at the command or the file about to be written, and can stop it. The model cannot talk its way past it: the check is code, not a request.
- **Asked.** Text in the root rules file (`CLAUDE.md`, `AGENT.md`, `AGENTS.md`). The model reads it every session and usually follows it. Nothing guarantees it.

> **You already know this:** a failing CI check versus a line in `CONTRIBUTING.md`. Both say "do not merge untested code". Only one of them actually blocks the merge.

Most of the harness is *asked*. A few rules, where one mistake is expensive and the bad action is easy to recognise, are also *enforced*.

### What is enforced, per host

<!--harness:claude-->
*(Claude Code only)*

On Claude Code and OpenClaude the hooks never block silently. They make the host **ask you**, with the reason shown:

- **Real data loss**: a force-push or delete of `main`/`master`/the remote's default branch, force-moving one off commits nothing else holds, `branch -D` of an unpushed unmerged branch, a `reset --hard` abandoning unpushed commits, `checkout --`/`clean -f` and the like over uncommitted work (`reset --hard` over it passes), a stash dropped, the reflog pruned, an `rm` of files git cannot restore. Judged against the repository's real state, so the same command on a clean tree passes; when the gate cannot tell, it asks. Wired in every build.
- **Commit and push**: every `git commit` and `git push`, including chained one-liners and `git -C <path>`. This question belongs to the **process** pack. Build without it and the git gate stays wired. Only this question goes away, and destructive git is still caught.
- **A scan of a whole filesystem**: a recursive `find`, `du`, `grep -r`, `rg` or `Get-ChildItem -Recurse` rooted at `/`, `/c` or `C:\`, which in Git Bash walks every drive for hours. Wired in every build.
- **Credentials**: a write or edit whose content looks like a real key (AWS, GitHub, Anthropic, Slack, or a private-key block), anywhere except a `.env` file; and any write to a key, credential or git hook file (`~/.ssh/`, `*.pem`, `.git/hooks/`, `.netrc`, `.npmrc`…), by a write tool, an MCP write tool or a shell redirect. A read stays free.
- **An act that reaches other people**: `npm publish` and its pnpm and yarn forms, `gh release create` or a `gh api` POST to `releases`, and `gh pr merge --admin`. A dry run, `npm pack` and a plain `gh pr merge` pass. Wired in every build.
- **Your rules and memory**: any write by the agent to `user-rules.md` or to the memory store. Whether something is a standing rule or a fact to remember is your call.
- **The first write in an application with no ownership setup**: in a repo with a build manifest whose root `AGENTS.md` has no `## Ownership` section, the session's first write is refused once, as a reminder rather than a gate, with the reason sent to the agent rather than to you: it then asks you to set [ownership](../concepts/ownership.md) up now, skip this session, or skip in this repo until you ask. Off per repo with `mode: off`, for you alone in one repo with `Setup: declined <YYYY-MM-DD>` in `.geneseed/ownership.md`, per install with `--no-ownership-gate`.
- **The checks you are judged by, and the gates' own switches**: a write to a file listed in `.geneseed/protected-checks.txt`, to the done gate's list, or to a file that can switch a gate off (the hook settings, `excludes.json`, a gate marker in `AGENT.md`, the hook shim). You get a prompt. A shell write counts too, for the common forms: `>`, `>>`, `tee`, `sed -i`, `cp`, `mv`, `rm`. A script or an interpreter's inline code is not seen, so run the checks in CI as well.
- **Ending a turn without the proof**: only in a project whose `.geneseed/done-checks.txt` lists at least one check; a file that lists none turns the gate off for that project. A turn that edited files is sent back once if a listed check has not passed since the last edit, with the owed checks as one command line to run. A later stop in the same turn ends it, and you see a warning naming the checks still unproven (Antigravity sends the turn back up to 3 times per prompt, after each new edit). A sub-agent is held to the same proof when it stops. Without that file, Geneseed infers the checks from the project's manifest (`package.json` scripts, Maven, Gradle, `pyproject.toml`, `Cargo.toml`, `go.mod`): you get a warning when a turn ends without them, but the turn is not stopped.

If a gate crashes, it asks instead of letting the call through. If it cannot start at all (a deleted or broken shim) or times out, Claude Code blocks the call instead: see [Troubleshoot hooks](../reference/troubleshoot-hooks.md) to recover. Other shell commands go through Claude Code's normal permission flow; an `rm` of files git cannot restore is the real-loss case above.

**Bob** runs one combined gate and has no "ask": it refuses with exit code 2, and only for the rules whose Bob cell says *block* in [Rule enforcement, by host](../concepts/enforcement-table.md). The commit/push check becomes a log line, and the call goes through; so does an admin merge, while a publish or a release is refused. The ownership gate also refuses with exit 2, but once: the same write passes after you answer. For what was checked against Bob itself, see [What is verified](../concepts/host-matrix.md#what-is-verified).

**Antigravity** runs the same combined gate and asks with `force_ask`: a prompt in an interactive session, refused automatically in a headless `agy -p` run. Every `git push` asks there, on your own branch too, because a sub-agent's call looks the same as the session's. The ownership gate denies the first write once. A gate that cannot start refuses the call, through a tail in its command, since Antigravity itself would let the call through. See [Install for Google Antigravity](../guides/install-antigravity.md).

<!--/harness-->
<!--harness:opencode-->
*(OpenCode only)*

On OpenCode, two mechanisms enforce rules:

- **OpenCode's own permission prompt**, which Geneseed configures in `opencode.json`. It asks you before `git reflog expire`, `git gc --prune`, a force-push or delete of `main`/`master`, `npm publish` and its pnpm and yarn forms, `gh release create` and `gh pr merge --admin`, and, when the **process** pack is on, before every commit and push.
- **The guard plugin**, which blocks outright: writes to key, credential and git hook files (`id_rsa`, `*.pem`, `.ssh/`, `.git/hooks/`, `.npmrc`…) by any tool that does not only read, a publish, a release or an admin merge the permission prompt cannot see (behind a wrapper such as `env`; OpenCode 2 asks instead), catastrophic commands (`rm -rf /`, `rm -rf ~`, formatting or overwriting a disk), every other real data loss (the same state-aware decisions as the hook), a recursive scan of a whole filesystem (`find /`, `du -sh /`, `Get-ChildItem C:\ -Recurse`), and any change inside a folder your wiki marks `protected`. It also refuses the first write to `user-rules.md` or memory once. Re-issue the write and it goes through. And in an application repo with no `## Ownership` section in its root `AGENTS.md`, it refuses the session's first write once, so the agent proposes the [ownership](../concepts/ownership.md) setup (off with `mode: off`, a personal `Setup: declined <YYYY-MM-DD>` line in `.geneseed/ownership.md`, or `--no-ownership-gate`).

The guard only warns on `.env` edits. It checks credentials by **file path**, not by content, so a key pasted into an ordinary source file is not caught here. One caveat about the process pack: a rebuild without the pack removes the `git commit*` entry only when Geneseed recorded adding it. An entry you typed, or one from an install made before 5.2.0, stays and is reported; `--prune-gates` removes the second kind.

<!--/harness-->

**Protected wiki folders** are blocked only on OpenCode. On Claude Code, Bob, OpenClaude and Antigravity they are an instruction the model reads. A **plain bundle** installs no hooks or plugins, so everything in it is asked.

Everything else, from "verify before you claim it works" to every practice in the doctrine packs, is asked on every host. In a folder you exclude with `geneseed exclude add <folder>`, the gates stand down too.

### Why not enforce everything

A gate sees one tool call: a command string, or a file path and its content. It cannot see whether the agent read the docs, checked its claim, or planned before acting. Most rules are about judgement, and no pattern can check judgement.

The patterns that do exist are deliberately narrow. A gate that fired on every hash or lockfile would get allow-listed within a day and then protect nothing. A narrow gate that fires rarely stays switched on. Each gate also costs time on every tool call it matches; `AGENTS.md` in the repository says how to measure it.

### What the harness does not do

- **It does not make the model smarter.** It gives the same model better instructions and a few guard rails.
- **It does not check facts.** The rules tell the agent to verify before asserting. Nothing confirms that it did.
- **It does not review code on its own.** The reviewer agent runs when you or the agent ask for it, not on every change.
- **It is not a sandbox.** A destructive command that matches no pattern runs like any other. Your host's own permission settings still apply on top.

---

**Where next:** [Install it](../guides/install.md) · [The rules in detail](../concepts/rules.md) · [Every rule, mapped to its host](../concepts/enforcement-table.md) · [Glossary](../reference/glossary.md)
