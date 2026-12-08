- **The done gate sends a Claude Code turn back once, with one command to run.** A turn that
  edited files without its proof could be sent back up to 10 times before. Bounces like these were
  670 of 781 lines in one machine's gate ledger. Now the gate sends a turn back once. The message
  names every owed check as one line, such as
  `npm run lint && npm run typecheck && node tests/heavy.mjs suite`, which one shell call can run,
  in the background too. A later stop in the same turn ends it and shows you which checks are
  still unproven. On OpenCode the reminder comes once per turn, with the same line, where it came
  on every request before. Antigravity keeps its own bound and gets the same line.
