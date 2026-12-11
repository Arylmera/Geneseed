/**
 * The loop engine: a state machine over a brick graph, persisted as a JSON block in LOOP.md.
 *
 * WHY THE MODEL NEVER DECIDES. Every transition, ceiling, score and stop is computed here; the
 * `loop` skill only runs the node it is handed and reports the brick's outcome. That is what
 * makes all hosts behave identically, and what makes a stopped loop explainable afterwards.
 *
 * WHY A BLOCKING STOP ENDS THE RUN. A background task cannot wait for a person. So "blocking"
 * is `status: awaiting` written to LOOP.md and the run ending; the user's answer relaunches it
 * through `decide`. Crash recovery is the same path: relaunch from the branch and LOOP.md.
 *
 * UNITS. Work closes into a commit whenever the graph re-enters the iteration loop's head, so
 * setup work before the loop (a reproduction test) is its own unit — iteration 0 — and never
 * pollutes iteration 1's write set. Every cycle inside a unit is bounded by re-entry counting:
 * `counters` is keyed by node name (not loop name), incremented on every transition into a
 * non-terminal, non-head node, and capped at `1 + the largest max of a non-iteration loop
 * containing that node` (or just `1` — no re-entry at all — when no such loop covers it). That
 * bounds a cycle through a node the model forgot to put in an inner loop (a sibling brick
 * looping back into a retry node it isn't declared inside), not only the loop the author
 * remembered to declare. LOOP.md itself — the engine's own state file, rewritten by every CLI
 * action — is excluded from every score and every read-brick porcelain check: it is never part
 * of the work being scored, and including it would make every action's own bookkeeping look
 * like an undeclared file touch.
 *
 * `writeLoopFile` IS THE ONLY WRITER. Every call site that persists LOOP.md — `cli.mjs`'s
 * `withState` and `init`, and `registry.mjs`'s `setLoopPreset` — writes through it rather than
 * through a bare `writeText(file, renderLoopFile(state))`, so a process killed mid-write can
 * never leave a torn, half-written LOOP.md for the next `loop next`/`score`/`record` to choke
 * on. `LOOP_FILE_TMP` sits BESIDE `LOOP_FILE` in the worktree, not inside the gitdir: the gitdir
 * is resolved by `gitDirOf`, which can THROW on a malformed worktree link (X6 in `cli.mjs`), and
 * every one of these three call sites must still be able to rewrite LOOP.md when that resolution
 * fails or was never attempted (`setLoopPreset` has no gitdir concept at all). A temp file beside
 * LOOP.md needs no new failure mode to reason about instead — it is exposed to `git status`, but
 * only for the instant between the write and the rename (ordinarily unobservable; a crash in
 * that window is the one case it lingers), and `LOOP_FILE_TMP` joins `LOOP_FILE` in both
 * `filterPorcelain` and `scoreDiff`'s exclusion below for exactly that case: a lingering
 * `LOOP.md.tmp` is the engine's own bookkeeping too, never scored work.
 *
 * `ENGINE_FILES` is that exclusion, one list for both filters, and it holds `FACTORY.md` (and its
 * `.tmp`) too: a factory run keeps its own state file beside LOOP.md in the same worktree
 * (`js/factory/state.mjs`), rewritten by every `geneseed factory` action, so to a child loop it is
 * bookkeeping exactly as LOOP.md is: scoring it would charge every loop unit for the factory's
 * transitions, and a read brick would "write" whenever the factory moved.
 */
import { renameSync, unlinkSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { writeText } from '../lib/fs.mjs';
import { declaredRisk, actualRisk, decide, worst, PRESETS, DEFAULT_PRESET } from '../core/score.mjs';
import { iterationLoop, ENGINE_MAX_ITERATIONS } from './graph.mjs';

const BEGIN = '<!-- loop-state:begin -->';
const END = '<!-- loop-state:end -->';
const VERIFY_COMMAND = 'git add -A && git diff --cached --numstat | geneseed loop score --diff';
export const LOOP_FILE = 'LOOP.md';
const LOOP_FILE_TMP = `${LOOP_FILE}.tmp`;
export const ENGINE_FILES = new Set([LOOP_FILE, LOOP_FILE_TMP, 'FACTORY.md', 'FACTORY.md.tmp']);
const slash = (p) => String(p).replaceAll('\\', '/');

export function renderLoopFile(state) {
  return `# Loop — ${state.title}\n\n${state.requirement}\n\n`
    + 'The block below belongs to the engine. You may change `preset` (prudent, balanced, '
    + 'aggressive) or `contracts`: they apply from the next score on.\n\n'
    + `${BEGIN}\n\`\`\`json\n${JSON.stringify(state, null, 2)}\n\`\`\`\n${END}\n`;
}

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** Synchronous back-off between rename attempts — `Atomics.wait` on a throwaway
 * `SharedArrayBuffer`, the stdlib's own blocking sleep with no dependency. */
function backoff(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Rename `tmp` to `file`, retrying up to 3 attempts total on a transient Windows lock
 * (EPERM/EACCES/EBUSY — an AV scanner or editor briefly holding the handle open) with a short
 * back-off between attempts. A non-retryable error, or the 3rd retryable failure, removes the
 * temp file (best-effort — a cleanup failure must not mask the real error) and rethrows.
 * `renameFn` is an injectable seam for tests; production never passes it.
 */
export function renameWithRetry(tmp, file, renameFn = renameSync) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      renameFn(tmp, file);
      return;
    } catch (e) {
      if (attempt < 3 && RETRYABLE_RENAME_CODES.has(e.code)) { backoff(25 * attempt); continue; }
      try { unlinkSync(tmp); } catch { /* best-effort cleanup; the rename error is what matters */ }
      throw e;
    }
  }
}

