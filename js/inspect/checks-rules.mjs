/**
 * `geneseed doctor`'s user-rules check (user decision G3, 2026-12-21): each user-rules layer on
 * this machine held to the budgets in `RULE_BUDGET` (js/hosts/hooks-context.mjs, their one home).
 *
 * NOTES, NEVER PROBLEMS: the files are the user's, and a long rule is a state its owner chose, so
 * the doctor names it and still exits 0, as it does for a dual harness. A problem would fail every
 * doctor run on a machine whose rules grew, which is when the user needs the doctor most.
 *
 * Each file is measured as the context hook injects it (`sessionText`: the seed preamble and each rule's
 * `source:` dropped), the same text the session's `[rules]` line measures, so the two never disagree;
 * a file some Claude Code install's CLAUDE.md imports is totalled whole (`rawRulesText`), as that host
 * loads it (user decision Q3, 2026-12-21).
 */
import path from 'node:path';

import {
  claudeCarrierImports, lastRuleSweep, localDay, rawRulesText, sessionText, RULE_BUDGET, rulesFindings,
} from '../hosts/hooks-context.mjs';
import { HOSTS } from '../hosts/hosts.mjs';
import { installTargets } from '../hosts/installs.mjs';
import { sharedPaths } from '../lib/machine-dir.mjs';
import { normcase } from '../lib/paths.mjs';
import { NOTE } from './scan.mjs';

/**
 * Every user-rules file a session on this machine may load: the tier's, then each install's own
 * (`<harness dir>/user-rules.md`), then a project install's root file. Each path once.
 * `targets` is `installTargets()`'s shape, a parameter so a test hands it a sandbox.
 */
export function userRuleFiles(targets = installTargets(), tierRules = sharedPaths().rules) {
  const out = [];
  const seen = new Set();
  const add = (abs) => {
    const key = normcase(path.resolve(abs));
    if (!seen.has(key)) { seen.add(key); out.push(abs); }
  };
  add(tierRules);
  for (const [host, scope, root] of targets) {
    const marker = HOSTS.find((h) => h.host === host)?.projectMarker;
    if (scope === 'global') add(path.join(root, 'user-rules.md'));
    else {
      if (marker) add(path.join(root, marker, 'user-rules.md'));
      add(path.join(root, 'user-rules.md'));
    }
  }
  return out;
}

/**
 * The user-rules files a Claude Code install on this machine imports whole, normcased: each Claude
 * Code target's carrier read as the hook reads it (`claudeCarrierImports`). The install's folder is
 * the target's root for a global install, `<root>/.claude` for a project one.
 */
export function claudeImportedRules(targets = installTargets()) {
  const out = new Set();
  for (const [host, scope, root] of targets) {
    if (host !== 'claude') continue;
    const marker = HOSTS.find((h) => h.host === host)?.projectMarker;
    const hookRoot = scope === 'global' ? root : path.join(root, marker);
    for (const abs of claudeCarrierImports(hookRoot)) out.add(abs);
  }
  return out;
}

/**
 * The doctor's notes over `files`, one per finding; `today` and `swept` are passed so a test pins
 * them, and `imported` (`claudeImportedRules`) names the files whose total counts the raw file.
 */
export function userRulesNotes(files = userRuleFiles(), {
  today = localDay(), swept = lastRuleSweep(), imported = claudeImportedRules(),
} = {}) {
  const whole = (abs) => imported.has(normcase(path.resolve(abs)));
  const layers = files.map((abs) => ({
    label: abs,
    text: sessionText(abs),
    loaded: whole(abs) ? rawRulesText(abs) ?? undefined : undefined,
  })).filter((l) => l.text !== null);
  const f = rulesFindings(layers, { today, swept });
  const { ruleChars, fileChars, sweepDays } = RULE_BUDGET;
  return [
    ...f.files.map((x) => `${NOTE}[rules] ${x.label} loads ${x.chars} characters${whole(x.label) ? ' (imported whole by Claude Code)' : ''}, over its ${fileChars}: `
      + 'merge, move or prune rules (the rule skill, or the rule-curator agent for a sweep)'),
    ...f.over.map((r) => `${NOTE}[rules] R${r.id} in ${r.label} has ${r.chars} characters, over its ${ruleChars}: `
      + 'move its detail into the skill or note that uses it'),
    ...f.lapsed.map((r) => `${NOTE}[rules] R${r.id} in ${r.label}: its trial ended ${r.trial}; graduate, demote or delete it`),
    ...f.alike.map((p) => `${NOTE}[rules] R${p.a.id} in ${p.a.label} and R${p.b.id} in ${p.b.label} look alike `
      + `(${p.score.toFixed(2)}): merge them or say how they differ`),
    ...(f.alikeSkipped ? [`${NOTE}[rules] ${f.alikeSkipped} rules across the layers, over ${RULE_BUDGET.alikeRules}: `
      + 'the look-alike check is skipped; a rule-curator sweep reads them all'] : []),
    ...(f.stale ? [`${NOTE}[rules] the last rule sweep was ${f.swept}, over ${sweepDays} days ago: dispatch the rule-curator agent`] : []),
  ];
}

