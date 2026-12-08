- **Every emitted hook states its own time bound.** Claude Code and OpenClaude hooks ran on the
  host's 600 s default. Each handler now carries a `timeout`: 15 s on the `PreToolUse` gates, 5 s
  on `context` and `activity`, 60 s on `learn` (5 s on `SessionEnd`). On Claude Code a gate that
  times out still blocks the call (`onFailure: "block"`). Bob's handlers state 10 s or 5 s, and
  its README now says that a gate that times out or crashes fails open there. A `timeout` you set
  on a Geneseed handler is kept by every re-emit.
