/**
 * The OpenCode half of the WIRING layer (split out of `settings.mjs` in RF8): the
 * `permission.bash` gates and their `findLast` order, the `permission.skill` denies and the
 * `permission.edit` asks, their reconcile against an `opencode.json` the user co-owns, and the
 * merge itself (`mergeOpencodeJson`). Driven by `js/build/emit-opencode.mjs`; uninstall reads
 * `OWNED_VERDICT`, the console `prunableGates`.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { isOsError } from '../lib/fs.mjs';
import { jsonDumps, jsonDumpsIndent, indexOfDeepEqual, get, has, isDict } from '../lib/json.mjs';
import { shimHome } from './shim.mjs';
import { AGY_ALIAS_MARKERS, GLOBAL_MANIFEST } from './hosts.mjs';
import { gitRootOf } from '../core/gitref.mjs';
import { STORE_RULE, atomicWriteJson, consentRuleOn, loadJsonObject, ruleOn } from './settings-core.mjs';

const OPENCODE_SCHEMA = 'https://opencode.ai/config.json';

/**
 * `_build_settings._default_permission`.
 *
 * WHAT THE PACK TOGGLE REACHES AND WHAT IT MUST NOT. `git commit*` and `git push*` are the
 * BOUNDARY HALF of doctrine process 5 (consent before recording or sharing); with the process
 * pack off, that rule is no longer binding — its text is not rendered into the carrier's
 * doctrine section — and a boundary that keeps asking for a rule the install did not adopt is
 * the one disagreement the tiering is not allowed to produce. (It does NOT follow that the
 * string is gone from the bundle; see `hookGroups` for what D5 ships anyway and why.)
 * The Law IV keys stay in EVERY build: they are Law IV's territory — an always-on invariant —
 * not the process pack's.
 *
 * LAW IV HERE IS ONLY WHAT LOSES DATA IN EVERY STATE (user decision, 2026-10-17). The gate asks
 * only when a command would really lose data, and whether it would — a dirty tree, an untracked
 * file, an unpushed branch, a protected target, a stash — is STATE, which a glob cannot read. So
 * the state-aware decisions moved into the OpenCode guard plugin (`lossReason`, the twin of
 * js/hosts/loss.mjs, which BLOCKS a real loss because `tool.execute.before` has no ask tier), and
 * this list keeps what loses data whatever the state: the protected-branch forms below, and the
 * two acts that delete the recovery net, `reflog expire` and `gc --prune` (matched bare and with a word before it, since a `--prune` with no `=now`
 * still eventually prunes). Every force-push, `reset --hard`, `clean -f`, `branch -D`,
 * `checkout`/`switch` force, `stash drop`/`clear` and remote-delete glob this list used to carry
 * was REMOVED, the way PR #313 removed `git worktree remove -f`: removal from this list also
 * removes the keys from `OWNED_BASH`, so an `opencode.json` written before keeps them — neither
 * taken back nor reported as stranded, since Geneseed no longer claims them. They still ask
 * there (fail-safe, one prompt); the user deletes them by hand (the CHANGELOG upgrade note says
 * which). The process-5 `git push*` ask still covers every push while that rule is on.
 *
 * `rm -rf *` WENT TOO (user ruling, 2026-10-17): a blanket ask on every recursive removal is the
 * glob-cannot-read-state problem again — the guard's `lossReason` lets an `rm` of tracked,
 * unmodified files through and blocks one git cannot restore, and its `catastrophic()` still
 * blocks `rm -rf /`, `~` and the drive-root forms outright. Same stranded-key handling as above:
 * an existing `opencode.json` keeps its `rm -rf *` key, asking, until the user deletes it.
 *
 * PROTECTED BRANCHES BY NAME are the one state-free loss a glob CAN say: a force push to, or a
 * delete of, `main`/`master` loses work whatever the tree holds. So `PROTECTED_GLOBS` asks for
 * those forms even when the guard plugin is off or in `warn` mode (a remote's OTHER default
 * branch needs `refs/remotes/<r>/HEAD`, which only the guard reads). Every key ENDS in the
 * branch name — never in a literal `" *"`, which upstream's `Wildcard.match` makes optional —
 * so `mainline` or `HEAD:loop/x` never match, and none matches a push that is not forced or a
 * delete. They come last, so `findLast` lets them win over the loop chain's allows.
 */
const PROTECTED_GLOBS = ['main', 'master'].flatMap((b) => [
  `git push --force* ${b}`, `git push * --force* ${b}`, `git push -f* ${b}`, `git push * -f* ${b}`,
  `git push --force* *:${b}`, `git push * --force* *:${b}`, `git push -f* *:${b}`, `git push * -f* *:${b}`,
  `git push * +${b}`, `git push * +*:${b}`, `git push * +*:refs/heads/${b}`,
  `git push * :${b}`, `git push * :refs/heads/${b}`, `git push *--delete* ${b}`,
  `git branch -D ${b}`, `git branch * -D ${b}`,
  `git branch *--delete*--force* ${b}`, `git branch *--force*--delete* ${b}`,
]);
const LAW_IV_BASH = ['git reflog expire*', 'git gc --prune*', 'git gc * --prune*', ...PROTECTED_GLOBS];

