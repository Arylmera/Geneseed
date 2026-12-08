- **Bob: `exclude` and the emit messages no longer claim the stub shadows the global rules.**
  Bob loads the global rules beside the workspace ones with no filename dedup (bob-code 2.2.3
  `dist/extension.js`, read, not run). The global-over-project warning now says both preambles
  load, the emit summary names a precedence stub, and the exclusion docs say the preamble's
  tokens stay in an excluded Bob repo. `exclude add` still counts a stub an older Geneseed wrote
  as its own: it refreshes it to the current text, and `exclude remove` deletes it as before.
