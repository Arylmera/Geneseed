- **An install without the loop skill keeps its trust preset.** `--trust` was read back only from
  that skill, so leaving it out made a rebuild and the end-of-turn risk gate fall back to
  `balanced`. A build with another preset now also writes a `Trust preset:` line, and both read it.