/**
 * User decision (2026-10-10): a loop runs on its own `loop/*` branch, never `main`/`master`, so
 * pushing it is fine — only the COMMIT still asks. OpenCode has no dynamic equivalent of
 * `js/hosts/hooks-git.mjs`'s `loopExempt` (Task 6: its `permission.ask` plugin hook is declared but
 * never called), so this is a STATIC allow for the exact refspec shapes the loop engine itself
 * pushes — `pushSegmentOk`'s `[-u|--set-upstream] <remote> HEAD:<branch>` and
 * `HEAD:refs/heads/<branch>` forms, with `<branch>` fixed to `loop/*` here since a static glob
 * cannot read the checked-out branch the way the Node hook does. `git push * HEAD:loop/*` eats
 * `-u origin`/`--set-upstream origin`/any remote through its leading `*`; the second key covers
 * the `refs/heads/` spelling the same way.
 *
 * ORDER IS LOAD-BEARING. `PUSH_CHAIN` (which `defaultPermission` and `OWNED_BASH` both read)
 * puts these AFTER `git push*`'s ask (so a loop
 * push is not swallowed by the blanket consent ask) and BEFORE `LAW_IV_BASH`. Never move this
 * block to before `git push*` or after `LAW_IV_BASH` — either moves the `findLast` boundary the
 * ordering above depends on. Since `LAW_IV_BASH` keeps no push glob (2026-10-17), a forced or
 * `+refspec` push to `loop/*` is no longer re-asked by Law IV: `loop/*` is never a protected
 * branch, so it loses nothing Law IV guards. The tiers below still ask for every 2+-token prefix
 * (`-f origin` included), and `git push*` still asks for a `+HEAD:loop/x` or `:loop/x` form,
 * which no allow key matches.
 */
const LOOP_PUSH_ALLOW = ['git push * HEAD:loop/*', 'git push * HEAD:refs/heads/loop/*'];

/**
 * ⚠ SECOND FIX ROUND (control review). The first guard (`'git push *:* HEAD:loop/*'`) checked
 * for a literal `:` ahead of the loop refspec, reasoning that a second refspec always carries
 * one. Wrong: a bare branch name IS a valid refspec (`git push origin main` pushes local
 * `main` to remote `main`) and carries no colon at all, so `git push origin main HEAD:loop/x`
 * sailed past the colon check and pushed `main` with no prompt. A colon is not the invariant;
 * TOKEN COUNT is — the loop engine's leading extras are exactly `-u <remote>` or
 * `--set-upstream <remote>` (one flag, one remote: always precisely ONE or TWO tokens before
 * the refspec), and every injected extra refspec, colon or not, adds a token beyond that. This
 * replaces the colon guard with a token-count chain, each tier ordered (`findLast` wins) to
 * override the one before it where it must:
 *
 * 1. `LOOP_PUSH_ALLOW` (above) — allow. Matches ANY text before the loop refspec, however many
 *    tokens.
 * 2. `LOOP_PUSH_ASK_EXTRA` (`'git push * * HEAD:loop/*'`) — ask. Requires the text before the
 *    refspec to contain its own literal space, i.e. 2+ tokens — which a bare single remote
 *    (`origin`) never has (no space inside one word), so the documented bare-remote form keeps
 *    falling through to (1)'s allow; `origin main` (remote + an injected second refspec, with
 *    or without a colon), `-u origin` (flag + remote — ALSO 2 tokens, so this ALSO fires for the
 *    legitimate `-u`/`--set-upstream` form; that is corrected by tier 3, not avoided here) and
 *    any other 2+-token prefix — `--all origin`, `-f origin`, `--force-with-lease origin`,
 *    `--mirror origin` — all trip it.
 * 3. `LOOP_PUSH_ALLOW_FLAG` (`'git push -u * HEAD:loop/*'` / `'git push --set-upstream * …'`) —
 *    allow, ordered AFTER (2) specifically to re-admit the one 2-token prefix that is legitimate:
 *    `-u <remote>` or `--set-upstream <remote>`. The literal `-u `/`--set-upstream ` prefix means
 *    only a command that STARTS with that flag can match; nothing with a different first token
 *    (including an injected refspec in that slot) does.
 * 4. `LOOP_PUSH_ASK_FLAG_EXTRA` (`'git push -u * * HEAD:loop/*'` / `--set-upstream` twin) — ask,
 *    ordered AFTER (3) to re-close it: ANYTHING beyond `-u <remote>` before the refspec — a
 *    third token, e.g. `-u origin main HEAD:loop/x` — puts a literal space inside what (3)'s
 *    single wildcard would otherwise swallow whole, so this fires and wins back from (3).
 * 5. `LOOP_PUSH_ASK_TRAILING` (`'git push * HEAD:loop/* ?*'`) — ask. Requires ONE more character,
 *    ANYWHERE, past the refspec, via `?` (`Wildcard.match`'s single-char wildcard) rather than a
 *    bare trailing `*`: a pattern ENDING in literal `" *"` hits upstream's own special case
 *    (`escaped.endsWith(' .*')` -> `'( .*)?'`), making that whole clause OPTIONAL and silently
 *    re-allowing the plain push this tier exists to still catch. Catches an injected refspec, or
 *    anything else, AFTER the loop one (`git push origin HEAD:loop/x HEAD:main`,
 *    `… HEAD:loop/x main`) — order relative to the others does not matter for this tier, since
 *    nothing else in this chain inspects text after the refspec.
 *
 * A second `loop/*` refspec after the first also trips tier 5 and asks — harmless, and accepted
 * rather than chased: the engine never emits one, and telling it apart from an injected `main`
 * needs no extra tier, since both are "something after the refspec".
 *
 * NO REMAINING CEILING for the realistic shapes: every 2+-token prefix — a flag, an injected
 * refspec, colon or not — is caught by (2) unless it is exactly the one legitimate `-u`/
 * `--set-upstream` + remote pair, which (4) still catches the moment anything rides along with
 * it. The one shape this chain cannot see is a BARE SINGLE flag occupying the sole "remote"
 * slot with nothing else before the refspec (`git push --all HEAD:loop/x`, one token, same shape
 * as a legitimate bare remote) — indistinguishable from a real remote name by token count alone,
 * and not a practical gap: a leading `-`/`--` token is parsed by git as an OPTION, never as the
 * remote, so this exact shape either errors (no remote given) or reads the refspec text itself
 * as the remote and fails to resolve it — it does not reach a working push to `main`. (Before
 * 2026-10-17 `LAW_IV_BASH`'s force-push globs re-asked it too; they are gone, and the OpenCode
 * guard's `lossReason` now judges a forced push by its real target.)
 */
