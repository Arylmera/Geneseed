- **The setup animation hides the cursor and always gives it back.** The cursor is hidden while
  the install animation plays, and shown again when it ends, when it fails, and on Ctrl+C.
- **One colour switch for the whole CLI.** `geneseed status` and the setup animation now read the
  same rules: a non-empty `NO_COLOR` turns colour and the animation off, `FORCE_COLOR` colours the
  status panel even through a pipe, and `TERM=dumb` turns colour off except on Windows.
