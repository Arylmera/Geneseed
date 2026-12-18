import React from 'react'
import { hostInfo, installName } from '../../lib/hosts.js'
import { PickSelects, Sel, Switch } from './controls.jsx'
import ExclusionsCard from './ExclusionsCard.jsx'
import { storeInstallPick } from '../../hooks/useInstalls.js'
import { useViewLevel } from '../../hooks/useViewLevel.jsx'

// The trade of letting a project read the machine tier. The wording is js/inspect/cost.mjs's
// SHARED_TIER_BENEFIT and sharedTierCost() (tests/unit/shared_tier_option.test.mjs holds them equal).
const TIER_BENEFIT =
  'This project sees your machine-wide rules, profile and memory map, so what you taught one tool or repo applies here too.'
const TIER_COST =
  "About 1 500 tokens at every session start, growing with your rules. The hook budget is fixed at 9 000 characters (20 000 on OpenClaude), and the tier loads before this project's docs, so a large tier can push them down to a lazy listing."

// `--context-window`: the model window the install is built for (CONTEXT_WINDOWS in
// js/build/source.mjs). Every host with a relay gate reads it for the task worker's relay ceiling
// (RELAY_CEILINGS, js/hosts/hooks-relay.mjs); Claude Code also gets the skill-listing keys.
const CONTEXT_WINDOW_OPTIONS = ['200k', '250k', '1m']
const CONTEXT_WINDOW_HOSTS = ['claude', 'opencode', 'openclaude']
const RELAY_NOTE = {
  '200k': 'A Foreman worker hands off past 120k tokens of context.',
  '250k': 'A Foreman worker hands off past 150k tokens of context.',
  '1m': 'A Foreman worker hands off past 300k tokens of context.',
}
const LISTING_NOTE = {
  '200k':
    'Each skill description is cut to 80 characters and the listing budget is 1.3% of the window, so every skill keeps its description.',
  '250k':
    'Each skill description is cut to 80 characters, within the same listing budget as on 200k.',
  '1m': 'Each skill description is cut to 120 characters, at the default budget of 1% of the window.',
}
const contextWindowNote = (host, w) =>
  `For a ${w === '1m' ? '1M' : w}-token model. ${RELAY_NOTE[w]}${host === 'claude' ? ` ${LISTING_NOTE[w]}` : ''}`

// The hosts whose agents take a model; each one's routing and pins are set on the Models page, so
// this panel only says what they are and links there (the `--tiers` value rides every rebuild from
// the install's recorded one).
const MODEL_HOSTS = ['claude', 'opencode', 'openclaude']

// The MCP servers an active install's config already holds, read-only. Which servers to wire
// depends on the user and on the host, so this shows what is there and where the file lives;
// adding or switching one is an edit to that file, by hand. A file not written yet has
// nothing to edit, so it is named, with no folder to open.
function McpList({ targets, onReveal }) {
  const servers = targets.flatMap((t) => t.servers)
  return (
    <div className="ip-block">
      <span className="ip-label">
        MCP servers <span className="mono dim">{servers.length}</span>
      </span>
      {targets.map((t) => (
        <div className="mcp-target" key={t.path}>
          <div className="mt-head">
            <code title={t.path}>{t.label}</code>
            {t.exists ? (
              <button
                type="button"
                className="btn ghost sm"
                onClick={() => onReveal(t)}
                aria-label={`Open the folder holding ${t.label}`}
                title={`Open the folder holding ${t.path} to edit it`}
              >
                Open folder
              </button>
            ) : null}
          </div>
          {!t.exists ? (
            <p className="sub">
              No MCP file yet (it would be <code>{t.path}</code>).
            </p>
          ) : t.servers.length ? (
            t.servers.map((s) => (
              <div className="mcp-row" key={s.name}>
                <span className="mono">{s.name}</span>
                <span className={`tag ${s.state === 'enabled' ? 'ok' : 'warn'}`}>
                  {s.state === 'enabled' ? 'Enabled' : 'Disabled'}
                </span>
              </div>
            ))
          ) : (
            <p className="sub">None configured in this file.</p>
          )}
        </div>
      ))}
    </div>
  )
}