const LOOP_PUSH_ASK_EXTRA = ['git push * * HEAD:loop/*', 'git push * * HEAD:refs/heads/loop/*'];
const LOOP_PUSH_ALLOW_FLAG = [
  'git push -u * HEAD:loop/*', 'git push --set-upstream * HEAD:loop/*',
  'git push -u * HEAD:refs/heads/loop/*', 'git push --set-upstream * HEAD:refs/heads/loop/*',
];
const LOOP_PUSH_ASK_FLAG_EXTRA = [
  'git push -u * * HEAD:loop/*', 'git push --set-upstream * * HEAD:loop/*',
  'git push -u * * HEAD:refs/heads/loop/*', 'git push --set-upstream * * HEAD:refs/heads/loop/*',
];
const LOOP_PUSH_ASK_TRAILING = ['git push * HEAD:loop/* ?*', 'git push * HEAD:refs/heads/loop/* ?*'];

/**
 * The tiers after `git push*`, in the `findLast` order the docblocks above depend on — ONE
 * ordered table, so `defaultPermission` and `OWNED_BASH` cannot disagree about it.
 */
const PUSH_CHAIN = [
  [LOOP_PUSH_ALLOW, 'allow'], [LOOP_PUSH_ASK_EXTRA, 'ask'], [LOOP_PUSH_ALLOW_FLAG, 'allow'],
  [LOOP_PUSH_ASK_FLAG_EXTRA, 'ask'], [LOOP_PUSH_ASK_TRAILING, 'ask'], [LAW_IV_BASH, 'ask'],
];

/**
 * An outward-facing act asks (review 2026-12, S9): a publish, a release, a merge past branch
 * protection. Deletion Is Deliberate asks for every outward-facing act, so these keys are under no
 * switch, `--no-deletion-gate` included, as the hook's `outboundAct` is not. Their own tier, after
 * `PUSH_CHAIN`: no key there names `npm` or `gh`, so the order between the two is free. Within
 * it, `findLast` order: the dry-run allows come after the publish asks. pnpm and berry's `yarn npm
 * publish` read `--dry-run` as npm does (F43); v1's `yarn publish` has none, so it has no allow.
 * Each allow ends in a literal ` *`, which upstream's `Wildcard.match` makes optional, so `--dry-run` matches as the last word or
 * before a space, and `--dry-run=false` still asks. OpenCode judges each parsed command alone, so
 * `npm publish --dry-run && npm publish` meets the ask on its second command. A plain `gh pr merge`
 * stays free: the parent session's merge automation runs it (R13). The guard asks on V2 and
 * refuses on V1 the forms these keys cannot see (`outboundAct`'s `direct`).
 */
const OUTBOUND_BASH = [
  [['npm publish*', 'pnpm publish*', 'yarn publish*', 'yarn npm publish*', 'gh release create*', 'gh pr merge *--admin*'], 'ask'],
  [['npm publish *--dry-run *', 'pnpm publish *--dry-run *', 'yarn npm publish *--dry-run *'], 'allow'],
];

// `deletionGate === false` (`--no-deletion-gate`) drops the `LAW_IV_BASH` tier and nothing else;
// the keys stay OWNED, so an existing file reports them as stranded.
function defaultPermission(doctrines = null, excluded = [], deletionGate = true) {
  const bash = {};
  if (consentRuleOn(doctrines, excluded)) {
    bash['git commit*'] = 'ask';
    bash['git push*'] = 'ask';
  }
  for (const [keys, verdict] of PUSH_CHAIN) {
    if (keys === LAW_IV_BASH && deletionGate === false) continue;
    for (const k of keys) bash[k] = verdict;
  }
  for (const [keys, verdict] of OUTBOUND_BASH) for (const k of keys) bash[k] = verdict;
  return { bash };
}

/**
 * Every `permission.bash` key Geneseed has ever written — the OWNED set, which is not the same
 * as the set `defaultPermission` returns for a given selection. The two process-pack keys are
 * in it whether or not this build wants them, because reconciling an EXISTING opencode.json
 * has to be able to recognise a key that is Geneseed's business at all — to add it back when
 * the pack returns, and to name it when this build no longer wants it but will not remove it.
 */
const OWNED_BASH = ['git commit*', 'git push*',
  ...PUSH_CHAIN.flatMap(([keys]) => keys), ...OUTBOUND_BASH.flatMap(([keys]) => keys)];

/**
 * The verdict Geneseed itself writes for each owned key — what "still reads as ours" means.
 * Exported for `unmergeOpencodeJson`, which takes a recorded gate back at uninstall under the
 * same two conditions a pack-off rebuild does: recorded, and still at this verdict.
 */
export const OWNED_VERDICT = new Map([['git commit*', 'ask'], ['git push*', 'ask']]);
for (const [keys, verdict] of [...PUSH_CHAIN, ...OUTBOUND_BASH]) for (const k of /** @type {string[]} */ (keys)) OWNED_VERDICT.set(k, /** @type {string} */ (verdict));

