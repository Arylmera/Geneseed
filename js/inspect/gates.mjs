/**
 * The gate ledger, READ SIDE: what each record means, and `geneseed gates`.
 *
 * WHY A CLASS AND NOT A COUNT. `status` used to print "781 asks", and 670 of them asked the user
 * nothing: they were the done gate sending the agent back to run its proof, or the done gate
 * noting that a turn ended unproven. The ledger records `{ts, verb, rule, cwd}`, and the VERB is
 * the writer's own name for what happened, so the class comes from it:
 *
 *   asked      the user saw a prompt: `ask()` in `js/hosts/hooks-gate.mjs` (`git-gate`, `rule-gate`,
 *              `tool-gate`) on Claude, OpenClaude and Antigravity.
 *   sent-back  the agent was sent back to work at Stop: `done-gate` and `risk-gate`.
 *   blocked    the call was refused: `deny()` (rules `relay` and `ownership`), the OpenCode
 *              guard (`guard`), and every `ask()` record from a Bob install — Bob has no ask
 *              tier, so `ask()` writes a block there under the same verb (`BLOCK_RULES`).
 *   ended      the turn ended with its proof unjudged: `done-gate-cap` and `done-gate-pending`.
 *              Nothing was asked and nothing was refused; it is said so a reader can see it.
 *   noted      a note went into the agent's context and nothing was asked or refused: `activity`, the
 *              context gate's line on an oversized shell result (`js/hosts/shell-floods.mjs`).
 *   unknown    a verb this table does not name. Its own bucket, never folded into "asked".
 *
 * The done gate's advisory (`ADVISORY_VERB`) is no event at all and is skipped, as it was.
 * `tests/unit/gates_api.test.mjs` scrapes every verb the writers record and fails on one this
 * table does not class, so a new writer verb cannot fall into `unknown` in silence.
 *
 * THE HOST IS NOT IN THE RECORD, so the caller passes it: the install the ledger lives in
 * names it. A ledger read without one is read as a non-Bob host.
 *
 * FIELDS A LATER WRITER ADDS (`textId`, the gate text id; `target`, the redacted target;
 * `session`, the session id) are passed through when present and absent otherwise, so the
 * writer change needs no edit here.
 *
 * ROTATION, READ SIDE ONLY: `gates.1.jsonl` beside `gates.jsonl` is read first, so the events
 * stay oldest to newest. Nothing here writes.
 *
 * Under the CLI's `child_process` ban like every verb module: it imports no hook module.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ruleCanon } from '../build/source.mjs';
import { ADVISORY_VERB, CLAUDE_STYLE, GATE_LEDGER, GATE_LEDGER_ROTATED, HOSTS } from '../hosts/hosts.mjs';
import { installState, installTargets } from '../hosts/installs.mjs';
import { printErr, printOut } from '../lib/fs.mjs';

/** The rotated ledger beside `GATE_LEDGER`, named in its one home (`js/hosts/hosts.mjs`). */
export { GATE_LEDGER_ROTATED };

/**
 * The classes, in the order every reader prints them, with the words a person reads.
 * @type {Array<[string, string]>}
 */
export const GATE_CLASSES = [
  ['asked', 'asked you'],
  ['sent-back', 'sent the agent back'],
  ['blocked', 'blocked'],
  ['ended', 'turn ended unproven'],
  ['noted', 'noted to the agent'],
  ['unknown', 'unknown'],
];
const LABEL = new Map(GATE_CLASSES);

/**
 * Why a done-gate stop's owed checks did not count: the `why` classes a `done-gate`,
 * `done-gate-pending` or `done-gate-cap` line records (since 6.9.0), in the order the console
 * lists them, with the short words a person reads (the 6.9.0 changelog's). The hook's own text for
 * each class is `NOT_COUNTED` (js/hosts/done-checks.mjs), an instruction to the agent; this module
 * imports no hook module, so the two key sets are held equal by tests/unit/gates_api.test.mjs.
 * @type {Array<[string, string]>}
 */
