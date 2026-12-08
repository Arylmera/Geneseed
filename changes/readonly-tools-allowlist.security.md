- **Read-only agents on Claude Code get a tool allowlist, not a denylist.** Each read-only seat
  (the council, reviewer, security, explorer, architect, performance and the kit reviewers) now
  carries `tools: Read, Grep, Glob`, plus `Bash, PowerShell` when its spec runs commands. A
  denylist could not name an MCP tool it had never seen, so a read-only seat could still write
  through an MCP server; with the allowlist no MCP server, skill or sub-agent is reachable. The
  researcher keeps a denylist, now with `Skill` in it, so it still reaches every MCP server on the
  machine: Claude Code's `tools:` has no wildcard over all servers. Writer agents keep their
  denylist and every MCP server. The agents' tool lines drop from 9 874 to 3 071 bytes in a
  council install, and each allowlisted seat lists its few granted tools instead of
  `All tools except …`.