/** `<file>.tmp` then `renameWithRetry` — the atomic write every LOOP.md persist goes through. */
export function writeLoopFile(file, state) {
  const tmp = `${file}.tmp`;
  writeText(tmp, renderLoopFile(state));
  renameWithRetry(tmp, file);
}

export function parseLoopFile(text) {
  const t = String(text).replace(/\r\n/g, '\n');
  const a = t.indexOf(BEGIN); const b = t.lastIndexOf(END);
  if (a < 0 || b < a) throw new Error('LOOP.md has no loop-state block');
  const inner = t.slice(a + BEGIN.length, b).replace(/^\s*```json\s*/, '').replace(/\s*```\s*$/, '');
  return JSON.parse(inner);
}

const head = (state) => iterationLoop(state.graph).nodes[0];
const fmt = (n) => Number(n).toFixed(1);

/**
 * `contracts`: extra globs (`loop init --contracts`), appended after the graph's own. Every
 * field the engine ever writes is listed here, `gateAmends` included (`decideGate` still reads
 * it with `?.`, for a LOOP.md written before it was listed). `notes`: the notes the loop starts
 * with, for a loop a factory re-enters after a failure (its `carry`, D16) — empty otherwise.
 * `decisions`: the loop's decision log (`recordDecisions`), never pruned or reset; a LOOP.md
 * written before it existed has no key and reads as `[]`.
 */
export function initState({ title, requirement, graph, preset = DEFAULT_PRESET, contracts = [], notes = [] }) {
  if (!Object.hasOwn(PRESETS, preset)) throw new Error(`unknown preset ${JSON.stringify(preset)}`);
  const loop = iterationLoop(graph);
  const state = {
    v: 1, title, requirement, preset, contracts: [...(graph.contracts ?? []), ...contracts], graph, node: graph.start,
    status: 'running', awaiting: null, reason: null,
    iteration: loop.nodes.includes(graph.start) ? 1 : 0,
    card: null, validated: false, pendingVerify: false, closing: false, counters: {},
    resplit: false, emptyStreak: 0, snapshot: '', visited: [], tests: 'n/a', current: {},
    notes: [...notes], decisions: [], history: [], gateAmends: {}, lastFailPrint: null,
  };
  if (preset === 'prudent') { state.status = 'awaiting'; state.awaiting = { kind: 'launch' }; }
  return state;
}

function stop(state, reason) {
  state.status = 'stopped'; state.reason = reason;
  return { stopped: reason };
}

function resetUnit(state) {
  state.card = null; state.validated = false; state.counters = {}; state.visited = [];
  state.current = {}; state.tests = 'n/a'; state.lastFailPrint = null;
}

/**
 * A `test` failure note with the run-to-run noise taken out, so the same failure reads the same
 * twice. CONSERVATIVE BY DESIGN: only what changes between two runs of an unchanged failure goes —
 * timestamps, runner timings, the OS temp directory a fixture made, hex addresses — then whitespace
 * is collapsed. Other digits stay: `expected 3 got 4` then `expected 3 got 5` is a repair that
 * moved the failure, which is progress, not a stuck ring. Timestamps go before timings, so the
 * seconds of `12:30:05.123Z` are never read as a timing.
 *
 * A timing is stripped only in a runner's own shapes — `(12ms)`, `in 1.3 s`, `duration_ms: N`,
 * `Duration: N`, `Time: N` — never a bare `100ms`, which may be the value an assertion compares
 * (`expected 100ms got 250ms`). A temp path is stripped only as an absolute token (at the start or
 * after whitespace, a quote, `(`, `=` or `:`), so a repo folder named `tmp` or `Temp` stays.
 */
