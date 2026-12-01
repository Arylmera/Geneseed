- **Direct mode's risk is scored again on the real diff.** The session writes what it declared to
  `.geneseed/risk-card.json` (kinds of action, write set, base commit, preset). At the turn's end
  the diff since that base is scored with the loop's arithmetic. It can only rise: a file outside
  the write set, more than 20 deleted lines, a `contracts` file. When that rise makes a
  non-blocking declaration blocking, the session is sent back for the user's approval, once per
  card. Claude Code and OpenClaude do it in the Stop hook; OpenCode says it on the next request.
  No card, nothing runs, so Foreman and loops are untouched. Bob and Antigravity keep the
  declaration only.
