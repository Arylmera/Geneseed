import Loading from '../../components/Loading.jsx'
import { fleetVerdict } from '../../lib/overview.js'

// The verdict's mark: a check, a triangle or a cross, drawn in the card's tone (CSS `stroke`).
const HEALTH_ICON = {
  good: 'M8 12.5l2.7 2.7L16 9.5M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  warn: 'M12 3 22 20H2zM12 10v4M12 17v.5',
  bad: 'M9 9l6 6M15 9l-6 6M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  unknown: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
}
function HealthIcon({ tone }) {
  return (
    <svg className="health-ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d={HEALTH_ICON[tone] || HEALTH_ICON.warn} />
    </svg>
  )
}

// The health card: the verdict, and the page's actions beside it. `role="status"` sits on the
// text alone, so a screen reader announces the verdict, never the button labels.
export function Health({ fleet, error, behind, onAction, onRebuild }) {
  const doctor = (
    <button type="button" className="btn ghost ldg-doctor" onClick={() => onAction('doctor')}>
      Run doctor
    </button>
  )
  if (!fleet) {
    // A failed read is not a load in progress: no aria-busy, and no claim either way.
    return error ? (
      <section className="health unknown" aria-labelledby="ldg-health">
        <HealthIcon tone="warn" />
        <div className="health-text" role="status">
          <h2 id="ldg-health">Status unknown</h2>
        </div>
        <div className="health-acts">{doctor}</div>
      </section>
    ) : (
      <div className="health unknown" aria-busy="true">
        <Loading label="Reading the installs…" />
      </div>
    )
  }
  const v = fleetVerdict(fleet)
  const facts = [...v.facts, ...(fleet.version ? [`Source is ${fleet.version}`] : [])]
  return (
    <section className={`health ${v.tone}`} aria-labelledby="ldg-health">
      <HealthIcon tone={v.tone} />
      <div className="health-text" role="status">
        <h2 id="ldg-health">{v.head}</h2>
        <p className="health-facts">{facts.join(' · ')}.</p>
      </div>
      <div className="health-acts">
        {doctor}
        {/* One primary per page: a rebuild that is due outranks an update that is due. It
            rebuilds only the N installs that need it, each named in the confirm. */}
        {behind.length ? (
          <button
            type="button"
            className="btn"
            title={`Rebuilds ${behind.map((t) => t.label).join(', ')}`}
            onClick={() => onRebuild(behind)}
          >
            Rebuild all behind ({behind.length})
          </button>
        ) : null}
      </div>
    </section>
  )
}
