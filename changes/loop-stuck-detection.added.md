- **A loop's repair ring stops when the same test failure comes back.** Before, an `apply`↔`test`
  ring spent its whole budget even when a repair brought back the identical failure. Now two
  consecutive `test` failures with the same note, once runner timings, timestamps, temp paths and hex
  addresses are set aside, exhaust the ring at once: the attempt is discarded for one fresh try,
  and the note says `repeated the same test failure`. A changed failure still counts as progress.
