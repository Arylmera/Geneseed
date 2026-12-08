- **`geneseed doctor --all` runs about three times faster.** The first theme is still written out for
  every host and checked on disk. The other thirteen are rendered in memory and checked for the same
  unresolved tokens, dead links, escaping links and descriptions, against the file set the first theme
  wrote. A theme changes only text, never which files exist, so a broken theme still fails the run.
