/**
 * The hook groups every hook host is wired with (split out of `settings.mjs` in RF8): Claude
 * Code's and OpenClaude's matcher groups, Bob's five events and Antigravity's fused `tool-gate`,
 * each command baked as `${run} <verb> …`, plus the PowerShell spelling for a Claude install
 * without Git Bash. Pure: it reads the environment and writes nothing. The merges that put these
 * groups on disk are `./settings-claude.mjs` and `./settings-antigravity.mjs`.
 */
import path from 'node:path';
import { claudeHookShell, hookPrefix } from './shim.mjs';
import { agDecision, askDecision } from './hooks-prims.mjs';
import { LEARN_MODEL_RE, LEARN_SESSION } from './learn-command.mjs';
import { consentRuleOn, ruleFlags } from './settings-core.mjs';

/**
 * What an OpenClaude gate prints when it could not start: the ask the gates themselves print
 * (`askDecision`), with a fixed reason. It is written into a hook command between single quotes
 * (`hookGroups`), so the text may hold no `'`, and no `$` or backtick either, which a
 * later edit to double quotes would expand. `tests/unit/hook_form.test.mjs` holds it to that.
 */
export const GATE_DOWN = askDecision('Geneseed gate error: the gate did not start, so nothing judged this call.\n'
  + 'Safe choice: Deny, then run geneseed doctor.\n'
  + 'It asks because a gate that did not run cannot say this call is safe.\n'
  + 'If you allow it, this call runs with no check at all.').trimEnd();

/**
 * What the Antigravity gate's shell tail prints when the gate could not start: a `deny`
 * (`agDecision`). Antigravity runs a user or workspace hook that fails to launch, exits non-zero,
 * times out or prints invalid JSON as if it said nothing, PreToolUse included (its hooks page, read
 * 2026-12-18), so without this a missing shim lets every call through unjudged. It is written into
 * the command bare after `echo` under `cmd.exe` and between single quotes under `sh` (`hookGroups`),
 * so it may hold none of `'$`%!^&|<>()`: `tests/unit/hook_form.test.mjs` holds it to that.
 */
export const AGY_GATE_DOWN = agDecision('deny', 'Geneseed gate error: the gate did not start, so '
  + 'this call was refused. Run geneseed doctor, then geneseed rebuild-all.').trimEnd();

/**
 * The tools Claude's PreToolUse `git-gate` group matches: every tool that runs a shell command, an
 * MCP tool's included (review 2026-12, S2, ADR 0008: the OpenCode guard judges one by its name).
 * Claude reads a matcher with any character past `[\w\s,|-]` as an unanchored JavaScript regex
 * (hooks.md, "Matcher patterns"), which takes no inline `(?i)`, so each verb spells its two cases.
 * The verb must sit in the tool's part, after the server's `__`. The gate reads `command` and never
 * the name, so an MCP tool's `command` string meets the same shell checks as Bash's.
 */
export const CLAUDE_SHELL_MATCHER = 'Bash|PowerShell|Monitor|mcp__.*__ctx_(execute|batch).*'
  + '|^mcp__.+__.*(?:[Ee]xec|[Rr]un|[Ss]hell|[Cc]ommand)';

/**
 * The tools Claude's PreToolUse `rule-gate` group matches: the three built-in writers, anchored so
 * that `TodoWrite` is not `Write`, and an MCP tool whose own name writes, moves or removes a file
 * (S2). Its path keys are `RULE_PATH_KEYS` (./hooks-gate.mjs); a call that names no file passes there.
 */
export const CLAUDE_WRITE_MATCHER = '^(?:Write|Edit|NotebookEdit)$'
  + '|^mcp__.+__.*(?:[Ww]rite|[Ee]dit|[Cc]reate|[Dd]elete|[Mm]ove|[Rr]ename|[Cc]opy)';

/**
 * The tools Claude's third PreToolUse group, `tool-gate`, matches: the skill and subagent
 * calls it counts (`Task` is the subagent tool's older name), and `Read`, the context gate's read
 * half. Plain names joined by `|`, so Claude reads it as an exact list, not a regex.
 */