// What a rebuild leaves alone here and a forced one would not: files that are the user's at a
// path Geneseed ships (`kept`), and retired skills an older build left behind (`stale`). The
// server reads both off the emit's own record (`leftoversOf`, js/hosts/installs.mjs). Shown
// only when there is one, with the files named, because "Force rebuild…" overwrites them.
const SHOWN = 6
function Leftovers({ leftovers }) {
  const kept = leftovers?.kept || []
  const stale = leftovers?.stale || []
  const all = [...kept, ...stale]
  if (!all.length) return null
  return (
    <div className="ip-block ip-leftovers" role="group" aria-label="Files a rebuild keeps">
      <span className="ip-label">
        Not Geneseed’s copy <span className="mono dim">{all.length}</span>
      </span>
      {kept.length ? (
        <p className="sub">
          {kept.length === 1 ? 'This file is yours' : 'These files are yours'} where Geneseed ships
          its own: you edited a shipped file, or had one under the same name. A rebuild keeps{' '}
          {kept.length === 1 ? 'it' : 'them'}.
        </p>
      ) : null}
      {stale.length ? (
        <p className="sub">
          {stale.length === 1 ? 'One retired skill was' : `${stale.length} retired skills were`}{' '}
          left by an older version. A rebuild leaves {stale.length === 1 ? 'it' : 'them'} in place.
        </p>
      ) : null}
      <ul className="ip-files">
        {all.slice(0, SHOWN).map((rel) => (
          <li key={rel}>
            <code title={rel}>{rel}</code>
          </li>
        ))}
        {all.length > SHOWN ? <li className="dim">and {all.length - SHOWN} more</li> : null}
      </ul>
      <p className="sub">
        <strong>Force rebuild…</strong> below replaces them with Geneseed’s copies. Skills and
        agents under your own names, memory, notebook, rules and profile are never touched. To keep
        a file of yours for good, exclude that skill instead.
      </p>
    </div>
  )
}

// OpenCode only: `permission.bash` gates in opencode.json whose rule this install has off (a
// doctrine, or the deletion gate), still as Geneseed writes them, and written before Geneseed
// recorded its own gates (5.2.0) — so a rebuild keeps them and warns. The server lists them
// (`strandedGatesOf`, js/hosts/installs.mjs); the button runs the one rebuild that removes them
// (`--prune-gates`). A commented file is never rewritten, so there the keys are for a hand edit.
function StrandedGates({ stranded, canAct, busy, onPrune }) {
  const keys = stranded?.keys || []
  if (!keys.length) return null
  return (
    <div className="ip-block ip-leftovers" role="group" aria-label="Stranded permission gates">
      <span className="ip-label">
        Stranded gates <span className="mono dim">{keys.length}</span>
      </span>
      <p className="sub">
        These <code>permission.bash</code> entries in <code>opencode.json</code> still ask, but the
        rule behind them is off in this install. Geneseed has no record that it wrote them, so a
        rebuild leaves them.
      </p>
      <ul className="ip-files">
        {keys.slice(0, SHOWN).map((k) => (
          <li key={k}>
            <code title={k}>{k}</code>
          </li>
        ))}
        {keys.length > SHOWN ? <li className="dim">and {keys.length - SHOWN} more</li> : null}
      </ul>
      {stranded.commented ? (
        <p className="sub">
          This file has comments, so Geneseed does not rewrite it: delete these entries by hand.
        </p>
      ) : canAct ? (
        <button type="button" className="btn ghost" disabled={busy} onClick={onPrune}>
          Remove stranded gates…
        </button>
      ) : null}
      <p className="sub">An entry you changed yourself is kept.</p>
    </div>
  )
}

const BADGE = {
  active: ['Active', 'ok'],
  disabled: ['Disabled', 'warn'],
  absent: ['Not installed', ''],
}

