/**
 * Five of the six HOOK verbs — `context`, `git-gate`, `rule-gate`, `tool-gate`, `learn` — in Node.
 * The sixth, `activity`, decides nothing and lives in `./hooks-prims.mjs`; the activity writer
 * every verb feeds after it decides is `./activity.mjs`, called from `bin/geneseed-hook.mjs`.
 *
 * These are the commands the emitted `settings.json` actually invokes on a user's machine,
 * every session: a SessionStart injector, two PreToolUse gates (and `tool-gate`, the two
 * fused for a host that runs ONE command per event), and a Stop/SubagentStop/PreCompact
 * distiller.
 *
 * FOUR HOSTS, THREE DIALECTS. `--host` names the host that will read the verdict. Claude Code
 * (the default) reads `hookSpecificOutput.permissionDecision: "ask"` and shows the user a
 * prompt; the one `"deny"` (the ownership first-write gate, `./ownership-gate.mjs`) carries
 * its reason to the MODEL instead. `--host bob` is Bob's own protocol: PreToolUse ignores stdout and refuses only on
 * EXIT CODE 2, so the rules in `BLOCK_RULES` (below) exit 2 with the reason on stderr,
 * as does the ownership gate (through `deny`, with a one-time tail in place of `BOB_FINAL`),
 * and the rest is a stderr line with exit 0; SessionStart context is plain stdout, as on
 * Claude. `--host openclaude` speaks Claude's dialect verbatim (OpenClaude is a Claude Code
 * fork); the flag only picks which root file counts as native for `context`'s discovery.
 * `--host antigravity` (Google Antigravity, `agy`) sends its own payload, lifted at `readPayload`
 * (`./antigravity-payload.mjs`, which the entry loads on that host alone), and reads
 * `{"decision": "force_ask"|"deny", "reason"}` on stdout (`agDecision`): every ask is a
 * `force_ask`, never a plain `ask`, which `agy -p` let through.
 *
 * Since P5b, `--host` is also what the emitted hooks themselves name: `bin/build-driver.mjs`
 * bakes `<node> <checkout>/bin/geneseed-hook.mjs` into the machine-wide shim, so an install
 * this driver emits has no Python in its hook path at all — which is what let the interpreter
 * discovery and its exit-4 refusal be deleted rather than merely bypassed.
 *
 * This module loads none of the generator behind `build`, and that is deliberate rather
 * than incidental: it takes the marker filenames it needs as literals to stay
 * dependency-free, and
 * `bin/build-driver.mjs` could not be imported anyway, since its last statement runs the
 * generator. What that does NOT license is a second copy of a shared resolver under a
 * different name — see `./hooks-prims.mjs`, where P5d found one that had silently diverged
 * from its twin.
 *
 * ONE MODULE PER VERB, BY FREQUENCY. The gates run on EVERY tool call, so each has its own
 * module: `git-gate` is `./hooks-git.mjs`, `rule-gate` `./hooks-rule.mjs`, `tool-gate` (the two
 * fused) `./hooks-tool.mjs`; the shell-command readers they share are `./hooks-shell.mjs`, and the
 * `ask`/ledger/`guardGate` machinery and the process state `./hooks-gate.mjs` (RF10). THIS file
 * only re-exports them, for one version, so an old import keeps working; new code imports the
 * module that owns the symbol. `context` (once per session) is `./hooks-context.mjs`, `learn` (on Stop) is
 * `./hooks-learn.mjs` — the one module here that spawns — and the memory store's file format
 * is `./memory-files.mjs`, which does not, so the CLI and the web console can read the store
 * without reaching `child_process`. `bin/geneseed-hook.mjs` imports the verb's module only
 * once it knows the verb, so a gate call parses no context or learn code at all.
 *
 * THE CONTRACT EVERY VERB HOLDS. Exit 0 on every path, and signal through stdout. A hook
 * that fails is a tool call that fails, so an unreadable payload, a missing file, a
 * malformed user config and a bypass all end the same way: quietly, with 0. The single
 * exception is `learn` run BY HAND, which returns the model CLI's own exit code so a script can
 * test it. On a hook call `learn` returns 0 like every other verb — exit 2 on Stop or PreCompact
 * would block the turn's end — and an auth or quota failure is diagnosable from its stderr.
 *
 * The gate is `tests/helpers/cli_golden.mjs` replaying `tests/helpers/matrix/cli.{posix,win32}.json`:
 * each verb run in a seeded sandbox, with ABSOLUTE assertions on stdout, stderr, the exit code
 * and every file left behind. Absolute rather than compared is what let it survive the deletion
 * of the implementation it was once compared against.
 */
export {
  askDecision, denyDecision, BLOCK_RULES, recordGate, guardGate, liftAntigravityWith, RULE_PATH_KEYS,
} from './hooks-gate.mjs';
export { rootScan, shellWriteTargets, shellReading, outboundAct, shellCallsOf } from './hooks-shell.mjs';
export { relayMayRun, loopExempt, worktreeExempt, ownBranchExempt, gitDecide, cmdGitGate } from './hooks-git.mjs';
export { SENSOR_LIST, GATE_CONFIG_MARKERS, ruleDecide, cmdRuleGate } from './hooks-rule.mjs';
export { normaliseBobPayload, cmdToolGate } from './hooks-tool.mjs';
