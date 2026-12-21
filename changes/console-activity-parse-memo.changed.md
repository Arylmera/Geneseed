- **The Activity poll no longer re-reads unchanged session files.** The console keeps each
  parsed snapshot and detail file between its 2-second polls and reads one again only when its
  size or times change, so the archive is not parsed on every poll. Measured on a real machine
  with ~120 files: a poll went from ~40-55 ms to ~4 ms, with the same answer.