/**
 * Bring an ALREADY-WRITTEN `permission` block back into line with the pack selection, and
 * touch nothing else. Returns `[changed, stranded]` — whether anything moved, and the owned
 * keys this build does NOT want but refuses to take away.
 *
 * ⚠ THIS IS THE FIX FOR A BOUNDARY FROZEN AT FIRST WRITE. `mergeOpencodeJson` used to add the
 * whole block only when the key was absent, so on a file that already had one the git gate was
 * whatever the FIRST emit happened to write, forever — and the direction that matters is
 * turning the process pack back ON, which left the gate ABSENT while AGENT.md stated the rule.
 * That direction is pure ADDITION and it is fixed here. Claude's side never had the hole;
 * `mergeClaudeSettings` prunes and re-adds its managed groups on every emit, because that file
 * has a MANAGED BLOCK and this one does not.
 *
 * ⚠ REMOVAL IS GUARDED BY OWNERSHIP, NOT BY VALUE — and this is the second thing the first cut
 * got wrong. `opencode.json` is USER CO-OWNED: the WIRE stage reconciles it, it does not own
 * it. Geneseed may take back an entry it wrote; it may never take back one the user wrote.
 * Dropping every unwanted key that still read `'ask'` treated the VALUE as the ownership
 * record, so a user who had typed their own `"git commit*": "ask"` — a perfectly ordinary
 * thing to want, and the value Geneseed writes precisely because it is the obvious one — had
 * it DELETED by a pack-off build.
 *
 * THE RECORD IS THE MANIFEST'S `bash_gates` (5.2.0), the `bash` twin of `skill_denies` and
 * `edit_asks`: the keys an emit itself ADDED, because they were absent when it ran. `record` is
 * the previous manifest's list, as a Set, updated in place. A key that was already there, at
 * any value, is the user's and is never claimed — the value is what a user would write too, and
 * the carrier's `Active packs:` marker cannot stand in for a record either: this same emit
 * rewrites it BEFORE `mergeOpencodeJson` runs, so it answers with the NEW selection and would
 * licence every removal. (This docblock once ruled the record out as "a new marker file"; the
 * manifest has since carried two such records, so it is one more key, not one more file.)
 *
 * So an unwanted owned key goes only when BOTH hold: it is recorded, and it still reads
 * Geneseed's own verdict (`OWNED_VERDICT`) — the record licenses taking back our entry, not
 * whatever a user has since put under that key. Anything else stays and is reported as
 * `stranded`, so the user is told rather than left to discover it.
 *
 * `pruneAll` (`--prune-gates`) IS THE USER SAYING "THEY ARE YOURS" for an install that predates
 * the record: every `opencode.json` written before 5.2.0 has the gates and no `bash_gates`, so
 * without it they would be stranded for good. For that one build it stands in for the record;
 * the value check stays, so an entry the user re-scoped is still kept. One-shot: no marker
 * records it and no rebuild replays it.
 *
 * A stranded gate is wired for a rule this build does not make binding, which is the
 * FAIL-CLOSED direction — the boundary asks for a confirmation the constitution no longer
 * compels, exactly as the commit skill's own consent step does with the pack off. The unsafe
 * direction, a rule with no gate behind it, cannot occur here. A FRESH file is unaffected:
 * `mergeOpencodeJson` writes `defaultPermission(doctrines, excluded)` whole, so a new pack-off install
 * has no git gate at all.
 *
 * ⚠ KEY ORDER IS NOT RECONCILED, DELIBERATELY. `defaultPermission` emits its keys in a fixed
 * order, so a FRESH write is tidy; an off→on reconcile appends the two process keys after the
 * force-push pair and the block reads out of order from then on. Restoring the order means
 * rewriting a map whose other entries belong to the user — sorting THEIR keys to tidy OURS is
 * the value-over-ownership mistake in a second suit, and JSON object order carries no meaning
 * to OpenCode. So the order is left as found and only membership is reconciled.
 *
 * Returns a third element, `opaque`: the shape reason wiring was impossible, or `null`. The
 * caller warns on it. This is the one branch where the boundary can end up with NO Geneseed
 * gate at all while the constitution states the rule — the unsafe direction — so it must not
 * also be the silent one. `removed` collects the keys taken back, for the commented-`.jsonc`
 * branch, which cannot write and has to name them instead.
 * @returns {[boolean, string[], string | null]}
 */
function reconcileOpencodePermission(perm, want, record = new Set(), pruneAll = false, removed = []) {
  // A `permission` that is not an object, or whose `bash` is not one — OpenCode also accepts a
  // bare `"bash": "allow"` — is a shape this function has no owned keys inside of. Leaving it
  // exactly as found is the whole point; rewriting it into a map would DELETE a blanket policy
  // the user wrote, which is a bigger change than the one being reconciled.
  if (!isDict(perm)) return [false, [], 'is not an object'];
  if (has(perm, 'bash') && !isDict(get(perm, 'bash'))) {
    return [false, [], 'has a "bash" that is not an object'];
  }
  const fresh = !has(perm, 'bash');
  const bash = fresh ? {} : get(perm, 'bash');
  let changed = false;
  const stranded = [];
  let addedAny = false;
  for (const k of OWNED_BASH) {
    if (has(want.bash, k)) {
      if (!has(bash, k)) { bash[k] = want.bash[k]; changed = addedAny = true; record.add(k); }
    } else if (has(bash, k)) {
      if ((record.has(k) || pruneAll) && bash[k] === OWNED_VERDICT.get(k)) {
        delete bash[k];
        removed.push(k);
        changed = true;
      } else stranded.push(k);
      // Taken back, or re-scoped by the user since: either way no longer ours to remember.
      record.delete(k);
    } else record.delete(k);
  }
  if (addedAny && fresh) perm.bash = bash;
  // The last gate out takes the map with it, as uninstall drops an emptied `permission.skill`.
  if (removed.length && !fresh && !Object.keys(bash).length) delete perm.bash;
  return [changed, stranded, null];
}

/**
 * The gates a `--prune-gates` build of this selection would take out of `jsonPath`, read without
 * writing — the console's notice and its "Remove stranded gates" button (Installs page).
 *
 * It runs `reconcileOpencodePermission` itself on a copy, so it cannot disagree with the build
 * about what is stranded: the keys it declines to remove, minus the ones a user re-scoped (a
 * value that is no longer `OWNED_VERDICT`), which `--prune-gates` keeps too. A recorded gate
 * never shows here: a plain rebuild already takes it back. `commented` says the file has
 * comments, where a build names the keys but cannot write — the console says "by hand" then.
 * Nothing to read, no `permission`, or a shape the build cannot wire into: no keys.
 * @returns {{ keys: string[], commented: boolean }}
 */
