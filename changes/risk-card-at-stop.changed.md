- **Direct mode no longer writes a risk card before each edit.** The mode text asked the session to
  write `.geneseed/risk-card.json` before every edit, which cost one tool call per edit, even for a
  silent one. The session now scores the edit in its head. At the turn's end, Claude Code,
  OpenClaude and OpenCode (1 and 2) score the real diff of the files the session wrote against HEAD. More
  than 20 deleted lines is blocking under `balanced`, and a file another agent changed first is
  asked about, as before. A blocking result sends the session back for your approval, once per
  commit and kind of reason. Only Direct mode is judged, under the install's trust preset. A card
  that a session still writes is read as before.