export function normaliseFailure(note) {
  return String(note ?? '')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<time>')
    .replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, '<time>')
    .replace(/\(\d+(?:\.\d+)?\s?(?:ms|µs|us|ns|s|sec|secs|seconds)\)/g, '(<duration>)')
    .replace(/\bin \d+(?:\.\d+)?\s?(?:ms|µs|us|ns|s|sec|secs|seconds)\b/g, 'in <duration>')
    .replace(/\b(duration_ms|duration|time):\s*\d+(?:\.\d+)?(?:\s?(?:ms|µs|us|ns|s|sec|secs|seconds))?\b/gi, '$1: <duration>')
    .replace(/(?<=^|[\s'"(=:])(?:[A-Za-z]:[\\/](?:[^\s'"\\/]+[\\/])*?Temp|\/tmp|\/var\/folders\/(?:[^\s'"/]+\/)*?T)[\\/][^\s'"\\/]+/gi, '<tmp>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\s+/g, ' ')
    .trim();
}

// The fingerprint `lastFailPrint` holds: a short hash of the normalised note, never the note
// itself (a whole trace would bloat LOOP.md). `null` for an empty note — nothing to compare.
function failPrint(note) {
  const text = normaliseFailure(note);
  return text ? createHash('sha256').update(text).digest('hex').slice(0, 16) : null;
}

/** The soft-decision iterations of `state.history` — what the end-of-run summary and the
 * registry's Active-tab row both call `review`, so the two read the same fields. */
export function reviewOf(state) {
  return state.history.filter((h) => h.decision === 'soft').map((h) => ({ iteration: h.iteration, intent: h.intent }));
}

function summary(state) {
  return {
    iterations: state.history.length, review: reviewOf(state), notes: state.notes,
    ...(state.decisions?.length ? { decisions: state.decisions } : {}),
  };
}

export function trailers(state) {
  const [silent, soft] = PRESETS[state.preset];
  const declared = state.current.declared ?? 0;
  return [
    `Loop-Iteration: ${state.iteration}`,
    `Loop-Bricks: ${[...new Set(state.visited)].join(',')}`,
    `Loop-Risk-Declared: ${fmt(declared)}`,
    `Loop-Risk-Actual: ${fmt(state.current.actual ?? declared)}`,
    `Loop-Threshold: ${state.preset} ${fmt(silent)}/${fmt(soft)}`,
    `Loop-Decision: ${state.current.decision ?? 'silent'}${state.current.amended ? ' (amended)' : ''}`,
    `Loop-Tests: ${state.tests}`,
    ...(state.current.gates ? [`Loop-Gates: ${state.current.gates.join(',')}`] : []),
  ].join('\n');
}

function finishUnit(state, committed) {
  if (committed) {
    state.history.push({
      iteration: state.iteration, bricks: [...new Set(state.visited)],
      declared: state.current.declared ?? 0, actual: state.current.actual ?? state.current.declared ?? 0,
      decision: state.current.decision ?? 'silent', tests: state.tests, intent: state.card?.intent ?? '',
      ...(state.current.gates ? { gates: state.current.gates } : {}),
    });
  }
  // The unit is committed (or was empty): the tree is clean again, so the read-brick check
  // compares the next node against a clean status, not the last pre-commit one.
  state.pendingVerify = false; state.resplit = false; state.snapshot = '';
  resetUnit(state);
  state.iteration += 1;
  if (state.closing) { state.status = 'done'; state.node = '$close'; return; }
  state.node = head(state);
  const ceiling = Math.min(iterationLoop(state.graph).max, ENGINE_MAX_ITERATIONS);
  if (state.iteration > ceiling) stop(state, `iteration ceiling of ${ceiling} reached`);
}

function commitUnit(state) {
  const t = trailers(state); const iteration = state.iteration;
  // Read before `finishUnit` resets the card for the next unit — the CLI needs it to name
  // the commit message it writes to LOOP_COMMIT_MSG.
  const intent = state.card?.intent ?? null;
  finishUnit(state, true);
  return { commit: true, trailers: t, iteration, intent };
}

function assertRunning(state) {
  if (state.status !== 'running') throw new Error(`the loop is ${state.status}, not running`);
}

