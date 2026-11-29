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
- `.agents/skills/` and `.agents/agents/`. The agents are written; whether Antigravity lists them to the model is under [What is verified](../concepts/host-matrix.md#what-is-verified).

Globally the same layout goes under `~/.gemini/config/`.

## How it differs

- **Gates.** One fused `tool-gate` runs on `PreToolUse` with the matcher `*`. Where Claude Code asks, Antigravity gets `force_ask`: it prompts you in an interactive session, and a headless `agy -p` run refuses the call automatically. A block is `deny`. Reads are an allowlist of known read tools; any other tool is evaluated whole, and a reason never echoes a credential.
- **Context.** A `SessionStart` hook hands the project context to the model.
- **Done gate.** A `Stop` hook sends the turn back with `continue`, only when the turn ended with `terminationReason` `NO_TOOL_CALL`. A check passes when its output has exit code 0 in the header and no TAP `not ok`, `# fail` with a non-zero count, or `npm ERR!` line. A subagent that edited files is judged on its own transcript.
- **Learning.** `agy` distils the session over stdin (`stream-json`), run with `--disable-slash-commands --mode plan`. Secrets are redacted and tool output is left out. There is one claim per session; a `Stop` skipped while a claim is live waits for the next one, so a session's very last turn may go undistilled. Every `agy` turn end is a learn trigger, so a `$GENESEED_LLM` in your user environment that names another vendor spends that vendor's quota on each `agy` turn.
- **Skills.** `/oldname` alias skills are not installed, because Antigravity has no flag to hide a skill from the model. User-only skills are not installed either.
- **Agents.** The `model` and `effort` overrides in `agent-overrides.json` are ignored on this host.

Antigravity is not on npm, so there is no canary for it. For what was checked against it, and when, see [What is verified](../concepts/host-matrix.md#what-is-verified).

---

**Next:** [Verify it works](verify.md) · [Choose your setup](choose-your-setup.md) · [What lands on your machine](../understand/on-your-machine.md)
