---
group: guides
order: 7
title: "Install for Google Antigravity"
kind: "concept"
section: "Install"
description: "The Google Antigravity (agy) install, global or per repo, and how its gates, done check and learning differ."
---
The setup wizard runs this for you (see [Install](install.md)). Use the commands directly when you script an install, or when you want a scope the wizard did not offer you.

```
geneseed build --emit antigravity-global                                   # ~/.gemini/config
geneseed build --emit antigravity --out /path/to/repo --root /path/to/repo # one repo
```

Antigravity (`agy`) is Claude-shaped, so it gets the same agents and skills. Per repo, everything lives under `.agents/`:

- `.agents/AGENTS.md`: the harness preamble. The root `AGENTS.md` is never written; it stays yours.
- `.agents/rules/geneseed-<n>.md`: the rest of the preamble, each file `trigger: always_on` and at most 22,000 bytes. Antigravity cuts a rules file silently at 24,000 bytes, so the preamble is split before it gets there.
- `.agents/hooks.json`: one `"geneseed"` entry, merged by value, so your own hooks stay. It bakes absolute paths, so the install git-ignores it.
- `.agents/skills/` and `.agents/agents/`. Antigravity offers each project agent to the model as a subagent type, so the preamble has no agents table of its own. A global install writes them to `~/.gemini/config/agents/`, the folder Antigravity documents; see [What is verified](../concepts/host-matrix.md#what-is-verified) for what was checked. Each agent file carries a `tools` allowlist in Antigravity's own tool names, one name per tool: a read-only agent gets the read tools, plus the shell or the web where its spec allows them, and any other agent also gets the file, shell, web and subagent tools. Antigravity refuses to start an agent whose `tools` names one tool twice, so edit that line with care.

Globally the same layout goes under `~/.gemini/config/`, plus `rules/geneseed-user-rules.md`: a copy of your `user-rules.md` layers, `trigger: always_on`, split into `geneseed-user-rules-<n>.md` past 22,000 bytes. Antigravity loads it whole into every session, so the session-start hook no longer cuts your rules at its 9 000-character budget. Edit `user-rules.md`, never the copy: while the copy is out of date, the hook carries the current rules itself, and a rebuild refreshes it. See [Rules](../concepts/rules.md).

## How it differs

- **Gates.** One fused `tool-gate` runs on `PreToolUse` with the matcher `*`. Where Claude Code asks, Antigravity gets `force_ask`: it prompts you in an interactive session, and a headless `agy -p` run refuses the call automatically. A block is `deny`. Reads are an allowlist of known read tools; any other tool is evaluated whole, and a reason never echoes a credential. Every `git push` asks, on your own feature branch too: a sub-agent's tool call looks the same as the main session's, so the gate cannot grant the own-branch pass safely, and a headless run refuses the push. A `hooks.json` or Geneseed file under `.agent/`, `_agents/` or `_agent/`, the other folder names Antigravity reads, is gate configuration like one under `.agents/`.
- **Context.** A `SessionStart` hook hands the project context to the model.
- **Done gate.** A `Stop` hook sends the turn back with `continue`, only when the turn ended with `terminationReason` `NO_TOOL_CALL`. A check passes when its output has exit code 0 in the header and no TAP `not ok`, `# fail` with a non-zero count, or `npm ERR!` line. A subagent that edited files is judged on its own transcript.
- **Learning.** `agy` distils the session over stdin (`stream-json`), run with `--disable-slash-commands --mode plan`. Credential-shaped strings (Law I's pattern) are redacted, but a PEM key's base64 body is not, and tool output is left out. There is one claim per session; a `Stop` skipped while a claim is live waits for the next one, so a session's very last turn may go undistilled. A headless `agy -p` turn that ends on a refused call (an auto-denied `force_ask` among them) is cancelled, and its `Stop` hook does not run, so neither the done gate nor learning sees that turn. Every `agy` turn that reaches `Stop` is a learn trigger, so a `$GENESEED_LLM` in your user environment that names another vendor spends that vendor's quota on each such turn.
- **Skills.** `/oldname` alias skills are not installed, because Antigravity has no flag to hide a skill from the model. User-only skills are not installed either, except learn-mode, which is installed as an ordinary skill so that an active learning mode (`.geneseed/learn.md`) is followed.
- **Agents.** The `model` and `effort` overrides in `agent-overrides.json` are ignored on this host.
- **A gate that cannot start.** Antigravity ignores a hook that cannot run and lets the call through, so the `PreToolUse` command ends in a shell tail that prints a `deny` when the gate does not start (a moved Node, a deleted shim). Every tool call is then refused with the reason `Geneseed gate error: the gate did not start`, until you run `geneseed rebuild-all`; `geneseed doctor` names the missing path. A gate that hangs past its `timeout` (15 seconds) is still let through: no tail can reach it. The `SessionStart` and `Stop` commands end in `|| exit 0`, so a broken context or learn hook never stops a turn. What this rests on, and the `agy` version it was read for: [What is verified](../concepts/host-matrix.md#what-is-verified).
- **MCP.** Antigravity reads a project `.agents/mcp_config.json` (root key `mcpServers`) in a session. `agy mcp list` does not show a project server, even though the model can use it.

## Beside a Bob install

Antigravity reads the root `AGENTS.md` as well as `.agents/AGENTS.md`. A Bob project install writes its own preamble block, about 32 KB, into that root file. In a repository with both installs, Antigravity would load Bob's block as a second copy of the preamble, and Antigravity's docs say it cuts each `AGENTS.md` at 24,000 bytes. That costs tokens at every session start, and the cut copy ends partway through the rules. To avoid it, install only one of the two hosts per repository, or install Bob globally.

Antigravity is not on npm, so there is no canary for it. For what was checked against it, and when, see [What is verified](../concepts/host-matrix.md#what-is-verified).

---

**Next:** [Verify it works](verify.md) · [Choose your setup](choose-your-setup.md) · [What lands on your machine](../understand/on-your-machine.md)
