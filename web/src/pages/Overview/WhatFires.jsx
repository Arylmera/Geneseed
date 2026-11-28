import Loading from '../../components/Loading.jsx'
import { neverFired } from '../../lib/overview.js'
import { ReadFailed } from './ReadFailed.jsx'

const pct = (n, of) => `${of ? Math.min(100, (n / of) * 100) : 0}%`

export function WhatFires({ usage, read, pending }) {
  const head = (
    <div className="panel-head">
      <h2 id="ldg-usage">What fires</h2>
      <span className="mono dim">skills and agents, 30 d</span>
    </div>
  )
  if (!usage) {
    return (
      <section className="panel" aria-labelledby="ldg-usage">
        {head}
        {pending ? <Loading /> : <ReadFailed what="Usage" read={read} retry={false} />}
      </section>
    )
  }
  if (!usage.enabled) {
    return (
      <section className="panel" aria-labelledby="ldg-usage">
        {head}
        <p className="dim">Usage counting is off on this machine.</p>
      </section>
    )
  }
  if (usage.days_counted < 30) {
    return (
      <section className="panel" aria-labelledby="ldg-usage">
        {head}
        <p className="muted">
          {usage.since ? (
            <>
              Counting since <b>{usage.since}</b>, {usage.days_counted} of 30 days
            </>
          ) : (
            'No skill or agent call counted yet'
          )}
        </p>
        <div className="daytrack" aria-hidden="true">
          {Array.from({ length: 30 }, (_, d) => (
            <i key={d} className={d < usage.days_counted ? 'on' : ''} />
          ))}
        </div>
        <p className="dim chart-foot">
          Rankings and the never-fired count appear once 30 days are counted, so a new install is
          not told every skill is unused.
        </p>
      </section>
    )
  }
  const top = usage.rows.slice(0, 7)
  const max = Math.max(1, ...top.map((r) => r.n))
  return (
    <section className="panel" aria-labelledby="ldg-usage">
      {head}
      <ul className="ubars">
        {top.map((r, j) => (
          <li key={`${r.install}:${r.kind}:${r.name}`} className={r.kind}>
            <span className="ub-name" title={`${r.name} ${r.kind}`}>
              {r.name} <span className="dim">{r.kind}</span>
            </span>
            <span className="ub-trk">
              <i style={{ width: pct(r.n, max), '--i': j }} />
            </span>
            <span className="mono">{r.n}</span>
          </li>
        ))}
      </ul>
      {usage.never.length ? (
        <div className="ub-never">
          <span>
            <b>{neverFired(usage).skills}</b> skills never fired
          </span>
          <a className="needs-verb" href="#/skills">
            Triage
          </a>
        </div>
      ) : null}
    </section>
  )
}
