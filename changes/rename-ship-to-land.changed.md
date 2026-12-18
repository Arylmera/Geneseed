- **`/ship` is now `/land`.** The Rite that opens a pull request or merges a verified branch is
  renamed `land`, because Claude Code reserves `ship` for its own bundled skill. Its skills page
  says, for a skill named `ship`: "Where `/ship` is available, the bundled `/ship` or `/steward`.
  Claude Code doesn't load yours". On OpenClaude, OpenCode and Bob, `/ship` still opens `land`
  until 6.10.0; on Claude Code and Antigravity, type `/land`. A rebuild removes the old `ship`
  skill folder it wrote (on OpenClaude, the user-only alias folder takes its place), and moves your `ship` skill notes (`skill-notes/ship.md`, machine and
  project) into `land`'s, so the lessons are kept. A brick that names `skill: ship` runs `land`.
