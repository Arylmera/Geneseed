- **The tracked-files scorecard reading covers subfolders and submodules, and says when it
  falls back.** A subfolder of a checkout is scored from the tracked files under it, and a
  submodule from its own index, as a recursive clone brings it. Before, both quietly fell back
  to every file on disk (a subfolder) or dropped every file (a submodule). When no tracked set
  can be read (no repository, a split index), `--svg` and `--tracked` print a note on stderr,
  and each doctor floor failure ends with the reason.
