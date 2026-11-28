// Why a clone with a release out has no Update button: `behind: false` says only that a pull
// cannot run, so this names every reason.
const NO_PULL =
  'This checkout cannot pull: it has local changes, a detached HEAD, no upstream or a diverged branch.'

// `canFill` false: the page already has its one primary (a rebuild is due), so a due Update
// stays ghost instead of becoming a second filled button.
export function VersionChip({ update, onAction, canFill = true }) {
  if (!update) return null
  // `install` picks the route; a daemon older than the field only sent `git`.
  const install = update.install ?? (update.git ? 'git' : 'npm-global')
  const behind = install === 'git' && typeof update.behind === 'number' ? update.behind : null
  // A clone's own ask still out: no verdict yet, so neither "latest" nor a button that may refuse.
  const asking = install === 'git' && update.behind === null && update.checking
  const chip =
    behind !== null ? (
      behind > 0 ? (
        <span className="mono ver-chip">
          {update.current ?? ''}{' '}
          <span className="ver-new">
            {behind} commit{behind === 1 ? '' : 's'} to pull
          </span>
        </span>
      ) : (
        <span className="mono dim ver-chip">{update.current ?? ''} · latest</span>
      )
    ) : update.latest === null || asking ? (
      <span className="mono dim ver-chip">
        {update.current ?? ''} · {update.checking ? 'checking…' : 'update check unavailable'}
      </span>
    ) : update.available ? (
      <span className="mono ver-chip">
        {update.current} <span className="ver-new">{update.latest} available</span>
      </span>
    ) : (
      <span className="mono dim ver-chip">{update.current} · latest</span>
    )
  // A copy the console cannot update itself gets the command to run, never a button that fails.
  if (install === 'other') {
    if (!update.available || !update.command) return chip
    return (
      <>
        {chip}
        <span className="dim">
          update with <code className="mono">{update.command}</code>
        </span>
      </>
    )
  }
  // A git clone can pull even with nothing released: main moves between releases, and the release
  // check may be unanswered behind a proxy. Not when the server says the pull would be refused
  // (`behind: false`: no upstream, a detached HEAD, a diverged branch), and an npm install updates
  // only when a release is out.
  if (update.behind === false && update.available) return <span title={NO_PULL}>{chip}</span>
  if (asking || update.behind === false || (install !== 'git' && !update.available)) return chip
  const due = behind === null ? Boolean(update.available) : behind > 0
  const title =
    install === 'git'
      ? behind === 0
        ? 'Nothing to pull: this is the latest. Pulls and rebuilds every install anyway.'
        : 'git pull, then rebuild every install'
      : 'npm install -g geneseed@latest, then rebuild every install'
  return (
    <>
      {chip}
      <button
        type="button"
        className={due && canFill ? 'btn' : 'btn ghost'}
        title={title}
        onClick={() => onAction('update')}
      >
        Update
      </button>
    </>
  )
}
