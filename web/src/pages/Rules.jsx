import React, { useEffect, useRef, useState } from 'react'
import { api } from '../api/index.js'
import Loading from '../components/Loading.jsx'
import ErrorState from '../components/ErrorState.jsx'
import EmptyState from '../components/EmptyState.jsx'
import InstallPicker from '../components/InstallPicker.jsx'
import { useConfirm } from '../hooks/useConfirm.jsx'
import { useFileEditor } from '../hooks/useFileEditor.js'
import { useInstallFiles } from '../hooks/useInstalls.js'
import { installTag, pairOf } from '../lib/hosts.js'

// Rules — the user's own standing rules (user-rules.md, one file shared by every global
// install). The page is the curation surface for the file the agent obeys alongside the Dictates:
// list with status/scope chips and add/edit/retire. Each rule shows what it costs and the page
// its total, with no ceiling: a bloated rule set is ignored, not obeyed (Design decision 7), and
// that call is the user's. Rules the fold drafted wait in Pending, decided here or by the rule
// Rite: the server applies the same steps (js/build/rule-decide.mjs). Every mutation carries the
// fingerprint of the content we last read; a 409 means an agent session edited the file first,
// and we reload instead of clobbering its write. The open form is a useFileEditor
// draft, so a reload never wipes it and leaving with it unsaved asks first.

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`
const approxTokens = (n) => `≈${n.toLocaleString('en-US')} tokens`

const EMPTY_FORM = { title: '', body: '', scope: 'project', trial_until: '' }

// The scopes the rule skill documents. A hand-written other one (`team`, say) is offered as
// its own option: without it the controlled <select> shows "project" over a rule that is not.
const SCOPES = ['project', 'global']
// `user` is an alias of `global` (the rule skill). Mapped when the editor opens, so only a save
// writes `global`: a rule nobody edits stays as written.
const formScope = (s) => (s === 'user' ? 'global' : s)

// Same line breaks as the server's `splitLines` (js/lib/udiff.mjs); the server stays the authority.
// eslint-disable-next-line no-control-regex
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/
// The server's rule too (`isRuleEdge`, js/hosts/memory-files.mjs): a body line starting `## ` would
// end this rule's block in user-rules.md and could forge another rule. Checked here so the user
// sees why before anything is sent.
const isRuleEdge = (l) => l.startsWith('## ') || /^##\s+R\d+\s*[—–-]+\s*\S/.test(l)

// The 409 notices: a draft save keeps the draft; a delete/graduate has none to keep.
const DRAFT_CONFLICT =
  'user-rules.md changed on disk (an agent session?) — reloaded the fresh copy. ' +
  'Your draft is kept — Save again.'
const RETRY_CONFLICT =
  'user-rules.md changed on disk (an agent session?) — reloaded the fresh copy. Try again.'

// Controlled: the form's state is the page's draft, which outlives a reload. `writeTo` is the
// new-rule form's own install picker; an edit writes back to its rule's install and has none.
function RuleForm({ value: f, onChange, onCancel, onSave, busy, writeTo = null }) {
  // The scope as opened: a hand-written one stays offered even after the user picks another.
  const [scope0] = useState(f.scope)
  const set = (k) => (e) => onChange({ ...f, [k]: e.target.value })
  const bodyError = f.body.trim().split(LINE_BREAK).some(isRuleEdge)
    ? 'A line cannot start with “## ” — user-rules.md reads it as a new rule heading. Use ### or plain text.'
    : ''
  const missing = !(f.title.trim() && f.body.trim())
  const valid = !missing && !bodyError
  return (
    <div className="rule-form">
      {writeTo}
      <label className="field">
        <span>Rule title</span>
        <input
          className="lib-filter"
          type="text"
          value={f.title}
          onChange={set('title')}
          placeholder="Title — short and imperative (e.g. No emoji in commit subjects)"
          autoFocus
        />
      </label>
      <label className="field">
        <span>Rule body</span>
        <textarea
          className="rule-body-input"
          value={f.body}
          onChange={set('body')}
          rows={4}
          placeholder="The rule, stated plainly and testably, in one short paragraph."
          aria-invalid={bodyError ? true : undefined}
          aria-describedby={bodyError ? 'rule-body-error' : undefined}
        />
      </label>
      {bodyError ? (
        <p id="rule-body-error" className="sub sub-wide rule-notice" role="alert">
          {bodyError}
        </p>
      ) : null}
      <div className="row wrap">
        <label className="field">
          <span>Rule scope</span>
          <select className="sel" value={f.scope} onChange={set('scope')}>
            <option value="project">scope: project (this repo, committable)</option>
            <option value="global">scope: global (every repository)</option>
            {SCOPES.includes(scope0) ? null : (
              <option value={scope0}>scope: {scope0} (as written in the file)</option>
            )}
          </select>
        </label>
        <label className="rule-trial-label">
          trial until
          <input
            className="lib-filter rule-date"
            type="date"
            value={f.trial_until}
            onChange={set('trial_until')}
            aria-label="Trial until date (optional)"
          />
        </label>
        <div className="row gap-8" style={{ marginLeft: 'auto' }}>
          <button
            className="btn sm"
            disabled={!valid || busy}
            onClick={() => onSave(f)}
            aria-describedby={missing ? 'rule-form-hint' : undefined}
          >
            {busy ? 'Saving…' : 'Save rule'}
          </button>
          <button className="btn ghost sm" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
      {missing ? (
        <p id="rule-form-hint" className="panel-note">
          A rule needs a title and a body.
        </p>
      ) : null}
    </div>
  )
}