export const CLAUDE_COUNTER_MATCHER = 'Skill|Agent|Task|Read';
/**
 * `_build_settings._claude_hook_groups` — Geneseed's Claude hooks, keyed by event.
 *
 * ⚠ `doctrines` IS WHERE PROMPT AND BOUNDARY ARE KEPT IN AGREEMENT. The `git-gate` group
 * carries TWO rules: Law IV (destructive git — universal, every build) and doctrine process 5
 * (consent before commit/push). With the process pack off, or process 5 excluded, that second
 * rule is no longer BINDING — so a gate that stopped every commit to ask for consent to a rule
 * the install did not adopt is the disagreement the three-tier split forbids. The group stays
 * and gains `--no-consent`, which skips only the process-5 branch. It once DROPPED the whole
 * group instead, and Law IV went with it — on Claude only, since Bob carries it
 * through `tool-gate`. The command changing is also what re-wires an existing install:
 * `mergeClaudeSettings` replaces this install's handler in each slot with the one returned
 * here, and removes a handler of ours that no slot here accounts for.
 *
 * ⚠ WHAT THIS DOES **NOT** CLAIM, because it was written here once and it was false: that the
 * string `process 5` is absent from a pack-off bundle. It is not — 18 emitted files still cite
 * it (`grep -rl 'process 5' <off-bundle>`), and by owner decision D5 that is deliberate: the
 * whole pack CATALOGUE ships in every build (`<bundle>/doctrines/process.md` is byte-identical
 * on and off), so body-prose citations from craft, from the agents and from the skills stay
 * RESOLVABLE rather than dangling. A citation is not an obligation.
 *
 * The one place that distinction is thin is `skills/commit.md`, which carries the operative
 * procedure ("get explicit consent before committing") and not merely a pointer. It is left
 * unconditional ON PURPOSE: a skill that asks before committing when nothing compelled it is
 * never unsafe, whereas conditionalising it would put a second copy of the pack switch in the
 * prose layer for no gain in safety. Asymmetric risk, asymmetric answer — the BOUNDARY follows
 * the pack, the ASKING does not have to.
 *
 * The `rule-gate` group stays in every build: it carries Law I, External Gate and the ownership
 * gate, none of them the process pack's. Its process-1 branch (the rule-store ask) follows that
 * rule like process 5 follows its own (owner decision, 2026-11-08): `--no-rule-store` when process 1
 * or its pack is off, on `rule-gate`, `git-gate` (the shell path) and `learn` (the change report);
 * ops 2's root-scan check gets `--no-root-scan` on `git-gate` the same way (`ruleFlags`).
 * `default` here means unknown, and unknown keeps the gate (see `processPackOn`).
 */
/**
 * The flags of the fused `tool-gate` that Bob and Antigravity run on PreToolUse, in one order: the
 * consent pair, then each gate a switch turned off, then `ruleFlags`. Each flag appears only when
 * its gate is off, so an armed install's command stays byte-identical and an older shim never
 * sees it. Strict consent (`ownBranchPass` off) rides only while the consent rule is on.
 */
function toolGateFlags(gates, doctrines, excluded) {
  const { secretsGate = true, deletionGate = true, ownershipGate = true, externalGate = true,
    testNote = true, ownBranchPass = true, contextGate = true } = gates ?? {};
  const nc = consentRuleOn(doctrines, excluded) ? (ownBranchPass === false ? ' --strict-consent' : '') : ' --no-consent';
  return `${nc}${secretsGate === false ? ' --no-secrets-gate' : ''}`
    + `${deletionGate === false ? ' --no-deletion-gate' : ''}${ownershipGate === false ? ' --no-ownership-gate' : ''}`
    + `${externalGate === false ? ' --no-external-gate' : ''}${testNote === false ? ' --no-test-note' : ''}`
    + `${contextGate === false ? ' --no-context-gate' : ''}`
    + ruleFlags('tool-gate', doctrines, excluded);
}

