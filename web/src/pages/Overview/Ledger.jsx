import React, { useEffect, useRef, useState } from 'react'
import { api } from '../../api/index.js'
import { useAsync } from '../../hooks/useAsync.js'
import { useConfirm } from '../../hooks/useConfirm.jsx'
import { storeInstallPick, useInstalls } from '../../hooks/useInstalls.js'
import { useRules } from '../../hooks/useRules.js'
import Loading from '../../components/Loading.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import { ledgerNeeds, needsRebuild, rebuildTarget } from '../../lib/overview.js'
import { COLS, FleetRow } from './FleetRow.jsx'
import { Health } from './Health.jsx'
import { CallsKpi, CostKpi, GatesKpi, RootKpi } from './Kpis.jsx'
import { labelOf } from './ledgerKpi.js'
import { Needs } from './Needs.jsx'
import { VersionChip } from './VersionChip.jsx'
import { WhatFires } from './WhatFires.jsx'

// The Ledger: the Overview as a control panel over every INSTALLED harness on the machine.
// The health card (verdict and actions), four KPIs, the fleet, then what needs you and what
// fires; each fleet row opens a details row with its cost breakdown. Hosts with nothing
// installed are not listed; installing lives on the Installs page with its other settings.
// Each part tells three states apart: a read still out shows `Loading`, a failed one says so in
// words, and an empty one says what it found. The fleet is the page's spine, so its failure is
// said out loud, with a Retry.

// Only the update chip reads softly: it keeps its last answer through a failed poll.
const soft = (p) => p.catch(() => null)
// A first read still out. `data` beats `loading`: a reload keeps the last answer on screen.
const pendingOf = (q) => q.loading && !q.data
// A read that ended with nothing: rejected, or a soft read's null.
const failedOf = (q) => !q.loading && !q.data
// Keyed reads are shared, so a failure must reject: a soft null would be cached for every reader.
const shared = (fn) => Promise.resolve().then(fn)

// The page re-asks /api/update this often while it stays open, and again when its tab comes
// back into view. The daemon answers from its own once-a-day check, so this costs no upstream
// request; it only bounds how long an open page goes without learning what the daemon learnt.
export const UPDATE_POLL_MS = 60 * 60 * 1000
// A check the daemon is still running (`checking`, its first answer after a start) is asked again
// this soon, once per answer, so the chip does not wait the hour to learn it.
export const UPDATE_RETRY_MS = 5000