// The side panel for the install picked in the table: its build choices, its MCP wiring,
// and, set apart at the bottom, the one destructive act. Stateless: the Hosts tab owns the
// picks, the memory disposition and what is in flight, so switching rows never strands a
// half-made choice on the wrong install. The disposition sits beside Uninstall… because it
// is part of what that act does; the danger confirm then names what it deletes.
export default function InstallPanel({
  inst,
  targets,
  choice,
  unchanged,
  options,
  onPick,
  canAct,
  busy,
  memory,
  onMemory,
  onApply,
  onToggleInstall,
  onRemove,
  onRevealMcp,
  onForce,
  onPrune,
  profileMatches,
  onSaveProfile,
}) {
  const { canSee } = useViewLevel()
  const who = `${hostInfo(inst.host).label} · ${inst.scope}`
  const [label, tone] = BADGE[inst.state] || BADGE.absent
  const active = inst.state === 'active'
  const absent = inst.state === 'absent'
  return (
    <aside className="install-panel" aria-label={`${who} install`}>
      <span className="ip-eyebrow">Selected install</span>
      <div className="ip-head">
        <h2>{installName(inst)}</h2>
        <span className={`tag ${tone}`}>{label}</span>
      </div>
      <span className="ip-kind">
        {inst.scope === 'global'
          ? 'Global install'
          : `Per-project install · ${hostInfo(inst.host).label}`}
      </span>
      <code className="ip-path">{inst.path}</code>
      {/* The install profiles this install follows: equal on every build setting (Profiles tab). */}
      {active && profileMatches?.length ? (
        <div className="row gap-8 wrap" aria-label="Profile">
          <span className="ip-label">Profile</span>
          {profileMatches.map((n) => (
            <span className="tag acc" key={n}>
              matches {n}
            </span>
          ))}
        </div>
      ) : null}

      {absent ? (
        <p className="sub">
          Install Geneseed here as <strong>{hostInfo(inst.host).label}</strong>. Files are added
          non-destructively; deactivate or uninstall later.
        </p>
      ) : null}
      {(active || absent) && canAct ? (
        <div className="ip-picks">
          <PickSelects value={choice} options={options} onChange={onPick} who={who} />
          <p className="sub">
            {choice.footprint === 'lean'
              ? 'Lean footprint: terse rule lines and a pointer to the full file, about 40% smaller.'
              : 'Full footprint: every rule’s complete text inline, the largest context.'}{' '}
            Every rule stays in force. <a href="#/docs/footprint">Learn more →</a>
          </p>
        </div>
      ) : null}
      {(active || absent) &&
      canAct &&
      CONTEXT_WINDOW_HOSTS.includes(inst.host) &&
      canSee('field:install/context-window') ? (
        <div className="ip-block">
          <label className="dp-field">
            <span>Context window</span>
            <Sel
              label={`context window for ${who}`}
              value={choice.contextWindow || '200k'}
              options={CONTEXT_WINDOW_OPTIONS}
              onChange={(v) => onPick('contextWindow', v)}
            />
          </label>
          <p className="sub">{contextWindowNote(inst.host, choice.contextWindow || '200k')}</p>
        </div>
      ) : null}
      {active && MODEL_HOSTS.includes(inst.host) ? (
        <div className="ip-block">
          <p className="sub" data-testid="models-line">
            Models: routing {inst.tiers || 'off'} · {inst.pins || 0} pin{inst.pins === 1 ? '' : 's'}
            {' — '}
            <a href="#/models" onClick={() => storeInstallPick('models', inst.id)}>
              Open Models →
            </a>
          </p>
        </div>
      ) : null}
      {(active || absent) && canAct && inst.scope !== 'global' ? (
        <div className="ip-block">
          <label className="ip-switch">
            <Switch
              on={!!choice.sharedTier}
              label={`shared tier for ${who}`}
              onToggle={() => onPick('sharedTier', !choice.sharedTier)}
            />
            <span>Read the machine-wide shared tier</span>
          </label>
          <p className="sub">
            <strong>Benefit:</strong> {TIER_BENEFIT}
          </p>
          <p className="sub">
            <strong>Cost:</strong> {TIER_COST}
          </p>
        </div>
      ) : null}

      {active ? <Leftovers leftovers={inst.leftovers} /> : null}
      {active ? (
        <StrandedGates
          stranded={inst.strandedGates}
          canAct={canAct}
          busy={busy}
          onPrune={onPrune}
        />
      ) : null}
      {active && targets.length ? <McpList targets={targets} onReveal={onRevealMcp} /> : null}
      {active && inst.scope === 'global' ? <ExclusionsCard /> : null}

      {!absent ? (
        <label className="ip-switch">
          <Switch
            on={active}
            disabled={busy}
            label={`activate ${who}`}
            onToggle={onToggleInstall}
          />
          <span>{active ? 'Active: loads in every session' : 'Disabled: files moved aside'}</span>
        </label>
      ) : null}

      <div className="ip-spacer" />
      {canAct ? (
        <div className="ip-actions">
          {absent ? (
            <button type="button" className="btn" onClick={onApply}>
              Install
            </button>
          ) : active ? (
            <>
              <button type="button" className="btn" disabled={unchanged} onClick={onApply}>
                Apply and rebuild
              </button>
              {onSaveProfile ? (
                <button type="button" className="btn ghost" onClick={onSaveProfile}>
                  Save as profile…
                </button>
              ) : null}
              <button
                type="button"
                className="btn ghost danger-line"
                disabled={busy}
                onClick={onForce}
              >
                Force rebuild…
              </button>
            </>
          ) : null}
          {!absent ? (
            <>
              <label className="field">
                <span>On uninstall, memory and notebook</span>
                <select className="sel" value={memory} onChange={(e) => onMemory(e.target.value)}>
                  <option value="keep">keep in place</option>
                  <option value="archive">archive aside</option>
                  <option value="delete">delete too</option>
                </select>
              </label>
              <button
                type="button"
                className="btn ghost danger-line"
                aria-label={`remove ${who} from ${inst.path}`}
                disabled={busy}
                onClick={onRemove}
              >
                Uninstall…
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </aside>
  )
}
