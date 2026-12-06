- **Adapted skills follow their upstreams again.** Every upstream in `src/upstreams.json` except the
  frozen one is now pinned at its current HEAD. geneseed-code-review counts untracked files in the
  diff, handoff dates its document and warns that its claims may have moved on, the Spring kit's
  outbox relay marks a row only after the broker acknowledges it, and the vendored diagram-design
  skill picks up upstream's new reference types.
