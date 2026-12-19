# 🦀 OpenClaude adapter

> [← Back to README](../../README.md) · [Install guide](../../docs/guides/install-openclaude.md) · [Claude Code adapter](../claude-code/README.md) · [OpenCode adapter](../opencode/README.md)

[OpenClaude](https://openclaude.twigpine.com/) (`@twigpine/openclaude`, binary
`openclaude`) is an open-source coding-agent CLI that "originated from the Claude
Code codebase" and talks to any model provider. Its config surfaces are Claude
Code's (`settings.json` hooks, `agents/*.md`, `skills/<name>/SKILL.md`,
`CLAUDE.md`, `claudeMdExcludes`), so the emit **reuses the Claude engine and the
Claude hook dialect verbatim**. What changes is where OpenClaude keeps its config.
There is nothing to install by hand: `geneseed setup` (or `geneseed-build --emit
openclaude` / `--emit openclaude-global`) writes everything.

**OpenClaude never reads a project `.claude/`, `$CLAUDE_CONFIG_DIR`, or Claude
Code's settings, agents or `CLAUDE.md`.** A Claude Code install is invisible to it,
so it gets its own, and neither emit overwrites the other's files. The one opening
(0.39.0): with `claudeCodeSkillsEnabled` on (off by default) it also loads
`~/.claude/skills`, read-only and after its own, and a skill of the same name in
`~/.openclaude/skills` wins, so Geneseed's skills never load twice. It also loads
`~/.agents/skills` by default (`agentsSkillsEnabled`); Geneseed writes nothing there.
It needs Node 24.22.1 or newer since 0.35.0. On one machine the two coexist cleanly. In one
repo they do not fully: OpenClaude also reads the root `CLAUDE.md`/`AGENTS.md`
a Claude Code or Bob per-repo install already wrote there, on top of its own
`.openclaude/CLAUDE.md` — both harnesses load, and there is no clean exclusion
(excluding the root file would hide your own content in it too). `geneseed status`
and `geneseed doctor` warn when this is happening in your repo.

## What the emit writes

### Per-repo (`--emit openclaude`)

Everything lives under **`.openclaude/`**, except the `.geneseed-emit`/
`.geneseed-footprint` markers and `.mcp.json` below, which the driver writes at the
repo root like every other host.

- `CLAUDE.md`: the harness preamble as a delimited **managed block**. OpenClaude
  loads the root `AGENTS.md`, or the root `CLAUDE.md` only when `AGENTS.md` is
  absent, but it **always** reads `.openclaude/CLAUDE.md`. Writing there means the
  preamble loads in every repo, and a root `CLAUDE.md` owned by a Claude Code install
  (or by you) is left alone.
- `agents/<name>.md` in the Claude subagent dialect, and `skills/<name>/SKILL.md`,
  byte-identical to every other host.
- `settings.local.json`: Geneseed's hooks, plus a `claudeMdExcludes` entry for the
  global `~/.openclaude/CLAUDE.md` (project-bypasses-global, as on Claude).
  Gitignored by the emit's `.openclaude/.gitignore`, because the hook commands name
  this machine's paths.
- `memory/`, `notebook/` stores and their indices.
- MCP servers you add go in the repo's `.mcp.json`, as on Claude. `geneseed mcp` and
  the web console list them read-only.

### Global (`--emit openclaude-global` → `~/.openclaude`, or `$OPENCLAUDE_CONFIG_DIR`)

The same layout under the config dir, with `CLAUDE.md` (auto-loaded as user
memory) and `settings.json`. `$OPENCLAUDE_CONFIG_DIR` is OpenClaude's own
documented variable, so Geneseed honours it. Claude's `$CLAUDE_CONFIG_DIR` is
ignored, as OpenClaude ignores it. Rules, profile, facts and notes live in the shared
tier, `~/.config/geneseed/`, which every global install on the machine reads. MCP servers go in `~/.openclaude.json`, or in
`$OPENCLAUDE_CONFIG_DIR/.openclaude.json` when the variable is set: OpenClaude's
global config file.

## Hooks

The Claude group set: `PreToolUse` (git gate on `Bash|PowerShell|Monitor|mcp__.*__ctx_(execute|batch).*`, rule gate on
writes, and a counter on `Skill|Agent|Task|Read` that judges only the context gate's `Read` size check), `SessionStart` (context on every source — one matcher-less group covers
`startup`, `resume`, `clear`, `compact` and `fork` alike), `Stop`,
`SubagentStop` and `PreCompact` (learn), `SubagentStart` (`context`, which hands a sub-agent
your `user-rules.md` layers as `hookSpecificOutput.additionalContext`; OpenClaude 0.32.0's
bundle reads that field for this event), and `UserPromptSubmit` and `SessionEnd`
(`activity`, which feeds the web console's Activity view). OpenClaude reads Claude's
`hookSpecificOutput.permissionDecision`, so the gates **ask** where Claude asks.

**When a gate cannot start** (the shim is gone, node will not load), Claude Code blocks the
call through `onFailure: "block"`. OpenClaude forked before that field existed and reads the
empty stdout as "nothing to say", so every call would go through unjudged. Its two gate
commands therefore end in `|| printf '%s' '<ask>'`: when the gate did not exit 0, the shell
itself prints a fixed ask, and you are prompted. OpenClaude always runs hooks under Git Bash or
sh, where that spelling is valid. The counter has no such tail: a counter that cannot start
must not ask.

Each handler states the same `timeout` as on Claude Code (15 on the gates, 5 on `context` and
`activity`, 60 on `learn`, 5 on `SessionEnd`). Without `onFailure`, a gate that times out is
expected to let the call go on to OpenClaude's own permission flow (not measured):
[Hook time bounds](../../docs/concepts/host-matrix.md#hook-time-bounds).

The context hook carries `--host openclaude` to tell the hook which root file OpenClaude
already loads (`AGENTS.md` when present, else `CLAUDE.md`), so that file is not injected a
second time. The other hooks carry it so a relocated install stands down correctly and its
activity is filed under OpenClaude, not Claude.

## Not supported

- **Workflows.** OpenClaude ships its `WorkflowTool` disabled, so the workflow page
  of `parallel-agents` falls back to its fan-out, as on Bob.
- **Hooks that need a model turn** are checked on no host. What was checked against
  OpenClaude itself, how and when, is in one place:
  [What is verified](../../docs/concepts/host-matrix.md#what-is-verified).
