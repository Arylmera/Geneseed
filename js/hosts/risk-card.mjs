/**
 * Direct mode's re-score: at a turn's end, the risk the session DECLARED for its change, scored
 * again on the real diff. Wired into `learn` on Stop (Claude Code, OpenClaude); the OpenCode twin
 * runs at the turn's end too (V1 `session.idle`, V2 `session.execution.succeeded`) and says it on
 * the next request. Bob and Antigravity: the declaration in the mode's text only.
 *
 * THE CARD. Direct mode tells the session to write `.geneseed/risk-card.json` at the git root
 * before an edit: `{ "actions": [...], "writeSet": [...], "base": "<HEAD sha>", "preset": "..." }`,
 * `contracts` optional. `.geneseed/` is ignored by its own `.gitignore`, so the card is never
 * committed. No card, no re-score: Foreman and a loop never write one, which is how "only in direct
 * mode" holds without reading the install's mode. A repo with a `LOOP.md` at its root is skipped
 * all the same — a loop scores its own iterations.
 *
 * WHY ONLY ON STOP. The hook path costs ~14 ms per tool call; a turn ends once. Spawning git there
 * costs one diff per turn, and only when a card exists.
 *
 * THE SCORE CAN ONLY RISE (`actualRisk`, js/loop/score.mjs): a file outside the write set, more
 * than 20 deleted lines, a `contracts` file. The gate speaks only when that rise makes the change
 * BLOCKING under the card's preset while the declaration was not: the session then owes the user
 * an approval. A declaration that was already blocking was the session's to get approved, and is
 * not policed here.
 *
 * ONCE PER CARD. The block is recorded with the card's text; the same card never blocks twice.
 * After the user approves, the session rewrites the card to what the change really is, and the
 * next Stop judges that.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { printOut as out, printErr as err } from '../lib/fs.mjs';
import { NO_WINDOW } from '../lib/proc.mjs';
import { actualRisk, declaredRisk, decide, DEFAULT_PRESET, parseNumstat, PRESETS } from '../loop/score.mjs';
import { gitRootOf } from './gitref.mjs';
import { recordGate } from './hooks.mjs';
import { DONE_GATE_DIR } from './hosts.mjs';

// ---- risk card twin: BEGIN
const RISK_CARD = '.geneseed/risk-card.json';
const strings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');

/**
 * The card's escalation, or null. `card` is the parsed JSON; `rows` the diff's numstat rows plus
 * one 0/0 row per untracked file. A card that does not parse as one (a missing list, an unknown
 * action) is no card: null.
 */
function cardVerdict(card, rows) {
  if (!card || typeof card !== 'object' || !strings(card.actions) || !strings(card.writeSet)) return null;
  if (card.contracts !== undefined && !strings(card.contracts)) return null;
  const preset = Object.hasOwn(PRESETS, card.preset) ? card.preset : DEFAULT_PRESET;
  let declared;
  try { declared = declaredRisk(card.actions); } catch { return null; }
  const files = rows.filter((r) => r.file !== RISK_CARD);
  const { score, reasons } = actualRisk(declared, files, { writeSet: card.writeSet, contracts: card.contracts ?? [] });
  if (decide(score, preset) !== 'blocking' || decide(declared, preset) === 'blocking') return null;
  return { declared, score, preset, reasons };
}

/** What the session is told, on every host. */
function riskReason(v, base) {
  return `Geneseed (direct mode risk) — the diff since ${base} scores ${v.score}, blocking under the `
    + `${v.preset} preset, above the ${v.declared} declared in ${RISK_CARD}: ${v.reasons.join('; ')}. `
    + 'Stop and get the user\'s approval before you go on, then rewrite the card to what the change '
    + 'really is.';
}
// ---- risk card twin: END

const git = (root, args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', shell: false, ...NO_WINDOW, timeout: 10_000 });

/** The once-per-card record, under the install's notebook beside the done gate's cap files. */
function flagFile(install, meta) {
  const sid = typeof meta.session_id === 'string' ? meta.session_id.replace(/[^\w.-]/g, '_').slice(0, 120) : '';
  return install && sid ? path.join(install, DONE_GATE_DIR, `risk-${sid}.json`) : null;
}

/**
 * The Stop-side gate `cmdLearn` calls before the done gate. Returns 'block' when it printed a
 * block (the turn goes on, and the done gate judges the next Stop), null otherwise, with nothing
 * on stdout. Fails open on every error.
 */
export function riskGate(meta, args, install) {
  try {
    if (meta.hook_event_name !== 'Stop' || args.host === 'bob' || args.host === 'antigravity') return null;
    const cwd = typeof meta.cwd === 'string' && meta.cwd ? meta.cwd : process.cwd();
    const root = gitRootOf(cwd);
    if (!root || existsSync(path.join(root, 'LOOP.md'))) return null;
    let text;
    try { text = readFileSync(path.join(root, RISK_CARD), 'utf8'); } catch { return null; }
    let card;
    try { card = JSON.parse(text); } catch {
      err(`[risk-gate] ${RISK_CARD} is not JSON — not judged.\n`);
      return null;
    }
    const base = card && typeof card.base === 'string' && /^(?!-)[\w./~^-]+$/.test(card.base) ? card.base : null;
    if (!base) return null;
    const hash = createHash('sha256').update(text).digest('hex');
    const flag = flagFile(install, meta);
    try { if (flag && JSON.parse(readFileSync(flag, 'utf8')).card === hash) return null; } catch { /* none yet */ }
    const diff = git(root, ['diff', '--numstat', base, '--']);
    if (diff.status !== 0) {
      err(`[risk-gate] git diff against ${base} failed — not judged.\n`);
      return null;
    }
    const others = git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
    // Only an untracked file written after the card is this change's: an older one (a scratch file,
    // a build output nobody ignored) was there before the session declared anything.
    const since = statSync(path.join(root, RISK_CARD)).mtimeMs;
    const fresh = (f) => { try { return statSync(path.join(root, f)).mtimeMs >= since; } catch { return false; } };
    const untracked = others.status === 0 ? others.stdout.split('\0').filter((f) => f && fresh(f)) : [];
    const rows = [...parseNumstat(diff.stdout), ...untracked.map((file) => ({ file, added: 0, deleted: 0 }))];
    const v = cardVerdict(card, rows);
    if (!v) return null;
    if (flag) {
      try {
        mkdirSync(path.dirname(flag), { recursive: true });
        writeFileSync(flag, JSON.stringify({ card: hash }));
      } catch { /* unrecorded: the same card may block once more, never forever (stop_hook_active) */ }
    }
    if (!flag && meta.stop_hook_active === true) return null;
    recordGate(install, 'risk-gate', 'echo-the-intent');
    out(`${JSON.stringify({ decision: 'block', reason: riskReason(v, base) })}\n`);
    return 'block';
  } catch (e) {
    err(`[risk-gate] skipped: ${e && e.message}\n`);
    return null;
  }
}

export { cardVerdict, riskReason, RISK_CARD };
