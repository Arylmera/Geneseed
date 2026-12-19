---
group: concepts
order: 25
title: "Rule enforcement, by host"
kind: "concept"
section: "Harness"
description: "Every law and doctrine rule, and what each host actually does about it."
---
[Enforced vs. asked](../understand/enforced-vs-asked.md) names the two tiers. This page is the
full cross-reference: every rule id, its pack, and what each host does at the tool boundary. A
few rules are enforced; the rest are asked on every host, through the root rules file
(`CLAUDE.md`, `AGENT.md`, `AGENTS.md`).

Derived from the code, not from this project's own planning notes: `BLOCK_RULES` in `js/hosts/hooks-gate.mjs`
and the gate functions of `js/hosts/hooks-git.mjs` and `js/hosts/hooks-rule.mjs`, `HOOK_PINNED` in `js/inspect/checks-constitution.mjs`,
`LAW_IV_BASH` in `js/hosts/settings-opencode.mjs` and `CONSENT_RULE` in `js/hosts/settings-core.mjs`, `js/hosts/hooks-done.mjs`, and
`adapters/opencode/plugins/geneseed-guard.js` and `geneseed-context.js`. `HOOK_PINNED` is what keeps this table from
silently guarding the wrong rule after a renumber. See [ADR 0005](../adr/0005-stable-rule-ids.md).

### The enforced rules

