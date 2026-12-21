import React, { useState } from 'react'
import StackBar, { Bar } from '../../components/StackBar.jsx'
import { driftTotal, keptCount, relTime } from '../../lib/format.js'
import { hostInfo } from '../../lib/hosts.js'
import { storeInstallPick } from '../../hooks/useInstalls.js'
import { useCountUp } from '../../lib/motion.js'
import { approxTokens, costTotal, needsRebuild, rebuildTarget } from '../../lib/overview.js'
import { costParts, labelOf, tok } from './ledgerKpi.js'

// The always-on figure travelling up to its value; CountUp rounds to an integer, and this
// figure is a one-decimal thousand.
function TokCount({ chars }) {
  const n = useCountUp(chars)
  return <span className="mono">{approxTokens(n ?? chars)} tok</span>
}

// The carrier against its ceiling, as a small ring: the phone card's root-file mark (CSS shows
// it only at phone width). Decorative: the row's own cells carry the figure in words.
function CarrierRing({ cost, i }) {
  const R = 14
  const circ = 2 * Math.PI * R
  const p = cost.ceiling ? Math.min(1, cost.carrier / cost.ceiling) : 0
  return (
    <svg className="ldg-ring" viewBox="0 0 36 36" aria-hidden="true">
      <circle className="bg" cx="18" cy="18" r={R} />
      <circle
        className={'fg' + (cost.ceiling && cost.carrier > cost.ceiling ? ' over' : '')}
        cx="18"
        cy="18"
        r={R}
        strokeDasharray={circ.toFixed(2)}
        strokeDashoffset={(circ * (1 - p)).toFixed(2)}
        style={{ '--circ': circ.toFixed(2), '--i': i }}
      />
    </svg>
  )
}

export const COLS = 6

function SyncCell({ i }) {
  if (!i.diffable) {
    return (
      <span className="dim" title="Local edits are only checked for global installs">
        not checkable
      </span>
    )
  }
  const drift = driftTotal(i.drift)
  // Unedited files the source has moved past: part of being behind, never a hand edit.
  const stale = i.drift?.stale ?? 0
  // Edits the source has not moved past (spec 2026-11-13): shown, neutral, never alerting.
  const kept = keptCount(i.drift)
  return (
    <>
      {/* A bar only for something to draw: an empty track beside a final word reads as pending. */}
      {stale || drift || kept ? (
        <span className="ldg-syncbar">
          <StackBar
            parts={[
              { key: 'stale', label: 'Behind source', n: stale, tone: 'warn' },
              { key: 'edited', label: 'Local edits', n: drift, tone: 'bad' },
              ...(kept ? [{ key: 'kept', label: 'Kept edits', n: kept, tone: 'muted' }] : []),
            ]}
            label={`Sync with source, ${labelOf(i)}`}
            legend={false}
          />
        </span>
      ) : null}
      {drift ? (
        <span className="mono t-bad">{drift} edited</span>
      ) : kept ? (
        <span
          className="mono dim"
          title="Edited in place; the source is unchanged, so nothing is missed"
        >
          {kept} kept
        </span>
      ) : i.drift?.linked ? (
        // The user's own links: shown, so their absence from the count is explained, but
        // muted and with no Rebuild, because no rebuild clears them.
        <span className="mono dim" title="Yours: links Geneseed leaves alone">
          {i.drift.linked} linked by you
        </span>
      ) : stale ? null : (
        <span className="mono dim">No edits</span>
      )}
      {stale ? (
        <div className="mono dim ldg-sub">
          {stale} file{stale === 1 ? '' : 's'} behind
        </div>
      ) : null}
    </>
  )
}

