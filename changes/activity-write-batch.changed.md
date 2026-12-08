- **Activity tracking costs less per tool call.** The hook writer rewrote two JSON files on every
  gated tool call; it now rewrites only the session's small snapshot and folds the calls into the
  detail file at `Stop`, `PreCompact` or the next turn event (about 6 ms a call down to about 3 ms
  on a Windows machine). The OpenCode activity plugin wrote the card on every streaming event; it
  now writes it at once only for a new card or a status change, batches the rest to one write per
  250 ms, and flushes what is still waiting when OpenCode exits. The Activity view shows the same
  data as before, mid-turn included.