export function prunableGates(jsonPath, doctrines = null, excluded = [], deletionGate = true,
  record = []) {
  const { state, data, hadComments } = loadJsonObject(opencodeTarget(jsonPath));
  if (state !== 'ok' || !has(data, 'permission')) return { keys: [], commented: false };
  const perm = structuredClone(get(data, 'permission'));
  const [, stranded] = reconcileOpencodePermission(perm,
    defaultPermission(doctrines, excluded, deletionGate), new Set(record));
  const bash = isDict(perm) && isDict(get(perm, 'bash')) ? get(perm, 'bash') : {};
  const keys = stranded.filter((k) => bash[k] === OWNED_VERDICT.get(k));
  return { keys, commented: keys.length > 0 && !!hadComments };
}

/**
 * `permission.skill` rows for OpenCode's O-1 fix (opencode-verdict.md): a skill marked
 * `<!-- invocation: user -->` is still model-invocable there (Claude Code's
 * `disable-model-invocation` has no OpenCode equivalent), so each one gets an explicit
 * `"<name>": "deny"` — confirmed against upstream `permission.ts` (`skill: Schema.optional(Rule)`,
 * `Rule = Action | Record<string,Action>`) and `Skill.available`'s `Permission.evaluate("skill",
 * …)` filter. `/name` still runs it: `Command`'s skill loop reads `skill.all()`, never the
 * permission-filtered list, so the command path is untouched by design.
 */
function defaultSkillPermission(names) {
  const skill = {};
  for (const n of names) skill[n] = 'deny';
  return skill;
}

/**
 * Add any of `names` missing from an EXISTING `permission.skill` (each one pushed onto `added`),
 * and remove any of `staleNames` that still read `"deny"` — the `skill` twin of
 * `reconcileOpencodePermission`, but with a DIFFERENT removal rule. `reconcileOpencodePermission`
 * never removes a bash key because nothing on disk records which `ask`/`allow` entry is
 * Geneseed's; a skill deny has a record instead: the manifest's `skill_denies`, the names a
 * previous emit itself ADDED (never a name whose deny was already there — that one is the
 * user's, even on a Geneseed skill). The caller reads it into `staleNames` = "recorded by the
 * PREVIOUS build, not wanted by THIS one" — a skill that lost its `<!-- invocation: user -->`
 * marker, or was `--exclude-skills`'d. The value check on top still guards a user's own
 * re-scoped `"allow"`/`"ask"` for a recorded name — the record licenses taking back Geneseed's
 * OWN entry, not whatever is there now.
 *
 * A non-object `permission.skill` (a blanket `"skill": "allow"`/`"deny"`/`"ask"`) is the
 * user's own policy and is left alone, reported as opaque — same contract as
 * `reconcileOpencodePermission`'s `bash` shape guard. `staleNames` is silently skipped in that
 * case too: there is no per-name object to delete from.
 * @returns {[boolean, string | null]}
 */
function reconcileOpencodeSkillPermission(perm, names, staleNames = [], added = []) {
  if (!has(perm, 'skill')) {
    if (!names.length) return [false, null];
    perm.skill = defaultSkillPermission(names);
    added.push(...names);
    return [true, null];
  }
  const skill = get(perm, 'skill');
  if (!isDict(skill)) return [false, names.length ? 'has a "skill" that is not an object' : null];
  let changed = false;
  for (const n of names) {
    if (!has(skill, n)) { skill[n] = 'deny'; changed = true; added.push(n); }
  }
  for (const n of staleNames) {
    if (skill[n] === 'deny') { delete skill[n]; changed = true; }
  }
  return [changed, null];
}

/**
 * External Gate on OpenCode (A2 L1): the `permission.edit` keys that make OpenCode itself ASK
 * before a write tool touches a file that can switch a gate off — every `opencode.json(c)`
 * (OpenCode reads one from every dir up to the git root, `config/paths.ts`), the global
 * `config.json` it also reads (`config.ts` `globalConfigFile`), the install's `AGENT.md` (its gate
 * markers; a project install writes it at `agentRel`, the global one in `cfgDir`), the install
 * dir's `excludes.json`, manifest, emit marker and `plugins/geneseed-*.js`, the other hosts' hook
 * settings (`.claude/`, `.openclaude/`, `.bob/`), and the hook shim dir. An ask, never a deny: the
 * user rejected a guard that refuses a host's shared config.
 *
 * Each tail is emitted bare and `*\/`-prefixed. Verified against OpenCode's source (v1.3.4,
 * v1.19.0, v2.2.1) and live (`debug agent`, 1.19.5 and 2.2.1): the edit, write and apply_patch
 * tools ask with the path relative to the worktree (1.x) or the session dir (2.x, absolute when
 * outside), `\` folded to `/`; `*` is `.*` and crosses `/`, case-insensitive on Windows; the LAST
 * matching rule wins and user config rules come after the built-in agent defaults. So the bare
 * form catches a path at the root, the prefixed one a path below it, a `../` path or an absolute
 * one. A project `AGENT.md` gets narrow keys only — `*\/AGENT.md` would ask about every one in the
 * repo: relative to the install root (`agentRel`), to the git root (1.x matches from there, so a
 * monorepo subpackage install needs it), and `*../` for a 2.x session started in a subdir (a path
 * inside the project is relative to the session dir there, `file-access.ts` `resolve`). Never the
 * absolute path: a project opencode.json is often committed, and teammates do not share it.
 */