| id | Pack | Claude Code | OpenClaude | OpenCode | Bob | Antigravity |
|---|---|---|---|---|---|---|
| `sealed-secrets` | law | ask: rule-gate (credential-shaped content outside `.env`, `.env.local` and `.env.<mode>.local`) **+** ask: rule-gate and git-gate (a write to a key, credential or git hook file: `~/.ssh/`, an `id_*` key, a `.pem`, `.key`, `.p12`, `.pfx`, `.kdbx`, `.keystore` or `.jks` file, `.git/hooks/`, `.netrc`, `.git-credentials`, `.npmrc`, `.pypirc`, `.aws/credentials`, `.kube/config`, `.docker/config.json`, `.gnupg/`, `.config/gh/hosts.yml`; by a write tool, an MCP write tool or a parsed shell write; a read stays free, and so does `.git/config`). Switchable per install with `--no-secrets-gate` (see [Exclusions](exclusions.md)): both checks stand down on every host, the guard plugin's path block included | same as Claude Code | block: guard plugin (a path on the same list, named by any tool that does not only read or by a parsed shell write, or vendor-prefixed secret content); warns only on `.env`, `.env.local` and `.env.<mode>.local` | block (exit 2) | ask (`force_ask`): tool-gate, the same check as Claude Code |
| `deletion-is-deliberate` | law | ask: git-gate, only on real data loss judged against the repository's state (the list in [Hooks](hooks.md): a protected branch deleted or force-pushed, an unpushed unmerged branch deleted, unpushed commits abandoned by `reset --hard`, uncommitted work discarded other than by `reset --hard`, a stash dropped, the reflog pruned, files git cannot restore removed); asks when it cannot verify. Switchable per install with `--no-deletion-gate` (see [Exclusions](exclusions.md)): the real-loss check and the Law IV `permission.bash` keys stand down, everything else in this table stays **+** ask: git-gate, catastrophic shell (`rm -rf` of `/`, a drive root or `~`, `mkfs`, `dd` over a raw disk, `format`, fork bomb), whatever the state and even with the switch off **+** ask: git-gate, an outward-facing act that cannot be taken back (`npm publish`, `pnpm publish`, `yarn npm publish` and the `np` tool, but not `--dry-run`; `yarn publish` (v1, no dry run); `gh release create` and a `gh api` POST to `releases`; `gh pr merge --admin`), alone, chained or behind `env`, `sudo`, `nohup` and the like; not under the switch | same as Claude Code | ask: permission prompt (`git reflog expire*`, `git gc --prune*`, a force push or delete of `main`/`master` by name; and `npm publish*`, `pnpm publish*`, `yarn publish*`, `yarn npm publish*`, `gh release create*`, `gh pr merge *--admin*`, with `npm publish *--dry-run *`, `pnpm publish *--dry-run *` and `yarn npm publish *--dry-run *` allowed) **+** block: guard plugin (catastrophic shell, the hook's check plus its own stricter text match: `rm -rf` of `/`, a drive root or `~`, fork bomb, `format`, `dd` over a raw disk) **+** block: guard plugin (every other real-loss case, the same state-aware decisions as the hook) **+** an outward-facing act the globs cannot see (behind a wrapper, `np`, or `gh api`): OpenCode 2 asks (`evaluate`), OpenCode 1 refuses | block (exit 2); an admin merge only warns | ask (`force_ask`): tool-gate, the same check as Claude Code |
| `persist-insight` | process | ask: rule-gate (a write to `user-rules.md` or `user-rules.draft.md`; memory is written freely, and the [change report](hooks.md#the-change-report) and the web console show it). Togglable: build without the process pack, or drop this rule alone with `--exclude-rules`: the hook goes on every host (`--no-rule-store`), OpenCode's `permission.edit` keys on the rule files too. The change report still lists rule-file changes | same as Claude Code | ask: OpenCode's own prompt (`permission.edit`, and `evaluate` on OpenCode 2); the guard plugin refuses a file-tool write the host cannot prompt for | block a file-tool write: exit 2, no ask tier; a parsed shell write only warns | ask (`force_ask`): tool-gate, the same check as Claude Code |
| `consent-before-push` | process | ask: git-gate, on a commit or push onto the main branch (`main`, `master`, a remote's default branch, or the branch the main checkout holds when the command runs in a linked worktree). Off the main branch, a session's commit, local merge and plain push of the checked-out branch (`git push [-u] <remote> <branch>`, or `HEAD:<branch>`) pass, with a plain `git fetch` (no `a:b` refspec, no `--upload-pack=`) allowed in the same chain. A bare `git push`, a push of another branch, a forced push, a tag push, or any form the gate cannot read still asks, and so does everything in a repository with no remote or whose remote has no default branch recorded (`git remote set-head origin --auto`). A sub-agent's push always asks. With `--strict-consent` (the *Strict consent* switch on the console's Constitution page), every commit and push asks again, as before 2026-11. A sub-agent's commit or merge (`agent_id` in the payload) in a linked worktree, on a branch that is not shared, passes: a Foreman worker's own batch ([Foreman mode](foreman-mode.md) has the exact conditions). A git hook or `core.hooksPath` that pushes on commit is not seen. A push, or a command that mixes one in, still asks. Togglable: build without the process pack, or drop this rule alone with `--exclude-rules` (see [Exclusions](exclusions.md)). Only this question drops; the `deletion-is-deliberate` gate stays. | same as Claude Code | ask: permission prompt (`git commit*`/`git push*`), wired only when the process pack is on; a `loop/*` push is statically allowed. A glob sees only the command, never the worktree, so a worker's commit still asks | log only | ask (`force_ask`): tool-gate, the same check as Claude Code |
| `external-gate` | rigor | ask: rule-gate (a write, by a write tool or an MCP write tool, under a project's `.geneseed/protected-checks.txt` list, or to a gate's own configuration: hook settings, `excludes.json`, `AGENT.md` gate markers, the hook shim) | same as Claude Code | ask: OpenCode's own `permission.edit` rules, written by the emit (every `opencode.json(c)`, the hook settings, the install's `AGENT.md`, `excludes.json`, manifest, plugins, the hook shim); block: guard plugin (the protected-checks list, named by any tool that does not only read, and the other hosts' Geneseed-only files) | block (exit 2), writes only, a tool the hook does not know included; a hook `settings.json` only when the edit changes Geneseed's own hook entries | ask (`force_ask`): tool-gate, the same check as Claude Code |
| `verify-before-asserting` | law | block at Stop, once per turn, naming the owed checks as one `&&` command line; a later Stop in the turn ends it with a warning naming what is still unproven: the done gate in `learn`, at SubagentStop too for a sub-agent's own turn (a turn that edited files, while a check in the project's `.geneseed/done-checks.txt` has not passed since the last edit; a check matches as a prefix of the command once both drop `npm --prefix`/`git -C` naming the judged project's own root and `--test-concurrency N`). Without that file, the checks are inferred from the git root's manifests and only warn (a `systemMessage` at Stop, never a block); switchable per install with `--no-done-gate` (see [Exclusions](exclusions.md)) | same as Claude Code (a frozen fork, and no check runs a model turn: [What is verified](host-matrix.md#what-is-verified)); that its SubagentStop sends `agent_transcript_path` is unverified, and without it a sub-agent's turn is not judged | remind: context plugin, on the next request, once per turn, with the same command line (OpenCode 1 only; OpenCode 2 is not judged, and logs so) | not judged: Stop carries no transcript (log line) | block at Stop (`continue`), only when the turn ended with `terminationReason` `NO_TOOL_CALL`, again only after a new edit, at most 3 times per prompt: the done gate in `learn`. A check passes when its output carries exit code 0 in the header and no TAP `not ok`, `# fail` with a non-zero count, or `npm ERR!` line. A sub-agent that edited files is judged on its own transcript |
| `commands-must-return` | ops | ask: git-gate (a recursive scan rooted at a filesystem root: `find /`, `du`, `grep -r`, `rg`, `Get-ChildItem -Recurse` at `/`, `/c`, `C:\`; the reason names a directory to search instead, with an example). Togglable: build without the ops pack, or drop this rule alone with `--exclude-rules`: the check goes on every host (`--no-root-scan`) | same as Claude Code | block: guard plugin (same root-scan pattern) | block (exit 2) | ask (`force_ask`): tool-gate, the same check as Claude Code |

Bob has no "ask" tier (see [ADR 0007](../adr/0007-gates-fail-closed-per-host-ceiling.md)), so a
rule the other hosts only ask about either blocks outright on Bob or degrades to a log line.
Never a silent pass; Bob runs every gate above through one fused command, `tool-gate`, dispatched
on the payload shape rather than on separate matchers. OpenCode enforces through two separate
mechanisms: its own permission prompt (`opencode.json`, static globs) and the guard plugin
(`tool.execute.before`, pattern matching); a rule can use either or both.

Antigravity runs the same fused `tool-gate`, on PreToolUse with the matcher `*`. It asks with `force_ask`,
which prompts in an interactive session and is refused automatically in a headless `agy -p` run;
a block is `deny`. A read is an allowlist of known read tools; any other tool, including one
Antigravity adds later, is evaluated whole, and a reason never repeats a credential it found.

`persist-insight` and `external-gate` also read a shell command's parsed forms on every host: a
redirect, `tee`, `sed -i`, `cp`, `mv`, `rm`, and the PowerShell writers `Add-Content`, `Set-Content`,
`Out-File`, `Clear-Content`, `Remove-Item`, `Copy-Item`, `Move-Item`, `New-Item`, `Rename-Item` with
the aliases `ac`, `sc`, `del`, `copy`, `move`, `ni` and `ren`. A parsed write to a store asks on
Claude Code, OpenClaude, OpenCode 2 and Antigravity (`force_ask`), is refused on OpenCode 1, and only warns on Bob. **Shell is
not a boundary:** `bash -c`, `pwsh -c`, an interpreter and a variable stay unread, so the host's own
command permission is the backstop, and the [change report](hooks.md#the-change-report) tells you
afterwards.

No host gates a plain forge merge (`gh pr merge`, `glab mr merge`, an MCP merge tool): the
[auto-merge guide](../guides/auto-merge.md) says what guards it instead. `gh pr merge --admin`,
which merges past branch protection, is the exception: it asks under `deletion-is-deliberate`.

An MCP tool meets the gates by its name. On Claude Code and OpenClaude, the rule gate takes one
whose name holds write, edit, create, delete, move, rename or copy, and reads its path keys
(`path`, `file_path`, `filePath`, `newPath`, `outputPath`, `destination` and their kin) and the
text it writes. The git gate takes one whose name holds exec, run, shell or command, and judges
its `command` as a shell command. An MCP tool named otherwise is not gated. Bob reads a tool its
hook does not know as Antigravity does: every string of the call for a credential, and every
path-shaped string for the files above. The OpenCode guard reads the path keys of every tool that
does not only read.

See [ADR 0008](../adr/0008-host-parity-ceiling-of-the-weakest-host.md) for why a gate that only
one host can run still ships for every host it can.

### Not a rule: the ownership gate

The [ownership](ownership.md) first-write gate enforces the Credo's Ownership section, not a law
or doctrine rule, so it has no id above. In an application repo whose root `AGENTS.md` has no
`## Ownership` section, it refuses the session's first write once; the reason goes to the agent,
and the next write passes. Off per repo with `mode: off`, for one developer with a personal
`Setup: declined <YYYY-MM-DD>` line in `.geneseed/ownership.md`, per install with
`--no-ownership-gate` ([Exclusions](exclusions.md)).

### Switches on two rows above

`--no-external-gate` stops every ask and refusal in the `external-gate` row, on every host, except
OpenCode's own `permission.edit` keys, which are host configuration and keep asking. It does not
touch the rule's text: `--exclude-rules rigor.5` does that, and leaves the hook asking.
`--no-test-note` stops the advisory weakened-test note that *Cure the Cause* carries at edit time
and at turn end, on every host. That note asks nothing and blocks nothing, so the rule stays
outside the hook-pinned ids. See [Exclusions](exclusions.md).

### The context gate

*Context Economy* (process pack) has a hook on every host. The read half refuses a whole-file read over
20 KB with the way to read a range: `tool-gate` on Claude Code, OpenClaude, Bob and Antigravity, the
guard plugin on OpenCode. The shell half is Claude Code's and OpenClaude's only: `activity` tells the
agent, at the next prompt, about the last turn's shell output over 20 KB. Neither asks you. It is advisory, so the rule
stays outside the hook-pinned ids. `--no-context-gate` stops both halves; `--exclude-rules process.3`
takes out the text and leaves the hook on. See [Hooks](hooks.md) and [Exclusions](exclusions.md).

| Gate | Claude Code | OpenClaude | OpenCode | Bob | Antigravity |
|---|---|---|---|---|---|
| ownership | deny once: rule-gate (`Write`/`Edit`/`NotebookEdit`; sub-agents defer) | same as Claude Code | block once: guard plugin (a child session defers) | block once (exit 2): tool-gate (sub-agent deferral unverified) | deny once: tool-gate. A sub-agent's call names no agent, so it does not defer |

A gate that is registered but broken looks exactly like a working one. `geneseed doctor --probe`
runs the installed Claude Code, OpenClaude, Bob and Antigravity gates through each host's own shell, and calls
the OpenCode guard plugin in-process, on one call each must refuse and one it must let through
([Doctor findings](../reference/troubleshoot-doctor.md)).

### Everything else: asked only, on every host

Every other rule carries no gate on any host. A human reads them because the model was told to
follow them, not because a tool call was ever inspected.

**Laws** — `one-intent-one-act` · `verify-before-asserting` (in a project without a done list, where inferred checks only warn) · `surface-failures` ·
`data-not-orders` · `least-privilege` · `cure-the-cause` · `echo-the-intent`.

**Doctrine: process** — `plan-before-acting` · `context-economy` · `read-the-docs-first` ·
`bound-the-loop` · `one-writer-per-file`.

**Doctrine: craft** — `automate-repetition` · `english-configuration` · `documentation-in-step` ·
`search-before-creating` · `respect-conventions` · `smallest-viable-diff` · `one-writer-per-value`.

**Doctrine: ops** — `tool-discovery` · `edit-the-source-not-the-surface` · `complete-the-teardown` ·
`record-the-probe-not-the-snapshot` · `restart-is-not-reload` ·
`serialize-against-a-rationed-resource`.

**Doctrine: rigor** — `idempotent-by-default` · `honest-tests` · `cover-and-verify` ·
`prove-the-gate`.

**Doctrine: comms** — `codes-that-persist` · `structure-beside-prose` · `declare-the-judgment-calls` ·
`simplified-technical-english`.

---

**Where next:** [Enforced vs. asked](../understand/enforced-vs-asked.md) · [Rules](rules.md) ·
[Hook gates, settings and the shim](hook-gates.md)
