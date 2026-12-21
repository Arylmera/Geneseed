/**
 * GET /api/gates — gate events per rule per day over the last 30 days, across every installed
 * harness: the Overview's "Gates" sparklines and the Activity page's gates card. The ledger
 * (`notebook/gates.jsonl`, and its rotated `gates.1.jsonl`, written by js/hosts/hooks-gate.mjs and
 * the OpenCode guard plugin) already stamps each record with an ISO `ts` and a `rule`
 * (`law-1`, `process-1`, `wiki`…); this only reads it, through `js/inspect/gates.mjs`, which
 * also classes each record (asked you, sent the agent back, blocked, turn ended unproven, noted to the agent).
 * `gateSummary` keeps its count-only shape for the CLI's status panel.
 *
 * `{ days: ['YYYY-MM-DD' × 30], rules: [{ rule, n, per_day[30], by_class }],
 *    classes: [{ class, label, n, per_day[30] }],
 *    done: { per_day[30], why: [{ why, label, n, per_day[30] }] } }`, busiest rule first, classes in
 * `GATE_CLASSES` order. `by_class` counts a rule's records per class, so a reader can tell the
 * done gate's sends-back from a question to the user. `done` says why the done gate's checks did
 * not count (`doneWhy`): `per_day` counts its stops that record a `why`, and each reason the stops
 * that name it, so one stop can add to several reasons. Reasons with no stop are left out; they
 * come in `DONE_WHY` order, then a class it does not know, under its own key. An older line with no
 * `why` adds to neither, so a ledger from before 6.9.0 has no reason to show. Garbage lines are skipped; nothing here
 * writes (the writers already trim at 1000 lines).
 */
import { DONE_WHY, GATE_CLASSES, doneWhy, gateClass, ledgerEntries, zeroClasses } from '../inspect/gates.mjs';
import { installTargets } from '../hosts/installs.mjs';
import { activeInstalls, lastDays } from './api.mjs';

const WINDOW = 30;

export function gateDays({ now = Date.now(), targets = installTargets() } = {}) {
  const days = lastDays(now, WINDOW);
  const index = new Map(days.map((d, i) => [d, i]));
  const by = new Map();
  const perClass = new Map(GATE_CLASSES.map(([k]) => [k, new Array(WINDOW).fill(0)]));
  const donePerDay = new Array(WINDOW).fill(0);
  const perWhy = new Map(DONE_WHY.map(([k]) => [k, new Array(WINDOW).fill(0)]));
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
      const why = doneWhy(e);
      if (!why) continue;
      donePerDay[i] += 1;
      for (const w of why) {
        if (!perWhy.has(w)) perWhy.set(w, new Array(WINDOW).fill(0));
        perWhy.get(w)[i] += 1;
      }
    }
  }
  const whyLabel = new Map(DONE_WHY);
  return {
    days,
    rules: [...by.values()].sort((a, b) => b.n - a.n || a.rule.localeCompare(b.rule)),
    classes: GATE_CLASSES.map(([k, label]) => {
      const per = perClass.get(k);
      return { class: k, label, n: per.reduce((s, x) => s + x, 0), per_day: per };
    }),
    done: {
      per_day: donePerDay,
      why: [...perWhy]
        .map(([w, per]) => ({ why: w, label: whyLabel.get(w) ?? w, n: per.reduce((s, x) => s + x, 0), per_day: per }))
        .filter((r) => r.n > 0),
    },
  };
}

export const apiGates = () => gateDays();