export function hookGroups(cfg, hookOpts, doctrines = null, excluded = [], host = 'claude',
  gates = {}) {
  // One object keyed as `GATE_SWITCHES` keys it; only an explicit `false` disarms a gate.
  const { secretsGate = true, doneGate = true, deletionGate = true, ownershipGate = true,
    externalGate = true, testNote = true, ownBranchPass = true, contextGate = true, learnModel = null } = gates ?? {};
  const run = hookPrefix(hookOpts);
  const mem = `--memory "${path.join(cfg, 'memory')}"`;
  // --root carries the install's own dir so a GLOBAL hook can stand down when a live, wired
  // project install of the same host sits in the session's project dir (no walk up —
  // `globalHookStandingDown`, project-bypasses-global): `context` and
  // `git-gate` read it, `learn` reads `--memory`'s parent. `rule-gate` and Bob's `tool-gate`
  // do not stand down: both still run once per install (host-compat B4 fixed only the three).
  // `--learn-model` (O13): the model learn distils with, or `session`, baked here instead of the settings `env`
  // (js/hosts/learn-command.mjs says why). Absent means no learning. Checked again against LEARN_MODEL_RE, since
  // this string runs in a shell; a value that fails is left out (the emit has already fallen back to `session`).
  const lm = typeof learnModel === 'string' && (learnModel === LEARN_SESSION || LEARN_MODEL_RE.test(learnModel))
    ? ` --learn-model ${learnModel}` : '';
  if (host === 'antigravity') {
    // ANTIGRAVITY'S HOOK CONTRACT, as measured on `agy` 1.5.20 (it loaded `<ws>/.agents/hooks.json`):
    // the events are SessionStart, PreToolUse, PostToolUse, Stop and Pre/PostInvocation, and a gate
    // answers in stdout JSON, `{"decision": "force_ask" | "deny"}` (`--host antigravity`,
    // js/hosts/hooks-gate.mjs). Bob's shape otherwise: ONE fused `tool-gate` on PreToolUse, which reads
    // the payload's `toolCall` (js/hosts/antigravity-payload.mjs) instead of matching on a tool
    // name, so a tool Antigravity adds is still judged. `toAntigravityHooks` gives it the matcher
    // `*`. Only measured events are written: no UserPromptSubmit or SessionEnd (no such event),
    // no SubagentStop (a subagent fires its own Stop), no PreCompact (no compaction event).
    // A gate verb sits on PreToolUse alone: on another event the payload has no tool call, and
    // the gate asks on every one (task 3 review, M1).
    // A GATE THAT CANNOT START MUST STILL SAY NO. Antigravity's hooks page (read 2026-12-18, agy
    // 1.5.25; doc-graded, not measured) says a user or workspace hook that is missing, exits
    // non-zero, times out or prints invalid JSON is logged and ignored, PreToolUse included: the
    // call runs. (On 1.5.20 a gate that could not launch failed the call on Windows, measured
    // 2026-11-29; agy 1.5.25 and 1.5.27 changed PreToolUse error handling since.) So the gate ends
    // in a tail that prints `AGY_GATE_DOWN`, a `deny`, when the shim did not exit 0. The gate itself
    // exits 0 on every path, its own load failure included (`agDecision` in the entry), so the tail
    // fires only when the shell could not run it or its node: it never follows a verdict, and never
    // turns an allow into a deny. Spelled for the shell agy runs a hook with: `cmd.exe` on Windows,
    // where `echo` prints the text as is, and `sh` elsewhere. A HUNG gate is not covered: agy
    // kills it at `timeout` and the call runs, a host limit no tail can reach.
    // EVERY HANDLER STATES ITS BOUND, in seconds, the unit of the documented `timeout` (default 30):
    // Claude Code's values and reasons (15 on the gate, 5 on `context`, 60 on `learn`, whose Stop
    // runs the risk re-score's git calls; `hookGroups` below). The gate answers in well under a
    // second, so 15 is margin for a loaded machine, not a wait: past it the call fails open.
    // `|| exit 0` on the others works under the `cmd /s /c` agy runs hooks with on Windows
    // (measured), and under sh.
    const a = ' --host antigravity';
    const down = (hookOpts?.platform ?? process.platform) === 'win32'
      ? ` || echo ${AGY_GATE_DOWN}` : ` || printf '%s' '${AGY_GATE_DOWN}'`;
    return {
      SessionStart: [{ hooks: [{ type: 'command', command: `${run} context --root "${cfg}"${a} || exit 0`, timeout: 5 }] }],
      PreToolUse: [{ hooks: [{ type: 'command',
        command: `${run} tool-gate --root "${cfg}"${a}${toolGateFlags(gates, doctrines, excluded)}${down}`, timeout: 15 }] }],
      Stop: [{ hooks: [{ type: 'command', command: `${run} learn ${mem}${a}${lm}`
        + `${doneGate === false ? ' --no-done-gate' : ''}${testNote === false ? ' --no-test-note' : ''} || exit 0`, timeout: 60 }] }],
    };
  }
  if (host === 'bob') {
    // BOB'S OWN HOOK CONTRACT, per its hooks doc and 2.0.2 changelog:
    // FIVE events — SessionStart, UserPromptSubmit,
    // PreToolUse, PostToolUse, Stop — Claude's names, but NOT Claude's protocol. stdout is
    // read as context on SessionStart only; on PreToolUse it is ignored and the one way to
    // refuse a call is EXIT CODE 2. The groups this emit wrote before were Claude's whole
    // set: `SubagentStop` is not a Bob event (2.2.3 has `PreCompact`/`PostCompact`, not wired
    // here; the activity writer counts a compaction on SessionStart `compact`), and the gates answered with a
    // stdout JSON Bob never reads — permissive on every call. `--host bob` makes the gates
    // speak exit codes (js/hosts/hooks-gate.mjs). DELIBERATELY no matcher on PreToolUse
    // (host-compat O1, revisited): the tool list in Bob's docs is already stale against the
    // changelog (`web_fetch`, the 2.1.0 Office/IBM-docs tools are undocumented there), so an
    // allow-list matcher built from it fails OPEN on every tool Bob adds between one
    // docs read and the next — the exact failure mode a gate must not have. A deny-list
    // with a negative-lookahead was the other shape considered; it depends on an unverified
    // regex DIALECT (Bob's docs never state whether their "regex on the tool name" supports
    // lookahead at all), and a dialect mismatch there would silence the WHOLE gate rather than
    // merely skip spawning it. The matcher's upside is low,
    // performance only — not worth either risk. So `tool-gate` reads the payload's shape
    // instead. The gates read Claude's fields (`command`, `file_path`/`path`,
    // `content`/`new_string`) and defer on anything else. What was checked against Bob itself:
    // docs/concepts/host-matrix.md, "What is verified". Revisit a matcher only
    // once a live Bob session can confirm both the current tool list and the regex dialect.
    const b = ' --host bob';
    // Law III's done gate and the weakened-test note on `learn`, each flag only when that gate is
    // off (user decision 2026-10-18). The gate's own flags: `toolGateFlags`.
    const dn = doneGate === false ? ' --no-done-gate' : '';
    const tn = testNote === false ? ' --no-test-note' : '';
    // EVERY HANDLER STATES ITS BOUND (seconds). Bob's schema defaults `timeout` to 10; written out
    // so the bound is read, not implied: 10 on the gate and `learn`, 5 on the fast verbs. Bob has
    // no `onFailure`, and only exit 2 refuses, so a gate that times out or crashes FAILS OPEN
    // there: a host limit, stated in adapters/bob/README.md.
    return {
      SessionStart: [{ hooks: [{ type: 'command', command: `${run} context --root "${cfg}"${b} || exit 0`, timeout: 5 }] }],
      // One group, both gates. `tool-gate` EXITS 2 for Laws I and IV (unless built
      // `--no-secrets-gate` / `--no-deletion-gate`), a write to the rule store (process 1), a
      // write under a project's own `.geneseed/protected-checks.txt` (the project opted in)
      // and a recursive scan rooted at a whole filesystem (ops 2, the root-scan check).
      // Process 5's consent is only a stderr line here, since Bob has no ask tier; with the
      // rule off that line had no rule behind it, so `--no-consent` drops it as it drops
      // Claude's ask. Only then: an armed install's command stays byte-identical, and an older
      // shim, which refuses the flag on this verb, never sees it.
      // NO LAUNCH-FAILURE TAIL, unlike OpenClaude's gates below. Bob ignores a PreToolUse hook's
      // stdout, so a printed ask says nothing; the one refusal is exit 2, and a tail that exits
      // 2 whenever the shim cannot start would lock out every tool with no prompt to lift it.
      PreToolUse: [{ hooks: [{ type: 'command', command: `${run} tool-gate --root "${cfg}"${b}${toolGateFlags(gates, doctrines, excluded)}`, timeout: 10 }] }],
      // Bob's Stop payload never carries `transcript_path` (I2) — `learn` reads `--host bob`
      // and returns immediately rather than wasting a model call on the bare envelope. KEPT
      // rather than DROPPED: the stand-down costs nothing (no transcript read, no spawn), and
      // if Bob ever starts sending one, learning on Bob starts working with no emit change —
      // dropping the group would need a second one re-added later for the same reason.
      Stop: [{ hooks: [{ type: 'command', command: `${run} learn ${mem}${b}${dn}${tn} || exit 0`, timeout: 10 }] }],
      // The activity view's turn start (js/hosts/activity.mjs). Bob has no SessionEnd, so a Bob
      // session leaves the live list by staleness alone.
      UserPromptSubmit: [{ hooks: [{ type: 'command', command: `${run} activity --root "${cfg}"${b} || exit 0`, timeout: 5 }] }],
    };
  }
  // OpenClaude takes Claude's whole group set and verdicts unchanged. `context` needs the host
  // to know which root file OpenClaude already loads by itself; `git-gate` and `learn` need it
  // to stand down under a relocated `$OPENCLAUDE_CONFIG_DIR` (the marker is keyed on `--host`,
  // not the folder name — `globalHookStandingDown`). Claude's commands carry none: no `--host`
  // means Claude, so they stay byte-identical. An OLDER shim (last-writer-wins) accepts
  // `--host` on `git-gate` but not on `learn`, which then exits 1 under `|| exit 0` and skips.
  const h = host === 'openclaude' ? ' --host openclaude' : '';
  const context = `${run} context --root "${cfg}"${h} || exit 0`;
  // A GATE THAT CANNOT START MUST NOT READ AS "NOTHING TO SAY". Claude Code blocks on it
  // (`onFailure` below). OpenClaude predates that field: a shim that is gone or a node that
  // will not load exits non-zero with stdout empty, which it takes as a deferral, and every
  // call goes through unjudged. So its two gates print a static ask in that case
  // (`GATE_DOWN`). `||` and `printf` are safe to write because OpenClaude always runs its hooks
  // under Git Bash or sh; a gate that ran has exited 0 on every path, so the tail never adds to
  // a verdict. Never on Claude (byte-identical, and PowerShell 5.1 cannot parse `||`), never on
  // the `Skill|Agent|Task` counter (a counter that cannot start must not ask), never on Bob
  // (see its PreToolUse above).
  const down = host === 'openclaude' ? ` || printf '%s' '${GATE_DOWN}'` : '';
  const consent = consentRuleOn(doctrines, excluded) ? (ownBranchPass === false ? ' --strict-consent' : '') : ' --no-consent';
  const gate = `${run} git-gate --root "${cfg}"${h}${consent}`
    + (deletionGate === false ? ' --no-deletion-gate' : '')
    + (externalGate === false ? ' --no-external-gate' : '') + ruleFlags('git-gate', doctrines, excluded)
    + down;
  // `--no-secrets-gate` skips only rule-gate's credential scan (rigor 5 and process 1 still
  // run); `--no-done-gate` only learn's done check, never the distillation. One `learn` string
  // feeds Stop, SubagentStop and PreCompact, and the flag sits before `|| exit 0`.
  // `--no-ownership-gate` (the ownership first-write gate) rides rule-gate only, never the
  // `Skill|Agent|Task` tool-gate below, which judges no write. `--no-external-gate` rides git-gate
  // and rule-gate, its two paths; `--no-test-note` rule-gate (edit time) and learn (turn end).
  const ruleGate = `${run} rule-gate --root "${cfg}"${secretsGate === false ? ' --no-secrets-gate' : ''}`
    + (ownershipGate === false ? ' --no-ownership-gate' : '')
    + (externalGate === false ? ' --no-external-gate' : '')
    + (testNote === false ? ' --no-test-note' : '') + ruleFlags('rule-gate', doctrines, excluded)
    + down;
  // `--no-rule-store` on learn: with process 1 off a rule write runs with no prompt, so the change
  // report must not count it as approved (`storeReport`). Bob's learn reports every change already.
  const learn = `${run} learn ${mem}${h}${lm}${doneGate === false ? ' --no-done-gate' : ''}`
    + `${testNote === false ? ' --no-test-note' : ''}${ruleFlags('learn', doctrines, excluded)} || exit 0`;
  // `--no-context-gate` rides the two verbs that carry the context gate (js/hosts/read-size.mjs,
  // js/hosts/shell-floods.mjs): the `Skill|Agent|Task|Read` tool-gate and `activity`. Claude and
  // OpenClaude only; Bob's and Antigravity's groups above never carry it.
  const cg = contextGate === false ? ' --no-context-gate' : '';
  const activity = `${run} activity --root "${cfg}"${h}${cg} || exit 0`;
  // Claude Code only (hooks.md, v2.1.295+; Task 1): a `command` hook that can't start, times
  // out, or exits anything but 0 or 2 — even one whose stdout happens to be valid JSON — now
  // BLOCKS the tool call instead of sliding through as the non-blocking default. Only safe to
  // turn on now that an argv error inside geneseed-hook.mjs itself exits 0 (earlier host-compat
  // fix): before that, a gate typo would have turned every tool call into a hang-visible block.
  // A normal run (exit 0 + a schema-valid verdict) is untouched either way — see hooks.md's
  // failure table. OpenClaude is a 2.1.88-era fork and must never see a field that version
  // predates; Bob's own hook doc names no such field (and takes the early return above).
  const onFailureBlock = host === 'claude' ? { onFailure: 'block' } : {};
  // EVERY HANDLER STATES ITS BOUND, in seconds. Without one a command hook gets the host's 600 s,
  // and a PreToolUse hook that times out lets the call through unless `onFailure` says block
  // (hooks.md, "Timeouts"). 15 on the three PreToolUse verbs; 5 on `context` and `activity`.
  // `learn` takes 60 on Stop, SubagentStop and PreCompact: Stop runs the risk re-score's git calls
  // (each capped at 10 s, js/hosts/risk-card.mjs) and then the done gate's transcript read, and the
  // model never runs here (a detached worker does, js/hosts/hooks-learn.mjs). On SessionEnd it only
  // writes a job file and starts that worker, so 5: a SessionEnd `timeout` RAISES the host's
  // shared 1.5 s exit budget to match (up to 60 s), and 60 there would let a hung hook hold the
  // session's exit for a minute. A user's own `timeout` on our handler wins (`mergeClaudeSettings`).
  const learnHook = () => ({ type: 'command', command: learn, timeout: 60 });
  const groups = {
    PreToolUse: [
      // `Bash|PowerShell`, not `Bash` alone (Claude verdict I1): docs `hooks.md` says a hook
      // that matches only `Bash` never fires on the PowerShell tool, which is Windows' default
      // shell whenever Git Bash is absent — and on Windows without Git Bash, Bash is not even
      // registered. `|Monitor` because Claude Code's Monitor tool runs a shell `command` in the
      // background, and unmatched it was a shell no gate saw. `tool_input.command` is the same
      // field on all three, so `GIT_GATE_RE` needs no change; a host without the tool never
      // sends the name. `mcp__.*__ctx_(execute|batch).*` is Context Mode's shell tools, under any
      // server key, the plugin-scoped `mcp__plugin_<plugin>_<server>__` one included: they carry
      // their commands as `code` or a `commands` list, which `shellCallsOf` (hooks-shell.mjs) reads.
      { matcher: CLAUDE_SHELL_MATCHER, hooks: [{ type: 'command', command: gate, timeout: 15, ...onFailureBlock }] },
      {
        // No `MultiEdit`: it is not in Claude Code's tool table (tools-reference.md) — a dead
        // matcher entry (Claude verdict R2).
        matcher: CLAUDE_WRITE_MATCHER,
        hooks: [{ type: 'command', command: ruleGate, timeout: 15, ...onFailureBlock }],
      },
      // Usage counting (js/hosts/usage.mjs): `tool-gate` records a Skill or subagent call and
      // judges nothing else about it. `Task` is the subagent tool's older name. `Read` is the
      // context gate's read half (js/hosts/read-size.mjs): a whole-file Read over 20 KB is denied
      // with the way to read a range. No `onFailure: 'block'`: a counter or a size note that cannot
      // start must never stop a skill or a read. `--host` on OpenClaude, or the activity view files
      // its skill and agent calls under Claude.
      { matcher: CLAUDE_COUNTER_MATCHER, hooks: [{ type: 'command', command: `${run} tool-gate --root "${cfg}"${h}${cg}`, timeout: 15 }] },
    ],
    // One matcher-less group, not a `startup|clear` / `resume|compact` split (Claude verdict
    // I4): every SessionStart source — `startup`, `resume`, `clear`, `compact` and `fork` —
    // runs the identical `context` command, so splitting them only risked missing one. The
    // split DID: a `--fork-session` run sets `source: "fork"`, which neither half matched, so
    // a forked session got no session files or project context. The static AGENT.md is NOT
    // re-printed here either way.
    SessionStart: [{ hooks: [{ type: 'command', command: context, timeout: 5 }] }],
    // `|| exit 0` (not `|| true`): the hook shell is `sh -c` on POSIX and Git Bash on Windows
    // (OpenClaude requires it), or PowerShell on Windows when Git Bash isn't installed
    // (hooks.md, "Shell form") — never cmd.exe for Claude. Bob runs `cmd /c`, where `true` is
    // not a command (a 9009 error), so `exit 0` is the spelling every shell-form host shares.
    // Under PowerShell `||` is a parse error in 5.1: `powershellForm` below swaps the tail.
    Stop: [{ hooks: [learnHook()] }],
    // Same command as Stop: `learn` reads the payload's hook_event_name and routes a
    // SubagentStop to the per-agent lesson path.
    SubagentStop: [{ hooks: [learnHook()] }],
    // And once more BEFORE compaction. `learn` distils the tail of the transcript (the newest
    // MAX_NOTES_CHARS), so per-turn Stop is a sliding window over the session — and
    // compaction is the one moment that window is about to be summarised away for good.
    // The payload carries `transcript_path` like Stop's; the matcher-less SessionStart group
    // (its `compact` source) re-seeds context AFTER, this captures memory BEFORE. Same
    // `|| exit 0`: never block.
    PreCompact: [{ hooks: [learnHook()] }],
    // The activity view's turn start (js/hosts/activity.mjs) and, on SessionEnd below, its session end. Never `onFailure: 'block'`: on UserPromptSubmit a block erases the
    // user's prompt, and the `activity` verb decides nothing.
    UserPromptSubmit: [{ hooks: [{ type: 'command', command: activity, timeout: 5 }] }],
    // `learn`, not `activity`: the entry's `trackActivity` records every learn event alike, so the
    // session end is still recorded, and `learn` starts the session's one distil here, in a detached
    // worker (js/hosts/hooks-learn.mjs: a SessionEnd hook is killed when the session ends).
    SessionEnd: [{ hooks: [{ type: 'command', command: learn, timeout: 5 }] }],
    // A sub-agent's start: `context` reads the event name and injects the user's rules, which no
    // sub-agent gets from SessionStart (spec 2026-11-08, agent loadout). The Activity garden's
    // branch at launch still records, since `trackActivity` runs after every verb. Never on Bob
    // (the early return above): its schema is strict, one unknown event key drops the whole block.
    SubagentStart: [{ hooks: [{ type: 'command', command: context, timeout: 5 }] }],
  };
  // Claude Code only: OpenClaude always runs Git Bash on Windows (its `findGitBashPath` exits
  // without one), and Bob takes the early return above.
  if (host !== 'claude' || claudeHookShell(process.env, hookOpts?.platform) !== 'powershell') {
    return groups;
  }
  return powershellForm(groups);
}