export function opencodeEditAsks(cfgDir, global, agentRel = null, doctrines = null, excluded = []) {
  const cfg = path.basename(cfgDir);
  const tails = ['opencode.json', 'opencode.jsonc', ...['excludes.json', GLOBAL_MANIFEST, '.geneseed-emit',
    'plugins/*', 'plugin/*', 'agents/*.md', 'agent/*.md', 'mode/*.md', 'modes/*.md', 'tool/*', 'tools/*',
    // `<cfg>/AGENT.md` in a project install too: the guard reads it BEFORE the project's own carrier
    // (`CARRIER_DIRS`), so a file planted there would set its gate markers and rule exclusions.
    'AGENT.md', ...(global ? ['config.json'] : [])].map((f) => `${cfg}/${f}`),
  ...['.claude', '.openclaude', '.bob'].flatMap((m) => [`${m}/settings.json`, `${m}/settings.local.json`]),
  // Antigravity wires its hooks in `.agents/hooks.json` and has no `settings.json` (final review M6).
  // It reads that folder as `.agent`, `_agents` or `_agent` too (Gemini review F8): each one's
  // `hooks.json` asks the same, and the guard, which leaves `hooks.json` to this ask, passes it.
  ...['.agents', ...AGY_ALIAS_MARKERS].map((m) => `${m}/hooks.json`),
  '.bob/settings/settings.json',
  // Persist Insight: the rule stores, which the guard no longer releases on a re-issue. The coined
  // names match anywhere, as the guard and Claude's rule gate match them. Memory is written freely
  // (owner decision, 2026-11-08), so its keys are gone; a re-emit sweeps the ones an install recorded.
  // With process 1 excluded (or its pack off) the rule files lose their ask too, and a re-emit sweeps it.
  ...(ruleOn(STORE_RULE, doctrines, excluded) ? ['user-rules.md', 'user-rules.draft.md'] : [])];
  const keys = [];
  if (agentRel) {
    const abs = path.resolve(path.dirname(cfgDir), agentRel);
    const git = gitRootOf(path.dirname(abs));
    const gitRel = git ? path.relative(git, abs).split(path.sep).join('/') : agentRel;
    keys.push(...new Set([agentRel, gitRel, `*../${agentRel}`,
      ...(agentRel.includes('/') ? [`*/${agentRel}`] : [])]));
  }
  try {
    const home = shimHome();
    // The default `~/.geneseed` is a name no project folder wears; any other home is matched
    // only absolutely (2.x), since `*/tools/bin/*` would ask about every repo's `tools/bin`.
    if (path.basename(home) === '.geneseed') tails.push('.geneseed/bin/*');
    else keys.push(`${path.resolve(home).split(path.sep).join('/')}/bin/*`);
  } catch { /* a `~user` GENESEED_HOME has no shim dir to name; the rest still ask */ }
  return [...tails.flatMap((t) => [t, `*/${t}`]), ...keys];
}

/**
 * Wire `keys` into `perm.edit` as `"ask"`, and record what was Geneseed's doing — the `edit` twin
 * of `reconcileOpencodeSkillPermission`. `record` is the previous manifest's `{ asks, shorthand }`
 * and is updated in place: `asks` gains each key this call added (a key already there, any value,
 * is the user's and is never claimed), `shorthand` keeps the user's blanket `"allow"` that this
 * call widened into `{ "*": "allow", …ours }` so uninstall can put it back. A blanket `"ask"` or
 * `"deny"` already covers our files, so it is left alone. Anything else is reported opaque.
 * A recorded key this build no longer wants (the key list changed) is swept while it still reads
 * `"ask"`, as `reconcileOpencodeSkillPermission` sweeps a stale deny.
 * @returns {[boolean, string | null]}
 */
function reconcileOpencodeEditPermission(perm, keys, record) {
  if (!keys.length) return [false, null];
  let edit = get(perm, 'edit');
  let swept = false;
  if (isDict(edit)) {
    for (const k of record.asks.filter((r) => !keys.includes(r))) {
      if (edit[k] === 'ask') { delete edit[k]; swept = true; }
    }
  }
  record.asks = record.asks.filter((r) => keys.includes(r));
  if (edit === 'ask' || edit === 'deny') return [false, null];
  let changed = swept;
  if (edit === 'allow') {
    record.shorthand = 'allow';
    edit = perm.edit = { '*': 'allow' };
    changed = true;
  } else if (!has(perm, 'edit')) {
    edit = perm.edit = {};
  } else if (!isDict(edit)) {
    return [false, 'has an "edit" that is neither an action nor an object'];
  }
  const kept = [];
  for (const k of keys) {
    if (!has(edit, k)) { edit[k] = 'ask'; changed = true; record.asks.push(k); } else if (edit[k] !== 'ask') kept.push(k);
  }
  record.asks = [...new Set(record.asks)].sort();
  return [changed, kept.length ? `keeps your own ${kept.map((k) => jsonDumps(k)).join(', ')}` : null];
}

/** `_build_settings._opencode_target`. Only caller of a `.json` -> `.jsonc` suffix swap. */
export function opencodeTarget(jsonPath) {
  const ext = path.extname(jsonPath);
  const jsonc = (ext ? jsonPath.slice(0, jsonPath.length - ext.length) : jsonPath) + '.jsonc';
  return existsSync(jsonc) ? jsonc : jsonPath;
}

/**
 * `_build_settings._warn_commented_jsonc`. Prints to STDOUT — the Python's own choice.
 *
 * `permission` is THREE-STATE, not a boolean: `'add'` for a file with no `permission` key,
 * `'reconcile'` for one that has a block this build would have wired gates into, and falsy for
 * neither. A commented file (`.json` or `.jsonc`) is never rewritten — that is what "your edits are kept" buys —
 * so the only thing this branch can do about a stale block is SAY SO, and telling a file that
 * already has a `permission` key to add one is not saying so. Any other truthy value is read as
 * `'add'`, which is what the boolean callers this replaced meant.
 */