export function nextStep(state, bricks) {
  if (state.status === 'awaiting') return { awaiting: state.awaiting, preset: state.preset };
  if (state.status === 'done') return { terminal: '$close', summary: summary(state) };
  if (state.status === 'stopped') return { terminal: '$stop', reason: state.reason, summary: summary(state) };
  if (state.pendingVerify) return { verify: true, iteration: state.iteration, run: VERIFY_COMMAND };
  const brick = bricks.get(state.node);
  if (!brick) throw new Error(`no brick named ${state.node} in the catalogue`);
  return {
    node: state.node, iteration: state.iteration, effect: brick.effect, agent: brick.agent,
    skill: brick.skill, outcomes: brick.outcomes, prompt: brick.body, card: state.card,
    notes: state.notes, validate: brick.effect === 'mutate' && !state.validated,
    // The template's own rules (a cited proof before a deletion, no retries as a flake fix) are
    // its `rules` list; every brick gets them, not only the head that reads LOOP.md. Never the
    // description: that is the catalogue blurb, and sending it would dilute the rules.
    ...(state.graph.rules?.length ? { rules: state.graph.rules } : {}),
    // The decision log travels the same way: every brick, and above all the next `review`, sees
    // what was settled, so it does not raise it again.
    ...(state.decisions?.length ? { decisions: state.decisions } : {}),
  };
}

export function scoreDeclared(state, { actions = null, writeSet = null, intent = null } = {}) {
  assertRunning(state);
  if (state.pendingVerify) throw new Error('the iteration is closed: run `geneseed loop score --diff` first');
  if (actions) {
    state.card = {
      ...(state.card ?? {}), intent: intent ?? state.card?.intent ?? state.node,
      actions, writeSet: writeSet ?? state.card?.writeSet ?? [],
    };
  }
  if (!state.card?.actions?.length) {
    throw new Error('no declared actions: the identify brick records a card, or pass --actions');
  }
  const score = declaredRisk(state.card.actions, state.graph.weights);
  const decision = decide(score, state.preset);
  state.validated = true;
  state.current.declared = score;
  state.current.decision = worst(state.current.decision, decision);
  if (decision === 'blocking') {
    state.status = 'awaiting';
    state.awaiting = { kind: 'declared', iteration: state.iteration, score, threshold: PRESETS[state.preset], card: state.card };
  }
  return { score, preset: state.preset, threshold: [...PRESETS[state.preset]], decision };
}

export function scoreDiff(state, files) {
  assertRunning(state);
  if (!state.pendingVerify) throw new Error('no iteration to verify: `geneseed loop next` has not asked for one');
  if (!Array.isArray(state.contracts) || state.contracts.some((c) => typeof c !== 'string')) {
    throw new Error('LOOP.md: contracts must be a list of file paths or globs');
  }
  const scored = files.filter((f) => !ENGINE_FILES.has(slash(f.file)));
  if (!scored.length) {
    // A closing unit (reached $close with a mutate already visited) finishes as done even
    // when this is its second empty diff in a row: there is nothing left to retry into.
    if (state.closing) { finishUnit(state, false); return { empty: true, commit: false }; }
    state.emptyStreak += 1;
    if (state.emptyStreak >= 2) return stop(state, 'two consecutive iterations produced no diff');
    finishUnit(state, false);
    return { empty: true, commit: false };
  }
  state.emptyStreak = 0;
  const { score, reasons } = actualRisk(state.current.declared ?? 0, scored, {
    writeSet: state.card?.writeSet ?? [], contracts: state.contracts ?? [],
    ignoreDeletions: state.graph.ignoreDeletions ?? [], overrides: state.graph.weights,
  });
  const decision = decide(score, state.preset);
  state.current.actual = score;
  state.current.decision = worst(state.current.decision, decision);
  if (decision === 'blocking') {
    state.status = 'awaiting';
    state.awaiting = { kind: 'actual', iteration: state.iteration, score, reasons, threshold: PRESETS[state.preset] };
    return { score, decision, reasons, commit: false };
  }
  return commitUnit(state);
}

/**
 * A ring that cannot go on: its repair budget is spent (`cause: 'max'`), or a `test` failure came
 * back the same after a repair (`cause: 'repeated'` — the repair changed nothing the check sees,
 * so the rest of the budget would buy the same red). Both take the same road: discard and re-split
 * once, then stop. The notes and the stop reason name the cause; the stop says "twice" only when
 * both strikes were the max, as before.
 */
