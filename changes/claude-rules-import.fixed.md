- **On Claude Code your rules reach the session whole.** The session-start hook keeps its output
  under 9 000 characters, so a long `user-rules.md` was cut near its middle, and the profile and
  memory map were left out after it. The Geneseed block of `CLAUDE.md` now imports each rules
  layer it can name with an `@` line: the shared file and the install's file on a global install,
  `.claude/user-rules.md` and the repo's `user-rules.md` on a project install. Claude Code loads
  an imported file whole, and the hook leaves out each layer that `CLAUDE.md` really imports, so
  its room goes to the profile, the memory map and the project docs. `PROFILE.md` and the memory
  map are never imported, because an import gives a file the authority of an instruction file.
  Sub-agents still get every layer from the hook, because Explore and Plan load no `CLAUDE.md`.
  OpenClaude keeps the hook path. Rebuild an install to add the imports.