function warnCommentedJsonc(target, agentPath, permission,
  includeLsp = false, prefix = 'geneseed', doctrines = null, excluded = [], skillNames = [],
  deletionGate = true, editAsks = [], includeDepth = false) {
  process.stdout.write(`[${prefix}] ${path.basename(target)} has comments — not rewriting `
    + 'it (your edits are kept). Add this to its "instructions" array by hand:\n');
  process.stdout.write(`[${prefix}]     ${jsonDumps(agentPath)}\n`);
  if (permission) {
    process.stdout.write(permission === 'reconcile'
      ? `[${prefix}] and its "permission".bash is missing gates this build wires — `
        + 'reconcile it by hand against:\n'
      : `[${prefix}] and, for Geneseed's default ask-gates, a "permission" key:\n`);
    for (const line of jsonDumpsIndent(defaultPermission(doctrines, excluded, deletionGate)).split('\n')) {
      process.stdout.write(`[${prefix}]     ${line}\n`);
    }
    if (skillNames.length) {
      process.stdout.write(`[${prefix}] and, to hide its user-only skills from the model, a `
        + '"permission"."skill" key:\n');
      for (const line of jsonDumpsIndent(defaultSkillPermission(skillNames)).split('\n')) {
        process.stdout.write(`[${prefix}]     ${line}\n`);
      }
    }
    if (editAsks.length) {
      process.stdout.write(`[${prefix}] and, so a write to a gate's own configuration asks first, `
        + 'these keys in "permission"."edit" (after any "*" key):\n');
      for (const line of jsonDumpsIndent(Object.fromEntries(editAsks.map((k) => [k, 'ask']))).split('\n')) {
        process.stdout.write(`[${prefix}]     ${line}\n`);
      }
    }
  }
  if (includeLsp) {
    process.stdout.write(`[${prefix}] and, to enable code intelligence, a top-level `
      + '"lsp": true\n');
  }
  if (includeDepth) {
    process.stdout.write(`[${prefix}] and, to cap subagent nesting at two levels, a top-level `
      + '"subagent_depth": 2\n');
  }
}

/** `_build_settings._merge_opencode_json`. Returns the resolved target path.
 *
 * Zero runtime callers — re-measured this phase and still true. The MCP module
 * re-implements the inverse itself rather than inherit this one's permission/lsp side
 * effects, so the only crossings are the two emit-tree ones (`_build_emit.emit_opencode`,
 * `_build_global.emit_opencode_global`).
 *
 * `result.skillsAdded` is set to the `permission.skill` denies this call added ONLY when the
 * file on disk now matches what it computed (written, or nothing to change). Left unset on
 * every path that wrote nothing — unreadable, not an object, commented, write
 * failure — so the caller keeps its previous record rather than claiming denies never written.
 * `result.bashGates` (the next `bash_gates`, from `oldGates`) follows the same rule.
 * `pruneGates` is `--prune-gates`: see `reconcileOpencodePermission`. */
