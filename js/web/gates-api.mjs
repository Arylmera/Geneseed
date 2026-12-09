/**
 * GET /api/gates — gate events per rule per day over the last 30 days, across every installed
 * harness: the Overview's "Gates" sparklines and the Activity page's gates card. The ledger
 * (`notebook/gates.jsonl`, and its rotated `gates.1.jsonl`, written by js/hosts/hooks-gate.mjs and
 * the OpenCode guard plugin) already stamps each record with an ISO `ts` and a `rule`
 * (`law-1`, `process-1`, `wiki`…); this only reads it, through `js/inspect/gates.mjs`, which
 * also classes each record (asked you, sent the agent back, blocked, turn ended unproven).
 * `gateSummary` keeps its count-only shape for the CLI's status panel.
 *
 * `{ days: ['YYYY-MM-DD' × 30], rules: [{ rule, n, per_day[30], by_class }],
 *    classes: [{ class, label, n, per_day[30] }] }`, busiest rule first, classes in
 * `GATE_CLASSES` order. `by_class` counts a rule's records per class, so a reader can tell the
 * done gate's sends-back from a question to the user. Garbage lines are skipped; nothing here
 * writes (the writers already trim at 1000 lines).
 */
import { GATE_CLASSES, gateClass, ledgerEntries, zeroClasses } from '../inspect/gates.mjs';
import { installTargets } from '../hosts/installs.mjs';
import { activeInstalls, lastDays } from './api.mjs';

const WINDOW = 30;

export function gateDays({ now = Date.now(), targets = installTargets() } = {}) {
  const days = lastDays(now, WINDOW);
  const index = new Map(days.map((d, i) => [d, i]));
  const by = new Map();
  const perClass = new Map(GATE_CLASSES.map(([k]) => [k, new Array(WINDOW).fill(0)]));
  for (const [host, , , dir] of activeInstalls(targets)) {
    for (const e of ledgerEntries(dir)) {
      const i = typeof e.ts === 'string' ? index.get(e.ts.slice(0, 10)) : undefined;
      const cls = gateClass(e, host);
      if (i === undefined || typeof e.rule !== 'string' || cls === null) continue;
      const row = by.get(e.rule)
        || { rule: e.rule, n: 0, per_day: new Array(WINDOW).fill(0), by_class: zeroClasses() };
      row.n += 1;
      row.per_day[i] += 1;
      row.by_class[cls] += 1;
      by.set(e.rule, row);
      perClass.get(cls)[i] += 1;
    }
  }
  return {
    days,
    rules: [...by.values()].sort((a, b) => b.n - a.n || a.rule.localeCompare(b.rule)),
    classes: GATE_CLASSES.map(([k, label]) => {
      const per = perClass.get(k);
      return { class: k, label, n: per.reduce((s, x) => s + x, 0), per_day: per };
    }),
  };
}

export const apiGates = () => gateDays();