// What differs from the source, in words, for the details row.
function differs(i) {
  if (!i.diffable) return 'Not checkable: local edits are only checked for global installs.'
  const d = i.drift || {}
  const parts = [
    d.stale ? `${d.stale} behind` : null,
    d.edited - (d.kept ?? 0) ? `${d.edited - (d.kept ?? 0)} edited` : null,
    d.kept ? `${d.kept} kept (source unchanged)` : null,
    d.added ? `${d.added} added` : null,
    d.missing ? `${d.missing} missing` : null,
    d.linked ? `${d.linked} linked (yours)` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : 'Nothing differs.'
}

export function FleetRow({ i, n, onRebuild, onOpen, busy }) {
  const [open, setOpen] = useState(false)
  const label = labelOf(i)
  const where = (
    <td className="ldg-where">
      {/* The console's own sweep, while a rebuild job that names this row runs. */}
      {busy ? (
        <span className="console-progress" role="progressbar" aria-label={`Rebuilding ${label}`} />
      ) : null}
      <div className="ldg-who">
        {needsRebuild(i) ? (
          <svg
            className={`ldg-glyph ${driftTotal(i.drift) ? 'bad' : 'warn'}`}
            viewBox="0 0 10 10"
            role="img"
            aria-label={driftTotal(i.drift) ? 'local edits' : 'needs a rebuild'}
          >
            <path d="M5 1 9 9H1z" fill="currentColor" />
          </svg>
        ) : null}
        {i.state === 'active' && i.cost ? (
          <span className="ldg-phone-ring" aria-hidden="true">
            <CarrierRing cost={i.cost} i={n} />
          </span>
        ) : null}
        <div className="ldg-name">
          <span className="ldg-host">{hostInfo(i.host).label}</span>{' '}
          <span className="dim">{i.scope}</span>
          <div className="mono dim ldg-path" title={i.path}>
            {i.path}
          </div>
        </div>
      </div>
    </td>
  )
  if (i.state !== 'active') {
    return (
      <tr className="ldg-off">
        {where}
        <td className="ldg-build">
          <span className="pill off">disabled</span>
        </td>
        <td className="ldg-sync" />
        <td className="ldg-root" />
        <td className="ldg-total" />
        <td className="ldg-act">
          <button
            type="button"
            className="btn ghost sm"
            aria-label={`Open ${label}`}
            onClick={() => onOpen(i)}
          >
            Open
          </button>
        </td>
      </tr>
    )
  }
  const sync = {
    synced: <span className="pill good">in sync</span>,
    behind: <span className="pill warn">behind source</span>,
    unknown: <span className="pill off">not checked</span>,
  }[i.verdict]
  const total = costTotal(i.cost)
  // A zero or absent ceiling has no percentage; dividing by it printed "Infinity%" or "NaN%".
  const ceilPct = i.cost?.ceiling ? Math.round((i.cost.carrier / i.cost.ceiling) * 100) : null
  // The skill list against its own ceiling, which only a Claude Code install carries. The ceiling
  // was measured on what Geneseed ships, so skills it did not install are named, never judged;
  // null means the install cannot tell them apart, and the whole list is drawn as before.
  const otherSkills = i.cost?.otherSkills ?? null
  const ownSkills = i.cost ? i.cost.skills - (otherSkills ?? 0) : 0
  const skillLabel = otherSkills === null ? 'Skill list' : 'Geneseed skills'
  const skillPct = i.cost?.skillCeiling ? Math.round((ownSkills / i.cost.skillCeiling) * 100) : null
  return (
    <>
      <tr className={open ? 'ldg-open' : ''}>
        {where}
        <td className="ldg-build">
          {sync}
          <div className="mono dim ldg-sub">
            {i.built_epoch ? `built ${relTime(i.built_epoch)} ago` : 'never built'}
          </div>
        </td>
        <td className="ldg-sync">
          <SyncCell i={i} />
        </td>
        <td className="ldg-root">
          {!i.cost ? (
            <span className="dim">not measured</span>
          ) : ceilPct === null ? (
            <span className="dim">no ceiling</span>
          ) : (
            <>
              <span className="ldg-rootbar">
                <Bar
                  value={tok(i.cost.carrier)}
                  max={tok(i.cost.ceiling)}
                  label={`Root file, ${label}`}
                  tone={ceilPct > 100 ? 'bad' : 'accent'}
                />
              </span>
              <span className="mono dim ldg-sub">
                {`${approxTokens(i.cost.carrier)} / ${approxTokens(i.cost.ceiling)} · ${ceilPct}%`}
              </span>
            </>
          )}
        </td>
        <td className="ldg-total">{i.cost ? <TokCount chars={total} /> : null}</td>
        <td className="ldg-act">
          {/* Rebuilds this row's install alone (the `rebuild` action), after a confirm. */}
          {needsRebuild(i) ? (
            <button
              type="button"
              className="btn ghost sm"
              aria-label={`Rebuild ${label}`}
              title={`Rebuilds ${label} only`}
              onClick={() => onRebuild([rebuildTarget(i)])}
            >
              Rebuild
            </button>
          ) : (
            <button
              type="button"
              className="btn ghost sm"
              aria-label={`Open ${label}`}
              onClick={() => onOpen(i)}
            >
              Open
            </button>
          )}
          <button
            type="button"
            className="btn ghost sm ldg-toggle"
            aria-label={`Details for ${label}`}
            aria-expanded={open}
            aria-controls={open ? `ldg-detail-${i.id}` : undefined}
            onClick={() => setOpen((o) => !o)}
          >
            <svg
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
            </svg>
          </button>
        </td>
      </tr>
      {/* Rendered only while open (never hidden by CSS), so a collapsed row carries no text. */}
      {open ? (
        <tr className="ldg-detail" id={`ldg-detail-${i.id}`}>
          <td colSpan={COLS}>
            <div className="ldg-detail-grid">
              <div className="ldg-detail-col">
                {i.cost ? (
                  <>
                    <span className="ldg-lbl">{`What rides every turn · ${approxTokens(total)} tokens`}</span>
                    <StackBar parts={costParts(i.cost)} label={label} />
                    {/* Drawn as the row's root-file bar is: the part, its ceiling, the share. */}
                    {skillPct === null ? null : (
                      <>
                        <span className="ldg-rootbar">
                          <Bar
                            value={tok(ownSkills)}
                            max={tok(i.cost.skillCeiling)}
                            label={`${skillLabel}, ${label}`}
                            tone={skillPct > 100 ? 'bad' : 'skill'}
                          />
                        </span>
                        <span className="mono dim ldg-sub">
                          {`${skillLabel} · ${approxTokens(ownSkills)} / ${approxTokens(i.cost.skillCeiling)} ceiling · ${skillPct}%`}
                        </span>
                        {otherSkills ? (
                          <span className="mono dim ldg-sub">
                            {`Other skills · ${approxTokens(otherSkills)}, not installed by Geneseed`}
                          </span>
                        ) : null}
                      </>
                    )}
                  </>
                ) : (
                  <span className="dim">Always-on cost not measured.</span>
                )}
                <span className="dim">
                  {[
                    `Voice ${i.theme}`,
                    `${i.footprint} footprint`,
                    i.posture && `${i.posture} posture`,
                    i.mode && `${i.mode} mode`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className="ldg-detail-col">
                <span className="ldg-lbl">Differs from source</span>
                <span className="muted">{differs(i)}</span>
                {i.diffable ? (
                  <span>
                    <a
                      className="btn ghost sm"
                      href="#/installs/edits"
                      aria-label={`View diff for ${label}`}
                      onClick={() => storeInstallPick('edits', i.id)}
                    >
                      View diff
                    </a>
                  </span>
                ) : null}
              </div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  )
}