export const DONE_WHY = [
  ['stale', 'ran before the last edit'],
  ['masked', 'exit code masked'],
  ['piped', 'piped'],
  ['skipped', 'ran with a flag that skips the tests'],
  ['pending', 'still running in the background'],
  ['failed', 'ran and failed'],
  ['never', 'never ran'],
];
/** The ledger verbs that carry `why`: the done gate's stops. */
export const DONE_VERBS = new Set(['done-gate', 'done-gate-pending', 'done-gate-cap']);

/**
 * A done-gate record's reasons, or null: a record of another verb, or an older line with no list
 * (the ledger is a plain file, so a `why` that is not a list of strings counts as none).
 * @returns {string[] | null}
 */
export function doneWhy(entry) {
  if (!entry || !DONE_VERBS.has(entry.verb) || !Array.isArray(entry.why)) return null;
  const why = [...new Set(entry.why.filter((w) => typeof w === 'string' && w))];
  return why.length ? why : null;
}

const ASK_VERBS = new Set(['git-gate', 'rule-gate', 'tool-gate']);
/** The rules `deny()` records: the agent was refused, nobody was asked. */
const DENY_RULES = new Set(['relay', 'ownership']);
const VERB_CLASS = new Map([
  ['done-gate', 'sent-back'], ['risk-gate', 'sent-back'],
  ['guard', 'blocked'],
  ['done-gate-cap', 'ended'], ['done-gate-pending', 'ended'],
  ['activity', 'noted'],
]);

/**
 * The class of one ledger record, or `null` for a record that is no event (the advisory, or a
 * line that is not a record).
 */
export function gateClass(entry, host = null) {
  if (!entry || typeof entry !== 'object') return null;
  const { verb, rule } = entry;
  if (verb === ADVISORY_VERB) return null;
  if (ASK_VERBS.has(verb)) {
    if (DENY_RULES.has(rule) || host === 'bob') return 'blocked';
    return 'asked';
  }
  return VERB_CLASS.get(verb) ?? 'unknown';
}

/** The words for a class key. */
export const classLabel = (cls) => LABEL.get(cls) ?? cls;

/** Every class at zero, keyed as `GATE_CLASSES` orders them. */
export const zeroClasses = () => Object.fromEntries(GATE_CLASSES.map(([k]) => [k, 0]));

/**
 * The ledger keys that name no rule of the constitution, and what a person reads for each.
 */
const FIXED_NAMES = {
  relay: 'Relay hand-off', ownership: 'Ownership', 'gate-error': 'Gate error', wiki: 'Wiki guard',
};

/**
 * The principle name of a ledger `rule` key, never a number: `law-3` is the third law
 * (`Verify Before Asserting`), `process-1` the first process rule, and an id key
 * (`echo-the-intent`) is looked up by id. A key nothing names comes back as itself.
 */
export function ruleName(key, canon = ruleCanon()) {
  const k = String(key);
  if (FIXED_NAMES[k]) return FIXED_NAMES[k];
  const m = /^([a-z]+)-(\d+)$/.exec(k);
  if (m) {
    const n = Number(m[2]);
    const hit = m[1] === 'law'
      ? canon.rules.find((r) => r.kind === 'LAW' && r.n === n)
      : canon.rules.find((r) => r.kind === 'DOCTRINE' && r.pack === m[1] && r.n === n);
    if (hit) return hit.name;
  }
  return canon.byId.get(k)?.name ?? k;
}

/**
 * The records of one install's ledger, oldest first: the rotated file, then the live one.
 * A missing file is no records; a line that is not a JSON object is skipped.
 */
export function ledgerEntries(dir) {
  const out = [];
  for (const rel of [GATE_LEDGER_ROTATED, GATE_LEDGER]) {
    let raw;
    try { raw = readFileSync(path.join(dir, rel), 'utf8'); } catch { continue; }
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e && typeof e === 'object' && !Array.isArray(e)) out.push(e);
    }
  }
  return out;
}

/**
 * The dir an install keeps its notebook in: a Claude-style project install keeps it under its
 * marker (`.claude/`), every other install at its root. The same rule as the console's
 * `viewCfg` (`js/web/state.mjs`), restated here because that module loads the doctor.
 */
export function ledgerDir(host, scope, root) {
  if (scope === 'project' && CLAUDE_STYLE.includes(host)) {
    return path.join(root, HOSTS.find((h) => h.host === host).projectMarker);
  }
  return root;
}