/**
 * The PowerShell spelling of a hook group set, for a Claude install on Windows without Git Bash
 * (`claudeHookShell`). Without it the bash form is a parse error there and every hook fails
 * OPEN. Each handler gets an explicit `shell: "powershell"` (hooks.md: it wins over the
 * default) and a leading `&` — PowerShell refuses a quoted command head followed by arguments —
 * and the never-block tail `|| exit 0` becomes `; exit 0`, valid in pwsh 7 and Windows
 * PowerShell 5.1 alike (both measured byte-identical to the bash form's output). The gates stay
 * bare on the exit-code side (no verb exits 2), but since Task 1 they carry `onFailure: "block"`
 * (Claude only — `hookGroups`'s `onFailureBlock`), so a launch failure — e.g. the bash-form
 * command run under a Git-Bash-less PowerShell, a parse error — now BLOCKS instead of sliding
 * through. `context`/`learn` carry no such field and stay non-blocking on a launch failure,
 * in either shell.
 *
 * The paths stay double-quoted, where PowerShell expands `$name` and reads a backtick as an
 * escape — a Windows path may legally hold either, and a mangled `--root` silently changes
 * which install a gate answers for. So both are backtick-escaped first; nothing else in the
 * command (verbs, flags) can contain them.
 */
function powershellForm(groups) {
  const ps = (h) => {
    const escaped = h.command.replace(/[`$]/g, '`$&');
    const command = `& ${escaped.replace(/ \|\| exit 0$/, '; exit 0')}`;
    return { ...h, command, shell: 'powershell' };
  };
  return Object.fromEntries(Object.entries(groups)
    .map(([event, gs]) => [event, gs.map((g) => ({ ...g, hooks: g.hooks.map(ps) }))]));
}
