import Loading from '../../components/Loading.jsx'
import { holdFocus } from './ReadFailed.jsx'

export function Needs({ rows, pending, partial, onRetry, onAction, onRebuild }) {
  const problems = rows.filter((r) => !r.sugg).length
  if (pending) {
    return (
      <section className="panel" aria-labelledby="ldg-needs">
        <div className="panel-head panel-head-rule">
          <h2 id="ldg-needs">Needs you</h2>
        </div>
        <Loading />
      </section>
    )
  }
  return (
    <section className="panel" aria-labelledby="ldg-needs">
      <div className="panel-head panel-head-rule">
        <h2 id="ldg-needs">Needs you</h2>
        <span className="mono dim">
          {problems} problem{problems === 1 ? '' : 's'}, {rows.length - problems} suggestion
          {rows.length - problems === 1 ? '' : 's'}
        </span>
      </div>
      {rows.length ? (
        <ul className="needs">
          {rows.map((n) => (
            <li key={n.id} className={n.sugg ? 'sugg' : ''}>
              <span className={`tag ${n.tone}`}>{n.tag}</span>
              {/* `tip`: a row's full list, too long for its line (the store-watch report's files). */}
              <span className="needs-what" title={n.tip}>
                <b>{n.title}</b>
                {n.detail ? <span className="dim"> · {n.detail}</span> : null}
              </span>
              <span className="mono dim needs-where" title={n.where}>
                {n.where}
              </span>
              {n.act ? (
                <button
                  type="button"
                  className="needs-verb linkish"
                  aria-label={`${n.verb}: ${n.title}`}
                  onClick={() => (n.installs ? onRebuild(n.installs) : onAction(n.act))}
                >
                  {n.verb}
                </button>
              ) : (
                <a className="needs-verb" href={n.href} aria-label={`${n.verb}: ${n.title}`}>
                  {n.verb}
                </a>
              )}
            </li>
          ))}
        </ul>
      ) : partial ? null : (
        <p className="needs-empty">Nothing needs you.</p>
      )}
      {/* A failed read may hide a row, so the list never reads as an all-clear. */}
      {partial ? (
        <p className="dim">
          Some reads failed, so this list may be incomplete.{' '}
          <button
            type="button"
            className="btn ghost sm"
            aria-label="Retry: the failed reads"
            onClick={(e) => {
              holdFocus(e)
              onRetry()
            }}
          >
            Retry
          </button>
        </p>
      ) : null}
    </section>
  )
}