// The Overview's one header, under every view: the title, how many installs (`count`, null until
// read), the version chip, and the View control. Owns the update read, so a lens gets the chip too.
// `canFill` false keeps Update a ghost button: the page already has its one filled action.
export function OverviewHead({ count, canFill, onAction, view, dataRev }) {
  // A failed re-poll (the daemon restarting under it) keeps the last answer rather than hiding
  // the chip and the button until the next good one. It is no longer "checking" then: the page
  // could not learn more, so it stops the early re-ask and says "unavailable" until the next poll.
  const lastUpdate = useRef(null)
  const { data: update, reload: reloadUpdate } = useAsync(
    () =>
      soft(api.update()).then((u) => {
        if (u) lastUpdate.current = u
        else if (lastUpdate.current?.checking)
          lastUpdate.current = { ...lastUpdate.current, checking: false }
        return lastUpdate.current
      }),
    [dataRev],
  )
  useEffect(() => {
    const timer = setInterval(reloadUpdate, UPDATE_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') reloadUpdate()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [reloadUpdate])
  const checking = !!update?.checking
  useEffect(() => {
    if (!checking) return undefined
    const timer = setTimeout(reloadUpdate, UPDATE_RETRY_MS)
    return () => clearTimeout(timer)
  }, [checking, update, reloadUpdate])
  return (
    <PageHeader
      title="Overview"
      sub={count === null ? null : `${count} install${count === 1 ? '' : 's'} on this machine`}
      actions={
        <>
          <VersionChip update={update} onAction={onAction} canFill={canFill} />
          {view}
        </>
      }
    />
  )
}

// `view` is the Overview's View control, handed down so both arms carry the same one.
export default function Ledger({ overview, setup, runs, onAction, dataRev, banner, view }) {
  const confirm = useConfirm()
  // job id → the row ids its rebuild names; a row shows the sweep while that run is running.
  const [rebuilding, setRebuilding] = useState({})
  // Not soft: a failed fleet read must be told apart from an empty one. useAsync keeps the
  // last good answer on a failed reload, so a blip shows the old table under an error line.
  const fleetRead = useAsync(() => api.fleet(), [dataRev])
  const { data: fleet, error: fleetError, reload: reloadFleet } = fleetRead
  // Not soft either: a rejection keeps its reason, which the failed card says beside a Retry.
  const usageRead = useAsync(() => api.usage(), [dataRev])
  const gatesRead = useAsync(() => api.gates(), [dataRev])
  const { data: usage } = usageRead
  const { data: gates } = gatesRead
  const rulesRead = useRules(dataRev)
  const activityRead = useAsync(() => api.activity(), [dataRev])
  const profileRead = useAsync(() => api.profile(), [dataRev])
  const skillsRead = useAsync(
    () => shared(() => api.catalog('skills')),
    [dataRev],
    'catalog:skills',
  )
  const lawsRead = useAsync(() => shared(() => api.catalog('laws')), [dataRev], 'catalog:laws')
  const { data: rules } = rulesRead
  const { data: activity } = activityRead
  const { data: profile } = profileRead
  const { data: skills } = skillsRead
  const { data: laws } = lawsRead
  const fleetPending = pendingOf(fleetRead)
  // "Nothing needs you" is a verdict over all of these, so it waits for all of them.
  const needsReads = [
    fleetRead,
    usageRead,
    rulesRead,
    activityRead,
    profileRead,
    skillsRead,
    lawsRead,
  ]
  const needsPending = needsReads.some(pendingOf)
  const fleetFailed = failedOf(fleetRead)

  const installs = fleet?.installs || []
  // Open hands this row to the Hosts panel, then goes there: there is no viewed install to move.
  const onOpen = (i) => {
    storeInstallPick('hosts', i.id)
    window.location.hash = '#/installs/hosts'
  }
  // The install the unnamed reads (profile, rules) answer for, named once two are active.
  const active = useInstalls(dataRev)
  const defaultLabel = active?.length > 1 ? labelOf(active[0]) : null
  const needs = ledgerNeeds({
    defaultLabel,
    fleet,
    usage,
    overview,
    setup,
    rules,
    activity,
    profile,
    skills,
    laws,
  })
  const behind = installs.filter(needsRebuild).map(rebuildTarget)
  const rebuild = async (targets) => {
    const names = targets.map((t) => t.label)
    const ok = await confirm(
      `Rebuild ${names.join(', ')}? Each is re-rendered from source with its own settings.`,
      {
        title:
          targets.length === 1 ? `Rebuild ${names[0]}?` : `Rebuild ${targets.length} installs?`,
        confirmLabel: 'Rebuild',
      },
    )
    if (!ok) return
    const jid = await onAction('rebuild', {
      installs: targets.map(({ host, path }) => ({ host, path })),
    })
    if (jid) setRebuilding((r) => ({ ...r, [jid]: targets.map((t) => t.id) }))
  }
  const running = new Set(
    Object.entries(rebuilding)
      .filter(([jid]) => runs?.find((r) => r.id === jid)?.status === 'running')
      .flatMap(([, ids]) => ids),
  )

  return (
    <>
      <OverviewHead
        count={fleet ? installs.length : null}
        canFill={!behind.length}
        onAction={onAction}
        view={view}
        dataRev={dataRev}
      />
      {banner}
      <div className="ov-stack ldg">
        <Health
          fleet={fleet}
          error={fleetError}
          behind={behind}
          onAction={onAction}
          onRebuild={rebuild}
        />
        <div className="ldg-kpis" role="group" aria-labelledby="ldg-kpis-h">
          <h2 id="ldg-kpis-h" className="sr-only">
            Key figures
          </h2>
          <RootKpi installs={installs} pending={fleetPending} failed={fleetFailed} />
          <CostKpi installs={installs} pending={fleetPending} failed={fleetFailed} />
          <CallsKpi usage={usage} read={usageRead} pending={pendingOf(usageRead)} />
          <GatesKpi gates={gates} laws={laws} read={gatesRead} pending={pendingOf(gatesRead)} />
        </div>
        <section className="panel" aria-labelledby="ldg-fleet">
          <div className="panel-head panel-head-rule">
            <h2 id="ldg-fleet">Installs</h2>
            {fleet?.source_fp ? <span className="mono dim">source {fleet.source_fp}</span> : null}
          </div>
          {fleetError && fleet ? (
            <p className="dim" role="status">
              Could not refresh the installs — showing the last read.{' '}
              <button type="button" className="btn ghost sm" onClick={reloadFleet}>
                Retry
              </button>
            </p>
          ) : null}
          <div className="ldg-scroll">
            <table className="ldg-fleet">
              <caption className="sr-only">Installs</caption>
              <thead>
                <tr>
                  <th scope="col">Install</th>
                  <th scope="col" className="ldg-build">
                    Build
                  </th>
                  <th scope="col" className="ldg-sync">
                    Sync with source
                  </th>
                  <th scope="col" className="ldg-root">
                    Root file · ceiling
                  </th>
                  <th scope="col" className="ldg-total">
                    Always-on
                  </th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {fleetError && !fleet ? (
                  <tr>
                    <td colSpan={COLS}>
                      <span className="dim" role="status">
                        Could not read the installs
                      </span>{' '}
                      <button type="button" className="btn ghost sm" onClick={reloadFleet}>
                        Retry
                      </button>
                    </td>
                  </tr>
                ) : null}
                {fleetPending ? (
                  <tr>
                    <td colSpan={COLS}>
                      <Loading />
                    </td>
                  </tr>
                ) : null}
                {installs.map((i, n) => (
                  <FleetRow
                    key={i.id}
                    i={i}
                    n={n}
                    onRebuild={rebuild}
                    onOpen={onOpen}
                    busy={running.has(i.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <div className="ldg-bottom">
          <Needs
            rows={needs}
            pending={needsPending}
            partial={needsReads.some(failedOf)}
            onRetry={() => needsReads.filter(failedOf).forEach((q) => q.reload())}
            onAction={onAction}
            onRebuild={rebuild}
          />
          <WhatFires usage={usage} read={usageRead} pending={pendingOf(usageRead)} />
        </div>
      </div>
    </>
  )
}