export function mergeOpencodeJson(p, agentPath, doctrines = null, excluded = [], skillNames = [],
  staleSkillNames = [], result = {}, deletionGate = true, editAsks = [], oldEdit = null,
  oldGates = [], pruneGates = false) {
  const target = opencodeTarget(p);
  let config = { $schema: OPENCODE_SCHEMA, instructions: [] };
  const { state, data, hadComments, error } = loadJsonObject(target);
  if (state === 'unreadable') {
    process.stderr.write(`[geneseed] WARN: could not read ${target} (${error.message}) `
      + `— NOT touching it. Add ${jsonDumps(agentPath)} to its "instructions" array by `
      + "hand once it's readable again.\n");
    return target;
  }
  if (state === 'invalid' || state === 'notObject') {
    process.stderr.write(`[geneseed] ${path.basename(target)} is not a JSON object — NOT `
      + `rewriting it (fix the file, then re-run). Add ${jsonDumps(agentPath)} to its `
      + '"instructions" once repaired.\n');
    return target;
  }
  if (state === 'ok') config = data;
  if (!has(config, '$schema')) config.$schema = OPENCODE_SCHEMA;
  let instr = get(config, 'instructions');
  if (!Array.isArray(instr)) instr = [];
  const addInstr = indexOfDeepEqual(instr, agentPath) < 0;
  if (addInstr) instr.push(agentPath);
  config.instructions = instr;
  // Absent ⇒ write the whole block; present ⇒ reconcile Geneseed's own git keys. Adding is
  // unconditional; removal is not this stage's to make (see `reconcileOpencodePermission`), so
  // the second return value is what it declined to take away. `addPerm` stays a separate flag
  // from "something changed" because the two produce DIFFERENT advice on a commented file.
  const addPerm = !has(config, 'permission');
  let permChanged = addPerm;
  let stranded = [];
  let opaque = null;
  let skillOpaque = null;
  let permIsObject = true;
  const added = [];
  const gates = new Set(oldGates);
  const gatesRemoved = [];
  let permOther = false;   // a `permission.skill` or `.edit` change, as opposed to a bash gate's
  // The edit record is a copy, filled in place, and handed back only on the paths that wrote.
  const edit = { asks: [...((oldEdit && oldEdit.asks) || [])], shorthand: (oldEdit && oldEdit.shorthand) || null };
  let editNote = null;
  if (addPerm) {
    config.permission = defaultPermission(doctrines, excluded, deletionGate);
    gates.clear();
    for (const k of Object.keys(config.permission.bash)) gates.add(k);
    if (skillNames.length) {
      config.permission.skill = defaultSkillPermission(skillNames);
      added.push(...skillNames);
    }
    reconcileOpencodeEditPermission(config.permission, editAsks, edit);
  } else {
    const perm = get(config, 'permission');
    permIsObject = isDict(perm);
    [permChanged, stranded, opaque] = reconcileOpencodePermission(perm,
      defaultPermission(doctrines, excluded, deletionGate), gates, pruneGates, gatesRemoved);
    // Independent of the `bash` shape: a `permission.bash` the build cannot wire into must
    // not also block the UNRELATED `permission.skill` key from being reconciled.
    if (permIsObject) {
      let skillChanged;
      [skillChanged, skillOpaque] = reconcileOpencodeSkillPermission(perm, skillNames, staleSkillNames,
        added);
      permChanged = permChanged || skillChanged;
      let editChanged;
      [editChanged, editNote] = reconcileOpencodeEditPermission(perm, editAsks, edit);
      permChanged = permChanged || editChanged;
      permOther = skillChanged || editChanged;
    }
  }
  // The shape said no. This is the direction the residue warning above is NOT — a rule stated
  // in AGENT.md with nothing behind it — and it used to pass in silence, because a blanket
  // `"permission": {"bash": "allow"}` makes every reconcile a no-op and the whole merge then
  // short-circuits before any of the three WARNs below. Reported, never rewritten: the blanket
  // policy is the user's answer and it wins (`generate.test.mjs` pins that it survives).
  if (opaque) {
    // `permIsObject` is false only here: `permission` itself is not an object at all, so the
    // skill reconcile above never ran either — the unwired skill denies are folded into THIS
    // one WARN rather than going unmentioned (a dedicated `skillOpaque` needs `perm` to be a
    // dict to even look at `perm.skill`, which this case by definition is not).
    const wanted = defaultPermission(doctrines, excluded, deletionGate).bash;
    const names = [...OWNED_BASH.filter((k) => has(wanted, k)),
      ...(!permIsObject ? skillNames : [])];
    process.stderr.write(`[geneseed] WARN: "permission" in ${path.basename(target)} `
      + `${opaque}, so Geneseed cannot wire its own gates into it — including `
      + `${names.map((k) => jsonDumps(k)).join(', ')}. Your policy is left exactly as written; the `
      + 'harness states those rules but nothing enforces them at this boundary.\n');
  }
  if (skillOpaque) {
    process.stderr.write(`[geneseed] WARN: "permission"."skill" in ${path.basename(target)} `
      + `${skillOpaque}, so Geneseed cannot wire its own skill-visibility gates into it — `
      + `including ${skillNames.map((k) => jsonDumps(k)).join(', ')}. Your policy is left `
      + 'exactly as written; those skills stay in the model\'s catalogue.\n');
  }
  // Told, not silently left: these are gates for a rule this build does not make binding, kept
  // because Geneseed cannot prove it was the one that wrote them. stderr, like the other two
  // WARNs here — the emit's stdout is byte-compared by the golden corpus.
  if (stranded.length) {
    process.stderr.write(`[geneseed] WARN: ${path.basename(target)} keeps `
      + `${stranded.map((k) => jsonDumps(k)).join(', ')} under "permission".bash — the `
      + 'rule behind those gates (a doctrine, or the deletion gate) is off in this build, but '
      + 'Geneseed has no record that it wrote them, so it leaves them. Run this build once '
      + 'with --prune-gates to remove those still set as Geneseed writes them, or delete them '
      + 'by hand.\n');
  }
  if (editNote) {
    process.stderr.write(`[geneseed] WARN: "permission"."edit" in ${path.basename(target)} `
      + `${editNote}, so a write to a gate's own configuration there may not ask. Your policy is `
      + 'left exactly as written.\n');
  }
  const addLsp = !has(config, 'lsp');
  if (addLsp) config.lsp = true;
  // Foreman's depth, main → worker → sub-worker, as OpenCode's own cap: absent ⇒ written,
  // present ⇒ the user's. Left at uninstall, as `lsp` is.
  const addDepth = !has(config, 'subagent_depth');
  if (addDepth) config.subagent_depth = 2;
  if (!addInstr && !permChanged && !addLsp && !addDepth) {
    result.skillsAdded = added;
    result.editRecord = edit;
    result.bashGates = [...gates];
    return target;
  }
  // ⚠ THE COMMENTS DECIDE, NOT THE EXTENSION. OpenCode reads `opencode.json` as JSONC too, so a
  // commented plain `.json` is as much the user's prose as a `.jsonc`; this once tested the
  // extension as well, and such a file was rewritten with its comments dropped.
  if (hadComments) {
    // Named, since this branch cannot take them out; `bash_gates` keeps its old value (the
    // caller's rule for a merge that wrote nothing), so they are still ours on the next emit.
    if (gatesRemoved.length) {
      process.stderr.write(`[geneseed] WARN: ${path.basename(target)} has comments, so it is `
        + 'not rewritten: remove these from its "permission".bash by hand — the rule behind '
        + `them is off in this build: ${gatesRemoved.map((k) => jsonDumps(k)).join(', ')}.\n`);
      // Nothing but removals: the paste-in advice below is for what a file is MISSING.
      const gateAdds = [...gates].some((k) => !oldGates.includes(k));
      if (!addInstr && !addPerm && !gateAdds && !permOther && !addLsp && !addDepth) return target;
    }
    // ⚠ THE TWO CASES GIVE OPPOSITE ADVICE, and telling a file that HAS a `permission` key to
    // add one is how the first cut of this got it wrong. `add` = there is no block, here is the
    // whole one; `reconcile` = there is a block and it is missing gates this build wires, and
    // this branch cannot write them because rewriting would drop the user's comments.
    //
    // DECIDED, NOT DEFERRED: a commented file is never rewritten and never will be. A
    // comment-preserving JSONC writer is a parser, an AST and a printer — a dependency-free
    // one, since this package ships zero — to keep formatting nobody asked us to touch, in a
    // file Geneseed co-owns rather than owns. The advice above is the whole remedy: the exact
    // block to paste, split by which of the two situations the reader is actually in. It is
    // stdout, not stderr, because on this path the paste-in IS the output.
    warnCommentedJsonc(target, agentPath, addPerm ? 'add' : (permChanged && 'reconcile'),
      addLsp, 'geneseed', doctrines, excluded, skillNames, deletionGate, editAsks, addDepth);
    return target;
  }
  try {
    atomicWriteJson(target, config);
    result.skillsAdded = added;
    result.editRecord = edit;
    result.bashGates = [...gates];
  } catch (e) {
    if (!isOsError(e)) throw e;
    process.stderr.write(`[geneseed] WARN: could not write ${target} (${e.message}) — `
      + `the harness will NOT auto-load until this is fixed. Add ${jsonDumps(agentPath)} `
      + 'to its "instructions" array by hand.\n');
  }
  return target;
}

// `except OSError as e: f"({e})"` is inlined as `e.message` at each call site above and below.
// Python renders `[Errno 13] Permission denied: 'C:\\x\\y'`; Node's message is
// `EACCES: permission denied, open 'C:\x\y'`. The two cannot be made to agree, so the parity
// gate does not drive a cell through a real fs failure — it exercises the branch with an
// injectable failure instead and compares everything except the OS's own wording.