function exhaust(state, loop, cause = 'max') {
  const why = cause === 'repeated'
    ? `${loop.name} repeated the same test failure`
    : `${loop.name} exhausted its max of ${loop.max}`;
  // Setup has no head to re-split into: the head belongs to the iterations after it.
  if (isSetupUnit(state)) return stop(state, `setup ${why}`);
  if (state.resplit) {
    const firstWasMax = state.notes.includes(`iteration ${state.iteration}: ${loop.name} exhausted its max of ${loop.max}; re-split once`);
    return stop(state, cause === 'max' && firstWasMax
      ? `${why} twice in iteration ${state.iteration}`
      : `${why} after a re-split in iteration ${state.iteration}`);
  }
  state.notes.push(`iteration ${state.iteration}: ${why}; re-split once`);
  resetUnit(state);
  state.resplit = true; state.snapshot = '';   // the skill stashes the attempt: clean tree
  state.node = head(state);
  return { discard: true, resplit: true };
}

// How many times node `v` may be entered in one unit: 1, plus the largest `max` of any
// non-iteration loop that declares it — or just 1 (no re-entry) when no loop covers it.
function allowedEntries(graph, v) {
  const iteration = iterationLoop(graph);
  let widest = null;
  for (const m of graph.loops) {
    if (m === iteration || !m.nodes.includes(v)) continue;
    if (!widest || m.max > widest.max) widest = m;
  }
  return { allowed: widest ? 1 + widest.max : 1, loop: widest };
}

// The repair ring an edge closes: the smallest non-iteration loop whose FIRST node is the edge's
// target and which also holds its source (test -> apply is apply-test's repair, review -> apply
// review-fix's). Its own counter makes `max` the number of repairs that ring may spend, even when
// a wider ring sharing the node raises the node budget above it — `max: 2` is two repairs, then
// `exhaust`'s fresh attempt, then a stop (arXiv 2607.24604: revisions past the first lower accuracy).
// Its key lives in `counters`, so every reset of a unit resets it too.
function repairRing(graph, from, to) {
  const iteration = iterationLoop(graph);
  let ring = null;
  for (const m of graph.loops) {
    if (m === iteration || m.nodes[0] !== to || !m.nodes.includes(from)) continue;
    if (!ring || m.nodes.length < ring.nodes.length) ring = m;
  }
  return ring;
}

// Porcelain lines are `XY <path>`; strip the 2-char status + space, slash-normalise, drop
// the `ENGINE_FILES` rows: LOOP.md (the engine rewrites it on every action — it is never part of
// the scored work), a lingering LOOP.md.tmp (the atomic writer's own sibling — see
// `writeLoopFile`'s docblock) and the factory's FACTORY.md pair. Exported: the factory engine's
// clean-tree check (J5) filters with this same list, never a copy of it.
export function filterPorcelain(porcelain) {
  const lines = porcelain.split(/\r?\n/).filter((line) => {
    if (!line) return false;
    const path = line.slice(3).replace(/^"|"$/g, '');
    return !ENGINE_FILES.has(slash(path));
  });
  return lines.join('\n').trimEnd();
}

// Setup work (iteration 0, graph.start outside the iteration loop) is its own unit; rejecting
// it has nowhere to retry back into, so it stops the loop instead of looping to the head.
// Iteration 0 alone says so: `initState` starts at 0 only when graph.start is outside the
// iteration loop, and `iteration` only ever counts up from there.
function isSetupUnit(state) {
  return state.iteration === 0;
}

export const DECISIONS_MAX = 20;
const DECISION_CHARS = 300;
// `decision:` opening the line, after up to three spaces, one `- `, `* ` or `+ ` list marker, or
// in bold (`**decision:**`, `**decision**:`). Four spaces or a tab make an indented code block
// (CommonMark), so a reviewer quoting `    // decision: …` from a diff plants nothing; a quoted
// `> decision:` is someone else's words: never.
const DECISION_LINE = /^ {0,3}(?:[-*+] )?(?:\*\*decision:\*\*|\*\*decision\*\*:|decision:)(.*)$/i;
// CommonMark fences: an opener keeps its info string, but a backtick opener's info string holds no
// backtick (```` ```x``` ```` is an inline code span); a closer is the same character, at least as
// long as the opener, and nothing after it but spaces.
const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const DECISION_STAMP = /^iteration \d+ \([^)]*\): /;
const DECISIONS_FULL = /^iteration \d+: decision log full/;
const cut = (text) => (text.length > DECISION_CHARS ? `${text.slice(0, DECISION_CHARS - 1)}…` : text);