const DURATION_MS = { m: 60e3, h: 3600e3, d: 86400e3 };

/**
 * `--since` as an epoch ms: `30m`, `12h`, `7d`, or a date (`2026-12-01`, or a full ISO time).
 * `null` for anything else, which the verb refuses.
 */
export function parseSince(value, now = Date.now()) {
  const s = String(value).trim();
  const d = /^(\d+)([mhd])$/.exec(s);
  if (d) return now - Number(d[1]) * DURATION_MS[d[2]];
  if (!/^\d{4}-\d{2}-\d{2}([T ][\d:.]+Z?)?$/.test(s)) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

/**
 * Every gate event of every active install in `targets`, newest first, each with its class
 * and its principle name. `since` (epoch ms) drops older events; an event with no readable
 * `ts` is kept only when there is no `since`.
 */
export function gateEvents({ targets = installTargets(), since = null, canon = ruleCanon() } = {}) {
  const events = [];
  for (const [host, scope, root] of targets) {
    if (installState(root, host, scope) !== 'active') continue;
    for (const e of ledgerEntries(ledgerDir(host, scope, root))) {
      const cls = gateClass(e, host);
      if (cls === null) continue;
      const t = typeof e.ts === 'string' ? Date.parse(e.ts) : NaN;
      if (since !== null && !(t >= since)) continue;
      const rule = typeof e.rule === 'string' ? e.rule : 'unknown';
      events.push({
        ts: typeof e.ts === 'string' ? e.ts : null, class: cls, rule, principle: ruleName(rule, canon),
        cwd: typeof e.cwd === 'string' ? e.cwd : null, host, scope, install: root,
        ...(typeof e.textId === 'string' ? { textId: e.textId } : {}),
        ...(typeof e.target === 'string' ? { target: e.target } : {}),
        ...(typeof e.session === 'string' ? { session: e.session } : {}),
      });
    }
  }
  // Newest first; an event without a time sorts last. Stable, so one ledger keeps its order.
  const key = (e) => (e.ts ? Date.parse(e.ts) || 0 : 0);
  return events.sort((a, b) => key(b) - key(a));
}

const pad2 = (n) => String(n).padStart(2, '0');
/** `YYYY-MM-DD HH:MM` in local time, or `(no time)`. */
function localStamp(ts) {
  const d = ts ? new Date(ts) : null;
  if (!d || Number.isNaN(d.getTime())) return '(no time)';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} `
    + `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** The text face of `gateEvents`: a totals line, then one line per event. Pure. */
export function gateLines(events) {
  const totals = zeroClasses();
  for (const e of events) totals[e.class] += 1;
  const head = GATE_CLASSES.filter(([k]) => k !== 'unknown' || totals.unknown)
    .map(([k, label]) => `${label}: ${totals[k]}`).join('  ·  ');
  if (!events.length) return [head, '', 'No gate event recorded.'];
  const clsW = Math.max(...events.map((e) => classLabel(e.class).length));
  const nameW = Math.max(...events.map((e) => e.principle.length));
  const lines = events.map((e) => {
    const extra = [e.textId && `[${e.textId}]`, e.target, e.session && `session ${e.session}`]
      .filter(Boolean).join(' ');
    return [localStamp(e.ts), classLabel(e.class).padEnd(clsW), e.principle.padEnd(nameW),
      e.cwd ?? '', extra].join('  ').trimEnd();
  });
  return [head, '', ...lines];
}

/** `geneseed gates [--since <duration|date>] [--json]` — read-only. */
export function cmdGates(args) {
  let since = null;
  if (typeof args?.since === 'string') {
    since = parseSince(args.since);
    if (since === null) {
      printErr(`geneseed: error: argument --since: '${args.since}' is not a duration (30m, 12h, 7d) `
        + 'or a date (2026-12-01)\n');
      return 2;
    }
  }
  const events = gateEvents({ since });
  if (args?.json) {
    printOut(`${JSON.stringify(events, null, 2)}\n`);
    return 0;
  }
  for (const line of gateLines(events)) printOut(`${line}\n`);
  return 0;
}
