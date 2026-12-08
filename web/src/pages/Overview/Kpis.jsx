import Loading from '../../components/Loading.jsx'
import Ring from '../../components/Ring.jsx'
import StackBar from '../../components/StackBar.jsx'
import { Spark } from '../../lib/activity.jsx'
import { CountUp } from '../../lib/motion.js'
import { approxTokens, costTotal, sessionStartFigure } from '../../lib/overview.js'
import {
  alwaysOnRange,
  costParts,
  gateSummary,
  labelOf,
  rootFileFigure,
  tok,
  usageTotal,
} from './ledgerKpi.js'
import { ReadFailed } from './ReadFailed.jsx'

// ---- the KPI row ----

function Kpi({ id, title, aside, className = '', children }) {
  return (
    <section className={`panel ldg-kpi ${className}`} aria-labelledby={id}>
      <div className="ldg-kpi-head">
        <h3 id={id}>{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  )
}

const NO_FLEET = <p className="dim">The installs could not be read.</p>

export function RootKpi({ installs, pending, failed }) {
  const w = rootFileFigure(installs)
  return (
    <Kpi id="ldg-k-root" title="Root file vs ceiling" className="ldg-kpi-root">
      {pending ? (
        <Loading />
      ) : failed ? (
        NO_FLEET
      ) : w ? (
        <div className="ldg-kpi-ring">
          <span className="ldg-ringbox">
            {/* Past its ceiling the ring is full and reads bad, as the row's bar does. */}
            <Ring
              value={tok(w.carrier)}
              max={tok(w.ceiling)}
              segments={
                w.pct > 100
                  ? [{ key: 'v', label: 'root file', n: tok(w.carrier), tone: 'bad' }]
                  : undefined
              }
              size={104}
              stroke={10}
              label={`Worst root file: ${w.label}, ${w.pct} percent of its ceiling`}
            />
            <span className="mono ldg-ring-pct" aria-hidden="true">
              {w.pct}%
            </span>
          </span>
          <span className="ldg-kpi-stack">
            <span className="mono ldg-kpi-fig">{`${approxTokens(w.carrier)} tokens`}</span>
            <span className="dim">{`of ${approxTokens(w.ceiling)} ceiling`}</span>
            <span className="dim" title={w.label}>
              Highest install
            </span>
          </span>
        </div>
      ) : (
        <p className="dim">No root file to measure.</p>
      )}
    </Kpi>
  )
}

// What the costliest install loads into every turn before you type: its total, then the parts
// (root file, skill list, agent list, session files) with their tokens in the legend. The
// fleet's range stays as one quiet line, so the card answers one question first.
export function CostKpi({ installs, pending, failed }) {
  const r = alwaysOnRange(installs)
  const start = sessionStartFigure(installs)
  const span =
    r &&
    (approxTokens(r.min) === approxTokens(r.max)
      ? approxTokens(r.max)
      : `${approxTokens(r.min)} – ${approxTokens(r.max)}`)
  return (
    <Kpi id="ldg-k-cost" title="Loaded every turn" className="ldg-kpi-cost">
      {pending ? (
        <Loading />
      ) : failed ? (
        NO_FLEET
      ) : r ? (
        <>
          <span className="ldg-kpi-stack">
            <span className="mono ldg-kpi-fig">{`${approxTokens(costTotal(r.top.cost))} tokens`}</span>
            <span className="dim" title={labelOf(r.top)}>
              Highest install
            </span>
          </span>
          <StackBar parts={costParts(r.top.cost)} label={`Loaded every turn, ${labelOf(r.top)}`} />
          <span className="dim ldg-kpi-cap">{`All installs: ${span} tokens`}</span>
          {start ? (
            <span className={`ldg-kpi-cap ${start.near ? 't-warn' : 'dim'}`}>
              {`Session start · ${start.size} · without project context`}
            </span>
          ) : null}
        </>
      ) : (
        <p className="dim">No install has a root file to measure.</p>
      )}
    </Kpi>
  )
}

export function CallsKpi({ usage, read, pending }) {
  // `per_day` always spans the last 30 days, so the figure is named "since" only while fewer
  // than 30 are counted; past that, an older `since` would pass a 30-day sum off as all-time.
  const since = !usage?.enabled
    ? null
    : usage.days_counted < 30 && usage.since
      ? `since ${usage.since}`
      : '30 days'
  return (
    <Kpi
      id="ldg-k-calls"
      title="Skill and agent calls"
      className="ldg-kpi-calls"
      aside={since ? <span className="mono dim ldg-kpi-aside">{since}</span> : null}
    >
      {pending ? (
        <Loading />
      ) : !usage ? (
        <ReadFailed what="Usage" read={read} />
      ) : !usage.enabled ? (
        <p className="dim">Usage counting is off on this machine.</p>
      ) : (
        <>
          <span className="mono ldg-kpi-fig">
            <CountUp value={usageTotal(usage)} />
          </span>
          {usage.per_day?.length > 1 ? <Spark vals={usage.per_day} i={0} fill /> : null}
        </>
      )}
    </Kpi>
  )
}

export function GatesKpi({ gates, laws, read, pending }) {
  const g = gateSummary(gates, laws)
  return (
    <Kpi
      id="ldg-k-gates"
      title="Gate events · 30 days"
      className="ldg-kpi-gates"
      aside={
        <a className="ldg-kpi-aside" href="#/laws" aria-label="Open the Constitution">
          Constitution →
        </a>
      }
    >
      {pending ? (
        <Loading />
      ) : !gates ? (
        <ReadFailed what="Gate activity" read={read} />
      ) : !g.total ? (
        <p className="dim">No gate event in 30 days.</p>
      ) : (
        <>
          <span className="ldg-kpi-line">
            <span className="mono ldg-kpi-fig">{g.total}</span>{' '}
            <span className="dim">{g.split ? `· ${g.split}` : `· ${g.top.name} ${g.top.n}`}</span>
          </span>
          {g.perDay.length > 1 ? <Spark vals={g.perDay} i={1} fill /> : null}
        </>
      )}
    </Kpi>
  )
}