/**
 * Copy the `decision:` lines of a trusted note into `state.decisions`, stamped
 * `iteration N (<source>): <text>`. WHY A LOG APART FROM `notes`: the note filters exist to keep a
 * verdict fresh, so `apply` drops every review finding once it acts — and with them any choice the
 * review settled, which the next review then re-raises (the review-fix ring oscillates). The
 * extraction is deterministic: the model only writes the line, the engine decides what it is.
 *
 * TRUSTED SOURCES ONLY. A logged decision stops later reviews from raising what it covers, so a
 * planted one is a hole. The callers pass only a brick that declares `decides: true` (its prompt
 * asks for the line) and a person's `decide` note; a `test` note echoes fixtures and runner output,
 * and is never read here. Inside a note, a line in a ``` or ~~~ fenced block is quoted code or
 * output, never a decision.
 *
 * FIRST WINS, BOUNDED. A text is cut to `DECISION_CHARS`; an exact duplicate (after the cut) is not
 * added again; past `DECISIONS_MAX` a decision is dropped, never the oldest: a settled decision must
 * stay settled, and a later one that contradicts it is the very oscillation the log exists to
 * stop. The first report that drops one leaves one engine note with the count and its first three
 * texts; later drops are silent, so one runaway report cannot flood `notes`.
 */
function recordDecisions(state, source, note) {
  const log = state.decisions ?? [];
  const known = new Set(log.map((d) => d.replace(DECISION_STAMP, '')));
  const dropped = [];
  let fence = null;
  for (const line of String(note).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (fence) {
      // An unclosed fence hides the rest of the note: the safe direction.
      const c = FENCE_CLOSE.exec(line)?.[1];
      if (c && c[0] === fence[0] && c.length >= fence.length) fence = null;
      continue;
    }
    fence = FENCE_OPEN.exec(line)?.[1] ?? null;
    if (fence) continue;
    const raw = DECISION_LINE.exec(line)?.[1].trim();
    if (!raw) continue;
    const text = cut(raw);
    if (known.has(text)) continue;
    known.add(text);
    if (log.length < DECISIONS_MAX) log.push(`iteration ${state.iteration} (${source}): ${text}`);
    else dropped.push(text);
  }
  state.decisions = log;
  if (dropped.length && !state.notes.some((n) => DECISIONS_FULL.test(n))) {
    const named = dropped.slice(0, 3).join(' | ') + (dropped.length > 3 ? ' …' : '');
    state.notes.push(`iteration ${state.iteration}: decision log full (${DECISIONS_MAX}): dropped ${dropped.length}: ${named}`);
  }
}

const isStringList = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

// A card arrives from the model as JSON (`record --card`), so its shape is checked before
// anything is stored: a string `writeSet` stored here only throws later, inside `score --diff`,
// with `pendingVerify` already set — and `score --declared` refuses while that is set, so
// nothing could get the loop moving again.
function cardProblem(card) {
  if (typeof card !== 'object' || Array.isArray(card)) return 'the card must be a JSON object';
  if (!isStringList(card.actions)) return "the card's actions must be a list of strings";
  if (!isStringList(card.writeSet)) return "the card's writeSet must be a list of strings";
  if (card.intent != null && typeof card.intent !== 'string') return "the card's intent must be a string";
  return null;
}

