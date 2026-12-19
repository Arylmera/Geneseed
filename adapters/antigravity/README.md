# Google Antigravity adapter

> [← Back to README](../../README.md) · [Install guide](../../docs/guides/install-antigravity.md) · [Bob adapter](../bob/README.md) · [Claude Code adapter](../claude-code/README.md)

Google Antigravity (`agy`) is **Claude-shaped**: a project `.agents/` layer, an `AGENTS.md`
instructions file, `SKILL.md` skills, subagents and a `hooks.json`. So the Antigravity emit
**reuses the Claude engine**; only the marker dir (`.agents`), the instructions filename
(`AGENTS.md`), the hook dialect and the carrier layout change. Nothing is installed by hand:
`geneseed setup` (or `geneseed build --emit antigravity` / `--emit antigravity-global`) writes it all.

## What the emit writes

### Per repo (`--emit antigravity`)

Under `.agents/`:

- `AGENTS.md`: the preamble, as a delimited managed block. The root `AGENTS.md` is never
  written and stays yours.
- `rules/geneseed-<n>.md`: the rest of the preamble, `trigger: always_on`, each file at most
  22,000 bytes, because the host truncates a rule file silently at 24,000.
- `hooks.json`: one `"geneseed"` entry, merged by value. It bakes absolute paths, so the
  install git-ignores it. Each handler states its `timeout` in seconds (15 on the gate, 5 on
  `context`, 60 on `learn`), and the gate ends in a shell tail that prints a `deny` when it cannot
  start, because Antigravity lets a call through past a hook that fails
  ([Hook time bounds](../../docs/concepts/host-matrix.md#hook-time-bounds)).
- `skills/` and `agents/`. The agents are written; whether Antigravity lists them to the model
  is under [What is verified](../../docs/concepts/host-matrix.md#what-is-verified).

### Global (`--emit antigravity-global`)

The same layout under `~/.gemini/config/`, plus `rules/geneseed-user-rules.md`: a copy of the
user-rules layers, `trigger: always_on`, split into `geneseed-user-rules-<n>.md` past 22,000 bytes,
which the context hook then leaves out of its budget while the copy is current
([Rules](../../docs/concepts/rules.md)).

## Antigravity-isms the engine handles

- **Verdicts.** The gate answers `{"decision", "reason"}` on stdout. Our ask is `force_ask`,
  which prompts in an interactive session and is refused automatically in headless `agy -p`; a
  block is `deny`. A plain `ask` is never written: it was let through in `-p`.
- **One fused gate.** `tool-gate` runs on `PreToolUse` with the matcher `*`. Reads are an
  allowlist of known read tools; any other tool is evaluated whole, with no secret echoed in
  the reason. A `view_file` or `read_file` with no `StartLine`/`EndLine`, of a text file over
  20 KB, gets a `deny` that tells the agent to read a range (the context gate, off with
  `--no-context-gate`).
- **Context.** `SessionStart` returns `injectSteps`.
- **Done gate.** `Stop` returns `continue`, only on `terminationReason` `NO_TOOL_CALL`. A check
  passes on exit code 0 in the header with no TAP `not ok`, `# fail [1-9]` or `npm ERR!` line.
  A subagent that edited files is judged on its own transcript.
- **Learn.** `agy` over stdin `stream-json` with `--disable-slash-commands --mode plan`.
  Credential-shaped strings (Law I's pattern) are redacted, but a PEM key's base64 body is not,
  and tool output is excluded. One claim per session; a skipped `Stop`
  waits for the next one, so a session's last turn may go undistilled. Every `agy` turn end is
  a learn trigger, so a user-level `$GENESEED_LLM` naming another vendor spends that vendor's
  quota on each `agy` turn.
- **Not installed.** `/oldname` alias skills and user-only skills (the host has no hidden-skill
  flag). One exception, `AGY_MODEL_INVOCABLE` in `js/hosts/native.mjs`: learn-mode is installed
  as an ordinary skill, because the carrier tells the model to follow it while
  `.geneseed/learn.md` is active (decision Q4, 2026-12-18). Agent `model` and `effort` overrides
  are ignored.
- **No canary.** `agy` is not on npm. What was checked, and when:
  [What is verified](../../docs/concepts/host-matrix.md#what-is-verified).
