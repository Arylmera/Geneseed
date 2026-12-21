- **The setup animation hides the cursor and always gives it back.** The cursor is hidden while
  the install animation plays, and shown again when it ends, when it fails, and on Ctrl+C. A
  Ctrl+C during the animation now ends setup, after the cursor is back.
- **One colour switch for the whole CLI.** `geneseed status` and the setup animation now read the
  same rules: a non-empty `NO_COLOR` turns colour and the animation off, and `TERM=dumb` turns
  colour off except on Windows. **Behaviour change for scripts:** with `FORCE_COLOR` set (to
  anything but `0` or `false`), piped `geneseed status` output now has the box and the colour
  escapes. Unset it, or set `NO_COLOR`, to keep the plain piped form.
- **Legacy Windows consoles get symbols, not emoji.** On Windows, the CLI prints its symbol glyphs
  unless the terminal shows it is modern: `WT_SESSION`, `TERM_PROGRAM` or `COLORTERM` set,
  `ConEmuANSI=ON`, or a `TERM` that contains `xterm` or `mintty`. So columns no longer drift in
  plain conhost, which draws some emoji one column wide.