export function recordOutcome(state, bricks, outcome, { card = null, porcelain = null, note = '' } = {}) {
  assertRunning(state);
  if (state.pendingVerify) throw new Error('the iteration is closed: run `geneseed loop score --diff` first');
  const problem = card === null ? null : cardProblem(card);
  if (problem) throw new Error(problem);
  const from = state.node;
  const brick = bricks.get(from);
  if (!brick) throw new Error(`no brick named ${from} in the catalogue`);
  if (!brick.outcomes.includes(outcome)) {
    throw new Error(`${from} cannot report ${JSON.stringify(outcome)} — one of ${brick.outcomes.join(', ')}`);
  }
  if (brick.effect === 'mutate' && !state.validated) {
    throw new Error(`${from} modifies code: run \`geneseed loop score --declared\` before it, then record`);
  }
  // `pass` is mechanical: a check that did not run is not a check that passed, whatever the model
  // concluded. Only `test` writes this list, as `<check>: <status>`, so the word counts only where
  // the status sits: right after a colon, markdown marks allowed, and not as a runner's count
  // (`skipped: 0`, `: skipped 0`).
  const skipped = from === 'test' && outcome === 'pass' ? note.split('\n').find((l) => /:[\s*`_]*skipped\b(?!\s*\d)/i.test(l)) : null;
  if (skipped) throw new Error(`test cannot report pass with a skipped check (${skipped.trim()}): run it, or report fail or error`);
  const filteredPorcelain = porcelain === null ? null : filterPorcelain(porcelain);
  if (brick.effect === 'read' && filteredPorcelain !== null && filteredPorcelain !== state.snapshot) {
    return stop(state, `read-brick-wrote: ${from} changed the working tree`);
  }
  if (filteredPorcelain !== null) state.snapshot = filteredPorcelain;
  if (card) state.card = card;
  if (from === 'test') state.tests = outcome;
  // Stuck detection: two consecutive `test` failures of one unit with the same normalised note.
  // Every `test` report rewrites the print (a pass, an error or an empty note clears it), so only
  // back-to-back identical failures match; the ring is exhausted in `transition`, after any gate.
  let repeated = false;
  if (from === 'test') {
    const print = outcome === 'fail' ? failPrint(note) : null;
    repeated = print !== null && print === (state.lastFailPrint ?? null);
    state.lastFailPrint = print;
  }
  // A finding a brick needs to survive the unit (the ordered plan `plan` produced) — pushed before
  // the transition below, so it lands in `notes` even when this call closes the unit, re-splits,
  // or stops the loop. `notes` is never reset with the unit (only the two filters below trim it,
  // and only `exhaust`'s own push and `decideAwaiting` add to it otherwise), so it survives
  // `resetUnit`/`finishUnit` — which a card does not: `resetUnit` clears it.
  // A fresh verdict: `test`'s latest report supersedes its earlier ones, so a repair never reads
  // findings about code that has since changed (stale traces broke 34 of 135 correct attempts
  // in arXiv 2607.24604, fresh ones 4). `review`'s and `mutation-check`'s findings go once `apply`
  // has acted on them: it reads them through `next`, so they leave when it records, never when it
  // is entered.
  // Every other brick's notes are a record and are kept.
  if (from === 'test') state.notes = state.notes.filter((n) => !/^iteration \d+ \(test\): /.test(n));
  if (from === 'apply') state.notes = state.notes.filter((n) => !/^iteration \d+ \((review|mutation-check)\): /.test(n));
  if (note) state.notes.push(`iteration ${state.iteration} (${from}): ${note}`);
  if (note && brick.decides) recordDecisions(state, from, note);
  state.visited.push(from);

  // `error` is reserved: a check that produced no verdict stops for a human, never a repair. A
  // brick may declare it without an edge (`checkGraph` allows that); the engine routes it here.
  const edge = state.graph.edges.find((e) => e.from === from && e.on === outcome)
    ?? (outcome === 'error' ? { from, on: 'error', to: '$stop' } : null);
  if (!edge) throw new Error(`no edge from ${from} on ${outcome}`);
  if (brick.gate === 'human' && (!brick.gateOn || brick.gateOn.includes(outcome))) {
    state.status = 'awaiting';
    state.awaiting = { kind: 'gate', node: from, outcome, ...(note ? { note } : {}), ...(repeated ? { repeated } : {}) };
    return { awaiting: state.awaiting };
  }
  return transition(state, bricks, from, edge, repeated);
}

/**
 * Follow `edge` out of `from` — the second half of `recordOutcome`, and what `decide ok` runs on
 * a held gate. THE GATE HOLDS THE WHOLE TRANSITION: whatever the edge would do (ask for the diff
 * score, close the unit, stop, count a re-entry and exhaust a ring) happens only here, after the
 * user's `ok` — never before it, so nothing is scored, committed, re-split or stopped by the
 * transition while the gate waits. A held `$stop` edge still waits: the user may `amend` it.
 */
function transition(state, bricks, from, edge, repeated = false) {
  if (edge.to === '$stop') return stop(state, `${from} reported ${edge.on}`);
  const mutated = state.visited.some((n) => bricks.get(n)?.effect === 'mutate');
  if (edge.to === '$close') {
    if (mutated) { state.closing = true; state.pendingVerify = true; return { verify: true }; }
    state.status = 'done'; state.node = '$close';
    return { done: true };
  }
  const h = head(state);
  if (edge.to === h) {
    if (mutated) { state.pendingVerify = true; state.node = h; return { verify: true }; }
    // A read-only setup brick (no mutate visited) closes without asking for a diff score.
    // `finishUnit` can itself hit the iteration ceiling and stop the loop — report that, not
    // the head it was about to land on.
    finishUnit(state, false);
    return state.status === 'stopped' ? { stopped: state.reason } : { node: state.node };
  }
  const ring = repairRing(state.graph, from, edge.to);
  if (ring) {
    // A repeated failure exhausts the ring before its counter is charged: it is the more specific
    // reason, and the repair it would pay for is the one that already changed nothing.
    if (repeated) return exhaust(state, ring, 'repeated');
    const key = `ring:${ring.name}`;
    state.counters[key] = (state.counters[key] ?? 0) + 1;
    if (state.counters[key] > ring.max) return exhaust(state, ring);
  }
  state.counters[edge.to] = (state.counters[edge.to] ?? 0) + 1;
  const { allowed, loop } = allowedEntries(state.graph, edge.to);
  if (state.counters[edge.to] > allowed) return exhaust(state, loop ?? { name: edge.to, max: 0 });
  state.node = edge.to;
  return { node: edge.to };
}

export function decideAwaiting(state, bricks, verdict, note = '') {
  if (state.status !== 'awaiting') throw new Error('nothing is awaiting a decision');
  if (!['ok', 'no', 'amend'].includes(verdict)) throw new Error(`verdict must be ok, no or amend, not ${JSON.stringify(verdict)}`);
  const held = state.awaiting;
  const { kind } = held;
  state.awaiting = null; state.status = 'running';
  // A person's note is the trusted source of a decision, at the node it was taken at.
  if (note) recordDecisions(state, `decide at ${held.node ?? state.node}`, note);
  if (kind === 'gate') return decideGate(state, bricks, verdict, note, held);
  if (note) state.notes.push(`iteration ${state.iteration} (${kind}, ${verdict}): ${note}`);
  if (kind === 'launch') {
    return verdict === 'ok' ? { resumed: true } : stop(state, `graph ${verdict === 'no' ? 'rejected' : 'to amend'}${note ? `: ${note}` : ''}`);
  }
  if (kind === 'declared') {
    if (verdict === 'ok') return { resumed: true };
    // An amended repair is a new attempt: its first failure is not compared with the last one.
    if (verdict === 'amend') { state.card = { ...state.card, amend: note }; state.current.amended = true; state.lastFailPrint = null; return { resumed: true }; }
    if (isSetupUnit(state)) return stop(state, `setup rejected${note ? `: ${note}` : ''}`);
    resetUnit(state); state.node = head(state);
    return { dropped: true };
  }
  // kind === 'actual': the diff exists, uncommitted
  if (verdict === 'ok') return commitUnit(state);
  state.pendingVerify = false; state.closing = false;
  if (verdict === 'amend') {
    state.card = { ...state.card, amend: note };
    // The user intervened: the decision stands as blocking, said so, and the retry budget
    // for this unit restarts (reset counters, and the stuck comparison with them) now that the
    // amendment changes what it does.
    state.current = { declared: state.current.declared, decision: 'blocking', amended: true };
    state.counters = {}; state.lastFailPrint = null;
    // A setup unit re-runs its own brick (graph.start), never the iteration's fix brick.
    state.node = isSetupUnit(state)
      ? state.graph.start
      : iterationLoop(state.graph).nodes.find((n) => bricks.get(n)?.effect === 'mutate') ?? head(state);
    return { resumed: true };
  }
  if (isSetupUnit(state)) return stop(state, `setup rejected${note ? `: ${note}` : ''}`);
  resetUnit(state); state.node = head(state); state.snapshot = '';
  return { discard: true };
}

const GATE_MAX_AMENDS = 3;

/**
 * The answer to a held `gate: human` transition. Every verdict leaves a note — with or without
 * the user's words — so the run's notes say each gate was answered and how. `ok` follows the held
 * edge and lists the node under the unit's `Loop-Gates`; `no` stops; `amend` re-runs the same
 * node with the note in `notes` (its `validated` untouched — a mutate gate need not re-score —
 * and its `counters` and stuck comparison reset),
 * `GATE_MAX_AMENDS` times per node per iteration (`gateAmends` is keyed `node@iteration` and never
 * reset, so the next iteration's card — a new ADR, say — gets its own budget), and the next
 * one stops: three rounds of review that did not converge are a conversation, not a loop.
 */
function decideGate(state, bricks, verdict, note, { node, outcome, repeated = false }) {
  state.notes.push(`iteration ${state.iteration} (gate at ${node}, ${verdict})${note ? `: ${note}` : ''}`);
  if (verdict === 'no') return stop(state, `gate rejected at ${node}${note ? `: ${note}` : ''}`);
  if (verdict === 'amend') {
    const key = `${node}@${state.iteration}`;
    state.gateAmends = { ...state.gateAmends, [key]: (state.gateAmends?.[key] ?? 0) + 1 };
    if (state.gateAmends[key] > GATE_MAX_AMENDS) return stop(state, `gate amended ${GATE_MAX_AMENDS} times at ${node}`);
    // As an `actual` amend: the amendment changes what the unit does, so the ring budget
    // restarts, the stuck comparison with it; the amend cap above still bounds the unit.
    state.counters = {}; state.lastFailPrint = null;
    state.node = node;
    return { resumed: true };
  }
  state.current.gates = [...new Set([...(state.current.gates ?? []), node])];   // once each, as Loop-Bricks
  return transition(state, bricks, node, state.graph.edges.find((e) => e.from === node && e.on === outcome), repeated);
}
