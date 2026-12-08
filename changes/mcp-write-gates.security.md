- **An MCP tool that writes or runs a command now meets the gates on every host.** On Claude Code
  and OpenClaude the PreToolUse matchers saw only the built-in tools, so an MCP `write_file`,
  `move_file` or `execute_command` ran past every gate. The rule gate now matches an MCP tool whose
  name writes, edits, creates, deletes, moves, renames or copies, and the git gate one whose name
  executes, runs, or carries a shell or a command. The rule gate reads `filePath`, `newPath`,
  `outputPath` and their kin, and the `newText` an MCP edit writes. Bob reads a tool its hook does
  not know as Antigravity does: every string of the call (a `use_mcp_tool` call's JSON arguments
  included) for a credential, and every path-shaped string for the gated files; a command in those
  arguments meets the shell checks. The OpenCode guard counts a move, rename, copy, append or
  delete as a write, reads the same path keys, and refuses a key path or a protected check that any
  tool which does not only read names.