// `tag` names the install the rule lives in, once two or more are listed: the file's own head
// shows it, and the row's verbs say it to a screen reader, since two installs each have an R1. The
// scope chip shows only a scope that differs from the file's `usual`, which the head states.
function RuleRow({ rule, tag, usual, isOpen, onToggle, onEdit, onDelete, onGraduate }) {
  const of = tag ? ` · ${tag}` : ''
  return (
    <div className={`rule-row ${isOpen ? 'on' : ''}`}>
      <button
        className="rule-head"
        onClick={onToggle}
        aria-expanded={isOpen}
        data-rule-head={rule.key}
      >
        <span className="rule-no">R{rule.id}</span>
        <span className="rule-title">{rule.title}</span>
        {formScope(rule.scope) === usual ? null : (
          <span className={`rule-chip ${rule.scope === 'user' ? 'user' : ''}`}>{rule.scope}</span>
        )}
        {rule.status === 'trial' && (
          <span className={`rule-chip trial ${rule.overdue ? 'overdue' : ''}`}>
            {rule.overdue ? 'review due' : `trial · ${rule.trial_until}`}
          </span>
        )}
        <span className="rule-chip mono">{approxTokens(rule.tokens)}</span>
        {rule.over ? (
          <span
            className="rule-chip over"
            title="The body is past the per-rule budget: keep the rule and its trigger here, and move the detail into the skill that uses it."
          >
            {rule.chars} chars · over budget
          </span>
        ) : null}
      </button>
      {isOpen && (
        <div className="rule-expand">
          <p>{rule.body}</p>
          {rule.source ? <div className="rule-src">source: {rule.source}</div> : null}
          <div className="row gap-8" style={{ marginTop: 10 }}>
            {rule.status === 'trial' && (
              <button
                className="btn ghost sm"
                onClick={onGraduate}
                title="Adopt for good — drop the trial marker"
                aria-label={`Graduate R${rule.id}${of}`}
              >
                Graduate
              </button>
            )}
            <button className="btn ghost sm" onClick={onEdit} aria-label={`Edit R${rule.id}${of}`}>
              Edit
            </button>
            <button
              className="btn ghost sm"
              onClick={onDelete}
              aria-label={`Retire R${rule.id}${of}`}
            >
              Retire
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// Each decision's button, by the word the server takes. `d.decisions` says which apply: none for a
// rule the shared file already holds, which the next rebuild clears.
const decisionLabel = (d, decision) =>
  ({
    approve: 'Approve',
    reject: 'Reject',
    host: `Use the ${d.choice?.host} file`,
    shared: 'Use the shared file',
    both: 'Keep both',
  })[decision]

// The two files of a Choose, side by side: the decision is between their texts.
function ChoiceFiles({ choice }) {
  const side = (name, path, text) => (
    <div>
      <div className="rule-src" title={path}>
        {name}
      </div>
      <pre className="mono">{text ?? '(absent)'}</pre>
    </div>
  )
  return (
    <div className="rule-choice">
      {side('Shared file', choice.shared_path, choice.shared_text)}
      {side(`${choice.host} file`, choice.host_path, choice.host_text)}
    </div>
  )
}

// What the fold drafted and nobody decided yet.
function PendingRules({ drafts, deciding, onDecide }) {
  if (!drafts.length) return null
  return (
    <section className="mb-16" aria-labelledby="rules-pending">
      <div className="panel-head">
        <h2 id="rules-pending">Pending</h2>
        <span className="mono dim">{drafts.length}</span>
      </div>
      <p className="sub sub-wide">
        Waiting in <code className="mono">user-rules.draft.md</code>. A pending rule for a host file
        still binds on its host, and only there. One drafted from your memory index is not loaded
        until you approve it. Decide each one here, or ask the agent to run its rule Rite.
      </p>
      <div className="card rules-list">
        {drafts.map((d, i) => (
          <div className="rule-row" key={d.key ?? i}>
            <div className="rule-head static">
              <span className="rule-title">{d.title}</span>
              {d.host ? (
                <span className="rule-chip mono">
                  {d.host === 'memory' ? 'not loaded until approved' : `binds on ${d.host}`}
                </span>
              ) : null}
            </div>
            <div className="rule-expand">
              {d.body ? <p>{d.body}</p> : null}
              {d.choice ? <ChoiceFiles choice={d.choice} /> : null}
              {d.held ? (
                <p className="rule-src">
                  The shared file already holds this rule. The next rebuild clears it.
                </p>
              ) : null}
              {d.decisions?.length ? (
                <div className="row gap-8" style={{ marginTop: 10 }}>
                  {d.decisions.map((decision) => (
                    <button
                      key={decision}
                      className="btn ghost sm"
                      disabled={deciding !== ''}
                      aria-label={`${decisionLabel(d, decision)} · ${d.title}`}
                      onClick={() => onDecide(d, decision)}
                    >
                      {decisionLabel(d, decision)}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

// EVERY ACTIVE INSTALL'S RULES, ONE LIST PER FILE. The page reads one file per install (client-side,
// one request each: an install count is a handful, and a merged server read would only re-implement
// the per-file fingerprint the 409 rests on); hooks/useInstallFiles lists a shared file once. Each
// row carries its install; an edit, graduate or retire writes back to THAT install with THAT
// file's fingerprint, and a new rule goes to the install its form's own picker names.
export default function Rules({ onChanged, dataRev, onAction }) {
  const confirm = useConfirm()
  const { targets, sets, failed, reason, reload } = useInstallFiles(api.rules, dataRev)
  const [open, setOpen] = useState(null)
  // draft: { target: 'new' | rule key, title0: the rule's title when opened, form, to: the new
  // rule's install id }. The editor's own fingerprint is unused: each save names its file's.
  const editor = useFileEditor({ data: null, reload })
  const { draft, busy, notice } = editor
  const [deciding, setDeciding] = useState('') // the drafted item whose decision is in flight
  const [decided, setDecided] = useState(null) // { rebuild, cleared } of the last decision
  // Where focus goes once the act has re-rendered: 'add' (the Add rule button) or a rule id
  // (that rule's row head). A closed form unmounts the element that had focus, which would
  // drop it on <body>; the target exists only after the render, hence the effect. The target
  // is a ref, taken once (one attempt: a target missing now must not steal focus later); the
  // tick only asks for the render, so the effect never sets state.
  const focusTo = useRef(null)
  const [focusTick, setFocusTick] = useState(0)
  const setFocusTo = (to) => {
    focusTo.current = to
    setFocusTick((n) => n + 1)
  }
  const addRef = useRef(null)
  const listRef = useRef(null)
  useEffect(() => {
    const to = focusTo.current
    focusTo.current = null
    if (to === null) return
    // Matched on the value, not in a selector: a key holds the install path (`\`, `:`).
    const heads = [...(listRef.current?.querySelectorAll('[data-rule-head]') || [])]
    const el = to === 'add' ? addRef.current : heads.find((h) => h.dataset.ruleHead === to)
    el?.focus()
  }, [focusTick])

  if (sets && !sets.length && reason) return <ErrorState error={reason} onRetry={reload} />
  if (!sets) return <Loading />

  const many = targets.length > 1
  const idOf = (inst) => inst?.id ?? ''
  const tagOf = (inst) => (inst?.shared ? 'shared' : installTag(inst))
  // A rule's key is its install and its number: two installs each have an R1.
  const rules = sets.flatMap(({ inst, data }) =>
    (data.rules || []).map((r) => ({ ...r, inst, key: `${idOf(inst)}#${r.id}` })),
  )
  // Where a new rule may go: an install whose user-rules.md exists (the build seeds it).
  const writable = sets.filter((s) => s.data.exists).map((s) => s.inst)
  const exists = writable.length > 0

  // A draft's rule is GONE when no rule has both its key and the title it had when opened:
  // after a renumber the id names a different rule, and an update would overwrite that one.
  const target = draft?.target
  const gone =
    target !== undefined &&
    target !== 'new' &&
    !rules.some((r) => r.key === target && r.title === draft.title0)
  const newCard = target === 'new' || gone
  // The install a new (or gone) draft writes to: the form's own pick, else the first writable.
  // A draft that names an install keeps it, or is refused: it never falls to another install.
  const lost = draft?.to !== undefined && !writable.some((i) => idOf(i) === draft.to)
  const writeTo = lost ? null : (writable.find((i) => idOf(i) === draft?.to) ?? writable[0] ?? null)
  // Where a new rule goes, said beside its form: a picker over two writable installs or more;
  // with one, its tag, once the page lists two installs; and a refusal when the draft's is gone.
  const writeToLine = lost ? (
    <p className="sub sub-wide rule-notice" role="alert">
      The install this draft was for has no user-rules.md now, so it is not saved anywhere else.
      Cancel it, or copy the text into a new rule.
    </p>
  ) : writable.length > 1 ? (
    <InstallPicker
      installs={writable}
      value={writeTo}
      onChange={(i) => editor.setDraft({ ...draft, to: i.id })}
      tagOf={tagOf}
    />
  ) : many && writeTo ? (
    <p className="install-pick">
      <span className="dim">Install:</span> <span className="mono">{tagOf(writeTo)}</span>
    </p>
  ) : null

  const mutate = async (body, inst, fromDraft) => {
    const fp = sets.find((s) => idOf(s.inst) === idOf(inst))?.data.fingerprint || ''
    const res = await editor.save(
      () => api.rulesMutate({ ...body, fingerprint: fp }, pairOf(inst)),
      { conflict: fromDraft ? DRAFT_CONFLICT : RETRY_CONFLICT },
    )
    if (res && fromDraft) editor.close()
    onChanged?.()
    return res
  }
  const setForm = (form) => editor.setDraft({ ...draft, form })
  // A refused save keeps the form open, and focus with it.
  const saveThen = async (body, inst, to) => {
    if (await mutate(body, inst, true)) setFocusTo(to)
  }
  const cancelThen = async (to) => {
    if (await editor.discard()) setFocusTo(to)
  }

  const onDelete = async (r) => {
    const ok = await confirm(
      `Retire rule R${r.id} — “${r.title}”${many ? ` from ${tagOf(r.inst)}` : ''}? ` +
        'It moves to user-rules-retired.md, which is never loaded.',
      {
        title: 'Retire this rule?',
        confirmLabel: 'Retire',
        tone: 'danger',
      },
    )
    if (!ok) return
    // With a draft open there is no Add rule button to land on.
    if ((await mutate({ op: 'delete', id: r.id }, r.inst)) && draft === null) setFocusTo('add')
  }
  // Graduate = same rule, trial marker dropped (adopted for good).
  const onGraduate = async (r) => {
    const res = await mutate(
      {
        op: 'update',
        id: r.id,
        title: r.title,
        body: r.body,
        scope: r.scope,
        source: r.source,
        trial_until: '',
      },
      r.inst,
    )
    if (res) setFocusTo(r.key)
  }
  // What a decision asks first. Approve carries the Rite's legality check, which only the user can
  // make here. Each Choose that replaces a file names where the old one goes. Reject and Keep both
  // leave every file as it is, so they ask nothing.
  const askDecision = (d, decision) => {
    const file = d.choice?.file
    if (decision === 'approve') {
      return confirm(
        `Approve “${d.title}”? It moves to the shared file under a new number and binds every host ` +
          'on this machine. A rule may tighten a law, never repeal one: check that it does not.',
        { title: 'Approve this rule?', confirmLabel: 'Approve' },
      )
    }
    if (decision === 'host') {
      return confirm(
        `Make the ${d.choice.host} file the shared ${file}? The current shared file is replaced, ` +
          `and a copy goes to archived-${file}/ beside it.`,
        { title: 'Replace the shared file?', confirmLabel: 'Replace', tone: 'danger' },
      )
    }
    if (decision === 'shared') {
      return confirm(
        `Keep the shared ${file}? The ${d.choice.host} file moves to archived-${file}/ beside it, ` +
          'and that host returns to its seed at the next rebuild.',
        { title: 'Move the host file aside?', confirmLabel: 'Move aside', tone: 'danger' },
      )
    }
    return true
  }
  const onDecide = async (d, decision) => {
    if (!(await askDecision(d, decision))) return
    setDeciding(d.key)
    setDecided(null)
    editor.setNotice('')
    try {
      const res = await api.rulesDecide(
        { key: d.key, decision, fingerprint: d.fingerprint },
        pairOf(d.inst),
      )
      setDecided({ rebuild: res.rebuild, cleared: res.cleared ?? [] })
    } catch (e) {
      const cleared = e.body?.cleared?.length ? ` Cleared: ${e.body.cleared.join(', ')}.` : ''
      editor.setNotice(
        e.status === 409
          ? `${e.body?.detail ?? e.message}${cleared} Reloaded the fresh copy.`
          : e.message,
      )
    } finally {
      setDeciding('')
      reload()
      onChanged?.()
    }
  }
  const rebuildAll = async () => {
    const ok = await confirm(
      'Rebuild every active install? Each is rebuilt in place from source with its own settings; ' +
        'files you edited are kept.',
      { title: 'Rebuild all active installs?', confirmLabel: 'Rebuild all' },
    )
    if (ok) onAction('build-all')
  }

  const warnings = sets.flatMap(({ inst, data }) =>
    (data.warnings || []).map((w) => (many ? `${tagOf(inst)}: ${w}` : w)),
  )

  const drafts = sets.flatMap(({ inst, data }) =>
    (data.drafts || []).map((d) => ({ ...d, inst, fingerprint: data.draft_fingerprint })),
  )
  // No session loads two of these files, so each keeps its own figure: a sum would not be per turn.
  const files = sets.filter((s) => s.data.exists)
  // The scope a file's rules have unless a row says otherwise.
  const usualOf = (inst) => (inst?.scope === 'project' ? 'project' : 'global')
  // The rules outside user-rules.md (notes' `[rule]` lines, marked skill paragraphs), read only.
  // Every install reads the same machine notes, so a row is shown once however many list it.
  const elsewhere = [
    ...new Map(
      sets
        .flatMap(({ data }) => data.elsewhere || [])
        .map((e) => [`${e.where}\u0000${e.id}\u0000${e.body}`, e]),
    ).values(),
  ]

  const renderRule = (r) =>
    !gone && target === r.key ? (
      <div className="rule-row on" key={r.key}>
        <div className="rule-expand" style={{ paddingTop: 14 }}>
          <RuleForm
            value={draft.form}
            onChange={setForm}
            busy={busy}
            onCancel={() => cancelThen(r.key)}
            onSave={(f) =>
              saveThen({ op: 'update', id: r.id, source: r.source, ...f }, r.inst, r.key)
            }
          />
        </div>
      </div>
    ) : (
      <RuleRow
        key={r.key}
        rule={r}
        tag={many ? tagOf(r.inst) : null}
        usual={usualOf(r.inst)}
        isOpen={open === r.key}
        onToggle={() => setOpen(open === r.key ? null : r.key)}
        onEdit={() => {
          setOpen(r.key)
          editor.open({
            target: r.key,
            no: r.id,
            // A draft whose rule is gone is saved as a new rule, to the same install.
            to: idOf(r.inst),
            title0: r.title,
            form: {
              title: r.title,
              body: r.body,
              scope: formScope(r.scope),
              trial_until: r.trial_until,
            },
          })
        }}
        onDelete={() => onDelete(r)}
        onGraduate={() => onGraduate(r)}
      />
    )

  return (
    <>
      <div className="head-row mb-16">
        <div className="head-text">
          <h2 className="h">Rules</h2>
          <p className="sub sub-wide">
            Your standing rules, from <code className="mono">user-rules.md</code>. The agent obeys
            them in every session, so keep the set small. <a href="#/docs/rules">Docs</a>
          </p>
        </div>
        {exists && draft === null && (
          <button
            className="btn"
            ref={addRef}
            onClick={() => editor.open({ target: 'new', title0: '', form: EMPTY_FORM })}
          >
            Add rule
          </button>
        )}
      </div>

      {notice ? (
        <p className="sub sub-wide rule-notice" role="status">
          {notice}
        </p>
      ) : null}
      {failed.length ? (
        <p className="sub sub-wide rule-notice" role="status">
          Could not read user-rules.md of{' '}
          {failed.map((i) => (i ? installTag(i) : 'the default install')).join(', ')}.
        </p>
      ) : null}
      {warnings.map((w) => (
        <p key={w} className="sub sub-wide rule-notice">
          format warning: {w}
        </p>
      ))}

      {decided ? (
        <p className="sub sub-wide" role="status">
          Decided.{' '}
          {decided.rebuild ? 'A rebuild removes the host copy.' : 'The host file stays as it is.'}
          {decided.cleared.length ? ` Cleared: ${decided.cleared.join(', ')}.` : ''}{' '}
          {decided.rebuild && onAction ? (
            <button className="btn ghost sm" onClick={rebuildAll}>
              Rebuild all
            </button>
          ) : null}
        </p>
      ) : null}
      <PendingRules drafts={drafts} deciding={deciding} onDecide={onDecide} />

      {newCard && (
        <div className="card pad-lg mb-16">
          <div className="eyebrow" style={{ marginBottom: 10 }}>
            new rule
          </div>
          {gone ? (
            <p className="sub sub-wide rule-notice" role="status">
              Rule R{draft.no} is no longer in user-rules.md (an agent session removed or renumbered
              it). Your draft is kept — Save adds it as a new rule.
            </p>
          ) : null}
          <RuleForm
            value={draft.form}
            onChange={setForm}
            busy={busy}
            writeTo={writeToLine}
            onCancel={() => cancelThen('add')}
            onSave={(f) =>
              !lost && writable.length && saveThen({ op: 'add', ...f }, writeTo, 'add')
            }
          />
        </div>
      )}

      {!exists ? (
        <EmptyState title="No user-rules.md here yet">
          The build seeds it. Rebuild on the Overview, or run{' '}
          <code className="mono">geneseed update</code>, and it appears, ready for your rules.
        </EmptyState>
      ) : rules.length === 0 && !newCard ? (
        <EmptyState title="No rules yet">
          The file is seeded and loaded every session, and it is empty. Add your first standing rule
          here, ask the agent for one in a session (the rule skill), or promote a recurring fact
          from Memory.
        </EmptyState>
      ) : (
        <div ref={listRef}>
          {files.map(({ inst, data }) => (
            <section className="mb-16" key={idOf(inst)} aria-label={many ? tagOf(inst) : 'Rules'}>
              <div className="rules-file">
                {many ? <b className="mono">{tagOf(inst)}</b> : null}
                {/* The total counts the file's header too, which is why it can exceed the rows'. */}
                <span className="mono dim">
                  {plural(data.rules.length, 'rule')} · {approxTokens(data.stats.tokens)} every turn
                  · scope {usualOf(inst)} unless marked
                </span>
                {data.stats.budget ? (
                  <span
                    className={`mono ${data.stats.loaded_chars > data.stats.budget.fileChars ? 'rule-over' : 'dim'}`}
                  >
                    {' '}
                    · loads {data.stats.loaded_chars.toLocaleString('en-US')} of{' '}
                    {data.stats.budget.fileChars.toLocaleString('en-US')} chars
                    {/* Claude Code imports this file whole, so the figure is the raw file. */}
                    {data.stats.loaded_whole ? ' (whole file: Claude Code imports it)' : ''}
                  </span>
                ) : null}
              </div>
              {data.rules.length ? (
                <div className="card rules-list">
                  {rules.filter((r) => r.inst === inst).map(renderRule)}
                </div>
              ) : null}
            </section>
          ))}
        </div>
      )}

      {elsewhere.length ? (
        <section className="mb-16" aria-label="Rules elsewhere">
          <div className="rules-file">
            <b>Rules elsewhere</b>
            <span className="mono dim">
              {' '}
              · {plural(elsewhere.length, 'rule')} in notes and skills · each loads only with its
              skill or agent · read only
            </span>
          </div>
          <div className="card rules-list">
            {elsewhere.map((e) => (
              <div className="rule-row" key={`${e.where}\u0000${e.id}\u0000${e.body}`}>
                <div className="rule-head" style={{ cursor: 'default' }}>
                  <span className="rule-no">{e.id || e.kind}</span>
                  <span className="rule-title">{e.body}</span>
                  <span className="rule-chip mono">{e.where}</span>
                  <span className="rule-chip mono">{approxTokens(e.tokens)}</span>
                  {e.over ? (
                    <span className="rule-chip over">{e.chars} chars · over budget</span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </>
  )
}
